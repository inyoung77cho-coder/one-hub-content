# ONE-HUB ETF(:5003 onehub-etf) 배포 게이트 (B1 12-06)
#   :5003 의 루트 *.py(service.py 등)는 이 스크립트로만 배포한다. 손 SCP 금지.
#   ★ deploy_realestate.ps1 을 그대로 베꼈다 — 구조·관문·base64 ssh·LF 변환·.bak 백업·자동 롤백·-DryRun·-Expect 같음.
#   ★ deploy_auto_trade.ps1 을 쓰지 말 것 — 그쪽은 /home/ubuntu/one-hub/auto_trade 고정이고
#     매매봇(onehub·onehub-b)·onehub-api 를 재시작한다. 이 스크립트는 onehub-etf 하나만 재시작한다.
#   ★ 정본은 이 파일(one-hub-content/scripts/)이다. git 이 관리한다.
#
#   :5003 서버 코드는 git 이 아니다(서버 /home/ubuntu/one-hub/etf 가 정본 — etf/onehub-etf.service 의 WorkingDirectory).
#     service.py 머리 주석의 "/home/ubuntu/etf" 는 틀렸다. .service 를 믿는다.
#   로컬 사본 = D:\onehub\etf. 고치기 전에 서버에서 다시 받는다.
#   realestate 와 다른 점(B1 작업지시서 §3):
#     - $DST = $BASE (service.py 는 api/ 가 아니라 루트에 있다)
#     - DB 백업 = etf.db 하나(sqlite 온라인 백업)
#     - ETF 엔진 전용 venv 가 없다 — .service 의 ExecStart 와 같은 auto_trade venv 파이썬으로 문법·백업을 돌린다
#     - 라우트 확인 = PUT 탐침(Flask 라 openapi.json 이 없다). 본문 없는 PUT 은 int(None) 에서 400 으로 끝나
#       DB 연결 줄까지 가지 않는다 — 읽기 탐침이다. 재시작 전 405(미배포) → 재시작 후 400(PUT 등록) 이면 성공.
#     - -Check(openapi 경로) 는 없다.
#
#   사용 예(B1):
#     .\scripts\deploy_etf.ps1 -Files D:\onehub\etf\service.py `
#       -Expect "service.py=a4466ebcc120febb0348a560bf6e8fd97d5632a2ff602758864e8e504395f55e" `
#       -DryRun
#   -Files  : 올릴 파일들(서버 etf/ 루트로 간다). 적은 순서대로 올린다.
#   -Expect : "파일명=sha256" — 서버에 이미 있는 파일은 반드시 적는다. 없으면 서버 sha 를 보여주고 멈춘다.
#   -Force  : 덮어쓰기 차단을 알고도 진행(서버 변경을 확인했을 때만).
#   -DryRun : 먼저 이걸로 돌려 보십시오. 서버에 아무것도 쓰지 않습니다.
#   ※ 서버로 보내는 bash 문구는 ASCII(영문)만 쓴다 — PS 5.1 이 ssh 인자의 한글을 깨뜨릴 수 있다.
param(
  [Parameter(Mandatory=$true)][string[]]$Files,
  [string[]]$Expect = @(),
  [switch]$Force,
  [switch]$DryRun   # 관문 1~3·PUT 탐침(읽기 전용)만 돌리고, 서버에 보낼 스크립트를 보여 준 뒤 멈춘다(백업·업로드·재시작 없음)
)

$KEY = "C:\onehub\one-hub-key.pem"
$SRV = "ubuntu@54.180.54.132"
$BASE = "/home/ubuntu/one-hub/etf"
$DST = $BASE
$SVC = "onehub-etf"
$PY = "/home/ubuntu/one-hub/auto_trade/venv/bin/python3"   # onehub-etf.service ExecStart 와 같은 파이썬
# [B1 12-06 첫 DryRun] ETF_API_KEY 가 설정돼 있으면 before_request(service.py:42-50)가 라우팅보다 먼저 401 을 낸다
#   → 키 없이 찌르면 재시작 전후 모두 401 이라 판정이 안 된다. 실행 중인 onehub-etf 프로세스 환경에서 키를 읽어
#   헤더로 넣는다(값은 출력하지 않는다). 키가 없는 서버면 빈 헤더 → 인증 생략이라 같은 탐침이 그대로 맞다.
#   재시작 직후 MainPID 가 0 이면 키가 비어 401 → 아래 재시도 루프가 다시 찌른다.
$PROBE = 'K=$(sudo cat /proc/$(systemctl show -p MainPID --value onehub-etf)/environ 2>/dev/null | tr "\0" "\n" | sed -n "s/^ETF_API_KEY=//p"); curl -s -o /dev/null -w "%{http_code}" -X PUT -H "X-API-Key: $K" http://127.0.0.1:5003/api/etf/positions'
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
Write-Host "=== ONE-HUB :5003 ETF 배포 게이트 : $($names -join ', ') ==="

# ── 게이트 1: 로컬 파일 존재 · 이름 ─────────────────────────
foreach ($f in $Files) {
  if (-not (Test-Path $f)) { Write-Host "[중단] 파일 없음: $f"; exit 1 }
  $n = Split-Path $f -Leaf
  if ($n -notmatch '^[A-Za-z0-9_]+\.py$') { Write-Host "[중단] etf/ 루트의 .py 만 올린다: $n"; exit 1 }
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

# ── 게이트 3b: 재시작 전 PUT 탐침(읽기 전용) — 405(미배포)여야 한다 ──
#   400 = 이미 PUT 이 떠 있다(배포됨) · 그 외 = 모르는 상태 → 둘 다 멈추고 보고.
$pre = (Invoke-Remote $PROBE | Select-Object -Last 1)   # base64 로 보낸다 — PS 5.1 이 ssh 인자의 큰따옴표를 지운다
if ($pre) { $pre = $pre.Trim() }
if ($pre -ne "405") {
  if ($pre -eq "400") { Write-Host "[중단] 재시작 전 PUT = 400 — 이미 배포된 상태입니다(작업지시서 §2: §3 건너뛰고 §4)" }
  else { Write-Host "[중단] 재시작 전 PUT = $pre — 예상 405 가 아닙니다(모르는 상태). 멈추고 보고하십시오." }
  exit 1
}
Write-Host "OK   재시작 전 PUT 탐침 405(미배포)"

if ($DryRun) {
  Write-Host ""; Write-Host "[DryRun] 여기서 멈춥니다. 서버에 보낼 스크립트:"
  $script:DRY = $true
}

# ── 게이트 4: DB 온라인 백업(etf.db) ─────────────────────────
#   sqlite backup API 로 복사한다(서비스가 쓰는 중이어도 일관된 사본). 디스크 여유를 먼저 본다.
$backup = @'
set -e
cd __BASE__
need=$(stat -c%s etf.db)
free=$(( $(df --output=avail -B1 . | tail -1) ))
if [ "$free" -lt $(( need * 2 )) ]; then echo "[ABORT] low disk: need $need x2, free $free"; exit 1; fi
mkdir -p backup___D__
__PY__ - <<'PY'
import sqlite3
for n in ("etf.db",):
    src = sqlite3.connect(f"file:{n}?mode=ro", uri=True); dst = sqlite3.connect(f"backup___D__/{n}")
    src.backup(dst); dst.close(); src.close()
    chk = sqlite3.connect(f"backup___D__/{n}").execute("PRAGMA quick_check").fetchone()[0]
    print(f"  {n} -> backup___D__/{n} (quick_check={chk})")
    if chk != "ok": raise SystemExit(1)
PY
'@
$backup = $backup.Replace("__BASE__", $BASE).Replace("__D__", $D).Replace("__PY__", $PY)
if ($DryRun) { Write-Host "--- backup (LF) ---"; Write-Host ($backup -replace "`r`n", "`n") }
else {
Invoke-Remote $backup
if ($LASTEXITCODE -ne 0) { Write-Host "[중단] DB 백업 실패"; exit 1 }
Write-Host "OK   DB 백업 $BASE/backup_$D/"
}

if (-not $DryRun) {
# ── 게이트 5: 다른 서비스 상태 기록(이 배포는 건드리지 않는다 — 전후 비교용) ──
$before = (ssh -i $KEY $SRV "for s in onehub onehub-b onehub-api onehub-realestate; do echo -n `"`$s=`$(systemctl is-active `$s) `"; done")
Write-Host "  다른 서비스(배포 전): $before"

# ── 게이트 6: .bak 백업 ─────────────────────────────────────
foreach ($n in $names) {
  if ($isNew[$n]) { Write-Host "  bak: $n (새 파일 — 백업 대상 없음)"; continue }
  ssh -i $KEY $SRV "cp -p $DST/$n $DST/$n.bak_$D && test -s $DST/$n.bak_$D"
  if ($LASTEXITCODE -ne 0) { Write-Host "[중단] $n 백업(.bak) 실패 — 업로드하지 않습니다"; exit 1 }
  Write-Host "  bak: $n.bak_$D"
}

# ── 배포(적은 순서대로) ──────────────────────────────────────
foreach ($f in $Files) {
  scp -i $KEY $f "${SRV}:$DST/"
  if ($LASTEXITCODE -ne 0) { Write-Host "[중단] SCP 실패: $f — 이미 올린 파일은 아래 롤백 명령으로 되돌리십시오"; exit 1 }
}
Write-Host "OK   업로드"

}  # end if -not DryRun (관문 5·6·업로드)

# ── 게이트 7: 원격 문법 → 재시작(onehub-etf 만) → PUT 탐침 (실패 시 롤백) ──
#   재시작 후 PUT = 400 이면 성공. 405 면 PUT 이 등록되지 않은 것 → .bak 으로 되돌리고 재시작, exit 1.
$restore = ($names | ForEach-Object { if ($isNew[$_]) { "rm -f $DST/$_" } else { "cp -p $DST/$_.bak_$D $DST/$_" } }) -join "; "
$verify = @'
cd __DST__
rollback() { echo "[ROLLBACK] $1"; __RESTORE__; sudo systemctl restart __SVC__; sleep 6; systemctl is-active __SVC__; exit 1; }
__PY__ -m py_compile __FILES__ || rollback "remote py_compile failed"
sudo systemctl restart __SVC__
code=000
for i in 1 2 3 4 5 6 7 8 9 10; do sleep 3; code=$(__PROBE__); [ "$code" = "400" ] && break; [ "$code" = "405" ] && break; done
systemctl is-active --quiet __SVC__ || rollback "__SVC__ inactive"
[ "$code" = "405" ] && rollback "PUT /api/etf/positions still 405 after restart (route not registered)"
[ "$code" = "400" ] || rollback "PUT probe = $code (expected 400)"
echo "  __SVC__ active, PUT probe 400 (route registered)"
'@
$verify = $verify.Replace("__DST__", $DST).Replace("__SVC__", $SVC).Replace("__D__", $D).Replace("__PY__", $PY).Replace("__PROBE__", $PROBE)
$verify = $verify.Replace("__FILES__", ($names -join " ")).Replace("__RESTORE__", $restore)
if ($DryRun) { Write-Host "--- verify (LF) ---"; Write-Host ($verify -replace "`r`n", "`n"); Write-Host "[DryRun] 끝 — 서버에 쓴 것 없음"; exit 0 }
Invoke-Remote $verify
if ($LASTEXITCODE -ne 0) { Write-Host "[중단] 배포 후 검증 실패 — 서버에서 파일을 되돌리고 재시작했습니다"; exit 1 }

if ($DryRun) { exit 0 }
$after = (ssh -i $KEY $SRV "for s in onehub onehub-b onehub-api onehub-realestate; do echo -n `"`$s=`$(systemctl is-active `$s) `"; done")
Write-Host "  다른 서비스(배포 후): $after"
if ($before -ne $after) { Write-Host "  ★경고: 다른 서비스 상태가 바뀌었습니다 — 확인하십시오(이 배포는 재시작하지 않았습니다)" }

Write-Host ""
Write-Host "배포 완료: $($names -join ', ')"
Write-Host "파일 롤백: ssh -i $KEY $SRV `"$restore; sudo systemctl restart $SVC`""
Write-Host "DB 백업  : $BASE/backup_$D/ (etf.db)"
