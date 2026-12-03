# ONE-HUB 봇 배포 게이트 [T2/알림] (2026-12-01)
#   auto_trade 밖 5개 봇(부동산·매물·뉴스·영어·ETF/연금)을 손 SCP 없이 올린다.
#   auto_trade 는 지금처럼 deploy_auto_trade.ps1 만 쓴다(장중 차단·git 스냅샷 관문이 거기 있다).
#
#   관문: 1 대상 확인 → 2 로컬 문법 → 2-1 장중 차단(T3, 휴장일만 -MarketClosed) → 3 업로드(임시 이름) → 4 서버 백업 후 교체
#         → 5 서버 문법(실패 시 되돌림) → 6 서비스 재시작·생존 확인(실패 시 되돌리고 재시작) → 7 되돌리기 명령 출력
#
#   사용: powershell -ExecutionPolicy Bypass -File D:\onehub\one-hub-content\scripts\deploy_bot.ps1 -Bot news -File D:\onehub\onehub-news\app\telegram\client.py
#         -DryRun : 1·2 관문과 서버 경로·재시작 대상만 보여 주고 아무것도 보내지 않는다.
#   봇: realestate · cabot · news · english · etf
#   ★ssh 는 모두 -n(키보드 입력을 붙잡지 않음) — 12-01 배포 때 ssh 가 멈춘 일의 재발 방지.
param(
  [Parameter(Mandatory=$true)][ValidateSet("realestate", "cabot", "news", "english", "etf")][string]$Bot,
  [Parameter(Mandatory=$true)][string]$File,
  [switch]$DryRun,
  [switch]$MarketClosed   # [T3] 공휴일 휴장 시 장중 가드 우회(사람이 확인했을 때만) — deploy_auto_trade.ps1 과 같은 규칙
)
$KEY = "C:\onehub\one-hub-key.pem"
$SRV = "ubuntu@54.180.54.132"
$R   = "/home/ubuntu/one-hub"

# 봇 → 로컬 사본 · 서버 폴더 · 서버 파이썬 · 서비스 · 포트(생존 확인용, 0=없음)
$BOTS = @{
  realestate = @{ Local = "D:\onehub\real_estate";        Remote = "$R/real_estate";        Py = "$R/real_estate/venv/bin/python"; Svc = "onehub-realestate"; Port = 5002 }
  cabot      = @{ Local = "D:\onehub\content_automation"; Remote = "$R/content_automation"; Py = "$R/auto_trade/venv/bin/python"; Svc = "ca-bot";            Port = 0 }
  news       = @{ Local = "D:\onehub\onehub-news";        Remote = "$R/news";               Py = "$R/news/venv/bin/python";        Svc = "onehub-news";       Port = 5004 }
  english    = @{ Local = "D:\onehub\onehub-english";     Remote = "$R/english";            Py = "$R/english/venv/bin/python";     Svc = "onehub-english";    Port = 5005 }
  etf        = @{ Local = "D:\onehub\etf";                Remote = "$R/etf";                Py = "$R/auto_trade/venv/bin/python3"; Svc = "onehub-etf";        Port = 0 }
}
$b = $BOTS[$Bot]

Write-Host "=== ONE-HUB 봇 배포 게이트 : $Bot ==="

# ── 관문 1: 대상 확인 — 파일이 그 봇의 로컬 사본 안에 있어야 한다 ──
if (-not (Test-Path $File -PathType Leaf)) { Write-Host "[중단] 파일 없음: $File"; exit 1 }
$full = (Resolve-Path $File).Path
$root = (Resolve-Path $b.Local).Path.TrimEnd('\') + '\'
if (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
  Write-Host "[중단] $Bot 봇 폴더($($b.Local)) 밖의 파일입니다: $full"; exit 1
}
$rel = $full.Substring($root.Length).Replace('\', '/')
if ($rel -match '(^|/)(\.env|venv/|__pycache__/|_local_backup)' -or $rel -match '\.bak') {
  Write-Host "[중단] 올리지 않는 파일입니다: $rel"; exit 1
}
$dst = "$($b.Remote)/$rel"
# 부동산 scripts/ 는 cron 이 매번 새로 띄운다 — 서비스(:5002 API)를 재시작할 이유가 없다.
$svc = $b.Svc; $port = $b.Port
if ($Bot -eq "realestate" -and -not $rel.StartsWith("api/")) { $svc = ""; $port = 0 }
Write-Host "OK   대상  $rel"
Write-Host "     서버  $dst"
Write-Host ("     재시작 " + $(if ($svc) { $svc } else { "없음(cron 이 다음 실행 때 새 파일을 읽음)" }))

# ── 관문 2: 로컬 문법 ──
if ($full.EndsWith(".py")) {
  python -m py_compile $full
  if ($LASTEXITCODE -ne 0) { Write-Host "[중단] 로컬 문법 오류"; exit 1 }
  Write-Host "OK   로컬 문법"
}
if ($DryRun) { Write-Host "DryRun: 아무것도 보내지 않았습니다."; exit 0 }

# ── 관문 2-1 [T3/알림]: 장중 차단 — deploy_auto_trade.ps1 관문 4 와 같은 판정(서버 market_status.py) ──
#   연금·ca-bot 등도 장중 재시작은 피한다. 판정 실패는 개장으로 간주(fail-safe).
$kst = (Get-Date).ToUniversalTime().AddHours(9)
$status = (ssh -n -i $KEY $SRV "cd $R/auto_trade; ./venv/bin/python3 market_status.py KRX 2>/dev/null" | Select-Object -Last 1)
if (-not $status -or $status -eq "error") { $status = "open"; Write-Host "  경고: 캘린더 판정 실패 -> 개장으로 간주(fail-safe)" }
Write-Host "  캘린더 판정: $status ($($kst.ToString('HH:mm')) KST)"
if ($status -eq "open") {
  if ($MarketClosed) {
    # 캘린더는 개장이라는데 사람이 휴장이라 한다 -> 체결로 교차검증(deploy_auto_trade.ps1 과 같은 SQL, 읽기 전용)
    # [R1 배포 2026-12-03] PS 5.1 이 큰따옴표를 지워 이 SQL 이 매번 문법오류 -> 0 으로 통과했다. 따옴표 없는 SQL + 숫자 아니면 중단.
    $t = ssh -n -i $KEY $SRV "sqlite3 -readonly /home/ubuntu/trading.db 'SELECT COUNT(*) FROM trades WHERE date(date)=date(julianday(CURRENT_TIMESTAMP)+0.375);'"
    if ("$t".Trim() -notmatch '^\d+$') { Write-Host "[중단] 오늘 체결 건수 조회 실패('$t') -> 휴장 교차검증 불가"; exit 1 }
    if ([int]$t -gt 0) { Write-Host "[중단] 오늘 체결 $t 건 -> 휴장이 아님"; exit 1 }
    Write-Host "  우회: -MarketClosed + 오늘 체결 0건 교차검증 OK"
  } else {
    Write-Host "[중단] 장중 배포 금지. 휴장일이면 -MarketClosed"; exit 1
  }
} else { Write-Host "OK   장중 아님 ($status)" }

# ── 관문 3: 업로드 — 임시 이름으로 올린다(교체는 서버에서 백업 뒤에) ──
$D = Get-Date -Format "yyyyMMdd_HHmmss"
$up = "$dst.upload_$D"
$dir = $dst.Substring(0, $dst.LastIndexOf('/'))
ssh -n -i $KEY $SRV "test -d '$dir'"
if ($LASTEXITCODE -ne 0) { Write-Host "[중단] 서버에 폴더가 없습니다: $dir"; exit 1 }
scp -q -i $KEY $full "${SRV}:$up"
if ($LASTEXITCODE -ne 0) { Write-Host "[중단] 업로드 실패"; exit 1 }
Write-Host "OK   업로드(임시 이름)"

# ── 관문 4~6: 서버에서 백업·교체·문법·재시작·생존 확인. 실패하면 스스로 되돌린다 ──
$remote = @'
DST='__DST__'; UP='__UP__'; BAK='__DST__.bak___D__'; PY='__PY__'; SVC='__SVC__'; PORT='__PORT__'
NEW=0
if [ -f "$DST" ]; then cp -p "$DST" "$BAK" && echo "OK   서버 백업 $(basename "$BAK")"; else NEW=1; echo "OK   새 파일(서버에 원래 없음)"; fi
undo() {
  if [ "$NEW" = 1 ]; then rm -f "$DST"; else cp -p "$BAK" "$DST"; fi
  [ -n "$SVC" ] && sudo systemctl restart "$SVC"
  echo "     되돌림 완료"
}
mv -f "$UP" "$DST" || { echo "[중단] 교체 실패"; rm -f "$UP"; exit 1; }
case "$DST" in *.py)
  "$PY" -m py_compile "$DST" || { echo "[중단] 서버 문법 오류 - 되돌림"; undo; exit 1; }
  echo "OK   서버 문법";;
esac
if [ -n "$SVC" ]; then
  sudo systemctl restart "$SVC"; sleep 6
  systemctl is-active --quiet "$SVC" || { echo "[실패] $SVC 가 살아나지 않음 - 되돌림"; undo; exit 1; }
  if [ "$PORT" != 0 ]; then
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "http://127.0.0.1:$PORT/")
    [ "$code" = 000 ] && { echo "[실패] :$PORT 응답 없음 - 되돌림"; undo; exit 1; }
    echo "OK   $SVC active · :$PORT 응답 $code"
  else
    echo "OK   $SVC active"
  fi
  n=$(sudo journalctl -u "$SVC" --since "-15 sec" --no-pager 2>/dev/null | grep -c -E 'Traceback|ImportError|ModuleNotFoundError|SyntaxError' || true)
  [ "$n" != 0 ] && echo "경고 재시작 직후 로그에 오류 $n 줄 - journalctl -u $SVC 확인 필요"
fi
exit 0
'@
$remote = $remote.Replace("__DST__", $dst).Replace("__UP__", $up).Replace("__D__", $D).Replace("__PY__", $b.Py).Replace("__SVC__", $svc).Replace("__PORT__", "$port")
$remote = $remote -replace "`r`n", "`n"   # PowerShell here-string 은 CRLF — 서버 bash 가 \r 에서 깨진다(deploy_auto_trade 실측)
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remote))
ssh -n -i $KEY $SRV ('echo ' + $b64 + ' | base64 -d > /tmp/deploy_bot_' + $D + '.sh; bash /tmp/deploy_bot_' + $D + '.sh; rc=$?; rm -f /tmp/deploy_bot_' + $D + '.sh; exit $rc')
if ($LASTEXITCODE -ne 0) { Write-Host "[중단] 서버 관문 실패 — 서버에서 되돌렸습니다"; exit 1 }

Write-Host ""
Write-Host "배포 완료: $Bot / $rel"
$restart = if ($svc) { "; sudo systemctl restart $svc" } else { "" }
Write-Host "롤백: ssh -i $KEY $SRV `"cp -p $dst.bak_$D $dst$restart`""
