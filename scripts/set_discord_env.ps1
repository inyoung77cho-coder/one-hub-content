# set_discord_env.ps1 - [T2] put 6 Discord webhooks + NOTIFY switches into server auto_trade/.env
#   Webhook URLs are read from the local file and sent over ssh stdin.
#   They are never printed, never put on a command line, never written to a backup on this PC.
#   Server: backs up .env to .env.bak-20261201 (once), replaces old DISCORD_WEBHOOK_* / NOTIFY_INSTANT / NOTIFY_LOG lines,
#           keeps every other line. Prints key NAMES only.
#   Usage : powershell -ExecutionPolicy Bypass -File D:\onehub\one-hub-content\scripts\set_discord_env.ps1
#           (-DryRun : check the local file only, send nothing)
param(
  [string]$EnvFile = "D:\Downloads\incoming\discord_webhooks.env",
  [switch]$DryRun
)
$KEY = "C:\onehub\one-hub-key.pem"
$SRV = "ubuntu@54.180.54.132"
$NEED = @("TRADING", "APT_HEALTH", "CA_BOT", "CA_NEWS", "ENGLISH", "OPS")

if (-not (Test-Path $EnvFile)) { Write-Host "[STOP] file not found: $EnvFile"; exit 1 }

$lines = @()
$found = @{}
foreach ($raw in Get-Content -Encoding UTF8 $EnvFile) {
  $l = $raw.Trim()
  if ($l -match '^DISCORD_WEBHOOK_([A-Z_]+)\s*=\s*["'']?(https://(discord|discordapp)\.com/api/webhooks/[^\s"'']+)["'']?$') {
    $name = $Matches[1]; $url = $Matches[2]
    if ($NEED -contains $name -and -not $found.ContainsKey($name)) {
      $found[$name] = $true
      $lines += "DISCORD_WEBHOOK_$name=$url"
    }
  }
}
foreach ($n in $NEED) {
  Write-Host ("  DISCORD_WEBHOOK_{0,-11} {1}" -f $n, $(if ($found.ContainsKey($n)) { "ok" } else { "MISSING" }))
}
if ($found.Count -ne 6) { Write-Host "[STOP] need 6 webhook lines, found $($found.Count). Nothing sent."; exit 1 }
$lines += "NOTIFY_INSTANT=kakao"
$lines += "NOTIFY_LOG=discord"

if ($DryRun) { Write-Host "DryRun: local file OK (6 webhooks). Nothing sent."; exit 0 }

$remote = @'
set -e
umask 077
cd /home/ubuntu/one-hub/auto_trade
[ -f .env.bak-20261201 ] || cp -p .env .env.bak-20261201
NEW=$(mktemp); REST=$(mktemp)
tr -d '\r' > "$NEW"
n=$(grep -c -E '^DISCORD_WEBHOOK_[A-Z_]+=' "$NEW" || true)
if [ "$n" != "6" ]; then echo "[STOP] server got $n webhook lines (need 6). .env unchanged"; rm -f "$NEW" "$REST"; exit 1; fi
grep -v -E '^(DISCORD_WEBHOOK_[A-Z_]*|NOTIFY_INSTANT|NOTIFY_LOG)=' .env > "$REST" || true
[ -s "$REST" ] && [ -n "$(tail -c1 "$REST")" ] && echo >> "$REST"
cat "$REST" "$NEW" > .env
rm -f "$NEW" "$REST"
echo "--- keys in .env now (names only)"
grep -o -E '^(DISCORD_WEBHOOK_[A-Z_]*|NOTIFY_[A-Z_]*)=' .env
echo "--- lines: backup $(wc -l < .env.bak-20261201) -> now $(wc -l < .env)"
python3 discord_notifier.py --list
echo "DONE"
'@
$remote = $remote -replace "`r`n", "`n"
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remote))
$cmd = "echo $b64 | base64 -d > /tmp/t2_set_env.sh; bash /tmp/t2_set_env.sh; rm -f /tmp/t2_set_env.sh"

Write-Host "sending 6 webhooks + 2 switches to server .env ..."
$lines | ssh -T -i $KEY $SRV $cmd
Write-Host ""
Write-Host "rollback (if needed): ssh -i $KEY $SRV `"cd /home/ubuntu/one-hub/auto_trade; cp -p .env.bak-20261201 .env`""
