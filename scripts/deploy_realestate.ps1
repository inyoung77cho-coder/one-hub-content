# ONE-HUB 부동산(:5002 onehub-realestate) 배포 게이트 (S52)
#   :5002 의 api/*.py 는 이 스크립트로만 배포한다. 손 SCP 금지.
#   ★ deploy_auto_trade.ps1 을 쓰지 말 것 — 그쪽은 /home/ubuntu/one-hub/auto_trade 고정이고
#     매매봇(onehub·onehub-b)·onehub-api 를 재시작한다. 이 스크립트는 onehub-realestate 하나만 재시작한다.
#   ★ 정본은 이 파일(one-hub-content/scripts/)이다. git 이 관리한다.
#
#   :5002 서버 코드는 git 이 아니다(서버 /home/ubuntu/one-hub/real_estate/api 가 정본).
#   로컬 사본 = D:\onehub\real_estate (2026-11-30 서버 기준 통일 — api/·scripts/·pwa/ 구조 그대로). 고치기 전에 서버에서 다시 받는다.
#   그래서 auto_trade 의 '장중 차단'·'git 스냅샷' 대신 아래 두 관문을 둔다:
#     - 덮어쓰기 차단: 서버 파일이 내가 받아 고친 판(예상 sha256)과 다르면 멈춘다(그사이 서버가 바뀜).
#     - DB 백업: apartment.db·accounts.db(user_state = 모든 사용자 자산 동기화)를 배포 전에 온라인 백업.
#
#   사용 예(S52):
#     .\scripts\deploy_realestate.ps1 `
#       -Files D:\onehub\real_estate\api\re_field_notes_endpoints.py, D:\onehub\real_estate\api\main.py `
#       -Expect "main.py=05ef5dc1f1ad18fa50a1250489e92c8d5f08e7064fe37ca19c7b6b13577452cc" `
#       -Check "/api/re/field-notes"
#   -Files  : 올릴 파일들(api/ 바로 아래로 간다). 새 모듈을 먼저, main.py 를 마지막에 적는다(그 순서로 올린다).
#   -Expect : "파일명=sha256" — 서버에 이미 있는 파일은 반드시 적는다. 없으면 서버 sha 를 보여주고 멈춘다.
#   -Check  : 재시작 뒤 openapi 에 있어야 할 경로(새 라우트 등록 확인). 여러 개 가능.
#   -Force  : 덮어쓰기 차단을 알고도 진행(서버 변경을 확인했을 때만).
#   -DryRun : 먼저 이걸로 돌려 보십시오. 서버에 아무것도 쓰지 않습니다.
#   ※ 서버로 보내는 bash 문구는 ASCII(영문)만 쓴다 — PS 5.1 이 ssh 인자의 한글을 깨뜨릴 수 있다.
param(
  [Parameter(Mandatory=$true)][string[]]$Files,
  [string[]]$Expect = @(),
  [string[]]$Check = @(),
  [switch]$Force,
  [switch]$DryRun   # 관문 1~3(읽기 전용)만 돌리고, 서버에 보낼 스크립트를 보여 준 뒤 멈춘다(백업·업로드·재시작 없음)
)

$KEY = "C:\onehub\one-hub-key.pem"
$SRV = "ubuntu@54.180.54.132"
$BASE = "/home/ubuntu/one-hub/real_estate"
$DST = "$BASE/api"
$SVC = "onehub-realestate"
$D = Get-Date -Format "yyyyMMdd_HHmmss"

function Invoke-Remote([string]$script) {
  # PowerShell here-string 은 CRLF — 서버 bash 가 '\r' 에서 깨진다(deploy_auto_trade.ps1 2026-09-25 사고). LF 로 바꿔 보낸다.
  $s = $script -replace "`r`n", "`n"
  # [S52 배포 수정] PS 5.1 은 네이티브 인자 안의 큰따옴표를 지운다(2026-11-29 첫 실배포에서 백업 파이썬이 SyntaxError).
  #   스크립트를 base64 로 감싸 보내고 서버에서 풀어 bash 로 실행한다 — 따옴표·한글·줄바꿈이 그대로 간다.
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($s))
  ssh -i $KEY $SRV "echo $b64 | base64 -d | bash"
}

$names = @($Files | ForEach-Object { Split-Path $_ -Leaf })
Write-Host "=== ONE-HUB :5002 배포 게이트 : $($names -join ', ') ==="

# ── 게이트 1: 로컬 파일 존재 · 이름 ─────────────────────────
foreach ($f in $Files) {
  if (-not (Test-Path $f)) { Write-Host "[중단] 파일 없음: $f"; exit 1 }
  $n = Split-Path $f -Leaf
  if ($n -notmatch '^[A-Za-z0-9_]+\.py$') { Write-Host "[중단] api/ 의 .py 만 올린다: $n"; exit 1 }
}
Write-Host "OK   로컬 파일 $($Files.Count)개"

# ── 게이트 2: 로컬 문법 ────────────────────────────────────
foreach ($f in $Files) {
  python -m py_compile $f
  if ($LASTEXITCODE -ne 0) { Write-Host "[중단] 문법 오류: $f"; exit 1 }
}
Write-Host "OK   로컬 문법"

# ── 게이트 3: 덮어쓰기 차단(서버가 그사이 바뀌었으면 멈춤) ──────
$exp = @{}
$isNew = @{}   # 관문 3 판정 — 롤백 때 "되돌릴지(기존)" vs "지울지(새 파일)"를 이것으로 정한다(.bak 유무로 추측하지 않는다)
foreach ($e in $Expect) { $k, $v = $e -split '=', 2; if ($k -and $v) { $exp[$k.Trim()] = $v.Trim().ToLower() } }
foreach ($n in $names) {
  $remote = (ssh -i $KEY $SRV "test -f $DST/$n && sha256sum $DST/$n | cut -d' ' -f1 || echo NEW" | Select-Object -Last 1).Trim()
  if ($remote -eq "NEW") { $isNew[$n] = $true; Write-Host "  $n : 서버에 없음(새 파일)"; continue }
  $isNew[$n] = $false
  if (-not $exp.ContainsKey($n)) {
    Write-Host "[중단] $n 은 서버에 이미 있습니다. 받아서 고친 판의 원본 sha 를 -Expect `"$n=<sha256>`" 로 적으십시오."
    Write-Host "       현재 서버 sha256: $remote"
    exit 1
  }
  if ($remote -ne $exp[$n]) {
    Write-Host "[중단] $n 서버 판이 예상과 다릅니다(그사이 서버가 바뀜). 서버 판을 다시 받아 변경을 합친 뒤 배포하십시오."
    Write-Host "       예상 $($exp[$n])"
    Write-Host "       서버 $remote"
    if (-not $Force) { exit 1 }
    Write-Host "  -Force 지정됨 — 서버 변경을 덮어씁니다"
  } else { Write-Host "  $n : 서버 판 = 예상 판" }
}
Write-Host "OK   덮어쓰기 차단 통과"

if ($DryRun) {
  Write-Host ""; Write-Host "[DryRun] 여기서 멈춥니다. 서버에 보낼 스크립트:"
  $script:DRY = $true
}

# ── 게이트 4: DB 온라인 백업(apartment.db · accounts.db) ─────
#   sqlite backup API 로 복사한다(서비스가 쓰는 중이어도 일관된 사본). 디스크 여유를 먼저 본다.
$backup = @'
set -e
cd __BASE__/data
need=$(( $(stat -c%s apartment.db) + $(stat -c%s accounts.db) ))
free=$(( $(df --output=avail -B1 . | tail -1) ))
if [ "$free" -lt $(( need * 2 )) ]; then echo "[ABORT] low disk: need $need x2, free $free"; exit 1; fi
mkdir -p backup___D__
__BASE__/venv/bin/python - <<'PY'
import sqlite3
for n in ("apartment.db", "accounts.db"):
    src = sqlite3.connect(f"file:{n}?mode=ro", uri=True); dst = sqlite3.connect(f"backup___D__/{n}")
    src.backup(dst); dst.close(); src.close()
    chk = sqlite3.connect(f"backup___D__/{n}").execute("PRAGMA quick_check").fetchone()[0]
    print(f"  {n} -> backup___D__/{n} (quick_check={chk})")
    if chk != "ok": raise SystemExit(1)
PY
'@
$backup = $backup.Replace("__BASE__", $BASE).Replace("__D__", $D)
if ($DryRun) { Write-Host "--- backup (LF) ---"; Write-Host ($backup -replace "`r`n", "`n") }
else {
Invoke-Remote $backup
if ($LASTEXITCODE -ne 0) { Write-Host "[중단] DB 백업 실패"; exit 1 }
Write-Host "OK   DB 백업 $BASE/data/backup_$D/"
}

if (-not $DryRun) {
# ── 게이트 5: 매매봇 상태 기록(이 배포는 건드리지 않는다 — 전후 비교용) ──
$before = (ssh -i $KEY $SRV "for s in onehub onehub-b onehub-api onehub-etf; do echo -n `"`$s=`$(systemctl is-active `$s) `"; done")
Write-Host "  다른 서비스(배포 전): $before"

# ── 게이트 6: .bak 백업 ─────────────────────────────────────
foreach ($n in $names) {
  if ($isNew[$n]) { Write-Host "  bak: $n (새 파일 — 백업 대상 없음)"; continue }
  ssh -i $KEY $SRV "cp -p $DST/$n $DST/$n.bak_$D && test -s $DST/$n.bak_$D"
  if ($LASTEXITCODE -ne 0) { Write-Host "[중단] $n 백업(.bak) 실패 — 업로드하지 않습니다"; exit 1 }
  Write-Host "  bak: $n.bak_$D"
}

# ── 배포(적은 순서대로: 새 모듈 먼저, main.py 마지막) ──────────
foreach ($f in $Files) {
  scp -i $KEY $f "${SRV}:$DST/"
  if ($LASTEXITCODE -ne 0) { Write-Host "[중단] SCP 실패: $f — 이미 올린 파일은 아래 롤백 명령으로 되돌리십시오"; exit 1 }
}
Write-Host "OK   업로드"

}  # end if -not DryRun (관문 5·6·업로드)

# ── 게이트 7: 원격 문법 → 재시작(onehub-realestate 만) → 검증 (실패 시 롤백) ──
$restore = ($names | ForEach-Object { if ($isNew[$_]) { "rm -f $DST/$_" } else { "cp -p $DST/$_.bak_$D $DST/$_" } }) -join "; "
$checks = ($Check | ForEach-Object { "grep -q '`"$_`"' /tmp/oh_openapi_$D.json || { echo '[FAIL] route missing: $_'; fail=1; }" }) -join "`n"
$verify = @'
cd __DST__
fail=0
rollback() { echo "[ROLLBACK] $1"; __RESTORE__; sudo systemctl restart __SVC__; sleep 6; systemctl is-active __SVC__; exit 1; }
__BASE__/venv/bin/python -m py_compile __FILES__ || rollback "remote py_compile failed"
sudo systemctl restart __SVC__
for i in 1 2 3 4 5 6 7 8 9 10; do sleep 3; code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:5002/api/re/new-high); [ "$code" = "200" ] && break; done
systemctl is-active --quiet __SVC__ || rollback "__SVC__ inactive"
[ "$code" = "200" ] || rollback "health /api/re/new-high = $code"
curl -s http://localhost:5002/openapi.json -o /tmp/oh_openapi___D__.json || rollback "openapi fetch failed"
grep -q '"/api/v2/user-state"' /tmp/oh_openapi___D__.json || { echo '[FAIL] route missing: /api/v2/user-state'; fail=1; }
grep -q '"/api/re/spot"' /tmp/oh_openapi___D__.json || { echo '[FAIL] route missing: /api/re/spot'; fail=1; }
__CHECKS__
[ "$fail" = "0" ] || rollback "route check failed"
rm -f /tmp/oh_openapi___D__.json
echo "  __SVC__ active, health 200, routes ok"
'@
$verify = $verify.Replace("__DST__", $DST).Replace("__BASE__", $BASE).Replace("__SVC__", $SVC).Replace("__D__", $D)
$verify = $verify.Replace("__FILES__", ($names -join " ")).Replace("__RESTORE__", $restore).Replace("__CHECKS__", $checks)
if ($DryRun) { Write-Host "--- verify (LF) ---"; Write-Host ($verify -replace "`r`n", "`n"); Write-Host "[DryRun] 끝 — 서버에 쓴 것 없음"; exit 0 }
Invoke-Remote $verify
if ($LASTEXITCODE -ne 0) { Write-Host "[중단] 배포 후 검증 실패 — 서버에서 파일을 되돌리고 재시작했습니다"; exit 1 }

if ($DryRun) { exit 0 }
$after = (ssh -i $KEY $SRV "for s in onehub onehub-b onehub-api onehub-etf; do echo -n `"`$s=`$(systemctl is-active `$s) `"; done")
Write-Host "  다른 서비스(배포 후): $after"
if ($before -ne $after) { Write-Host "  ★경고: 다른 서비스 상태가 바뀌었습니다 — 확인하십시오(이 배포는 재시작하지 않았습니다)" }

Write-Host ""
Write-Host "배포 완료: $($names -join ', ')"
Write-Host "파일 롤백: ssh -i $KEY $SRV `"$restore; sudo systemctl restart $SVC`""
Write-Host "DB 백업  : $BASE/data/backup_$D/ (apartment.db · accounts.db)"
