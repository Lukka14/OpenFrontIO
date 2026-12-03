# Runs OpenPlus multiplayer games on this PC instead of the VPS.
#
# The website stays on the VPS. This script starts the game server here and
# opens an SSH tunnel to the VPS, so the VPS can send players to it:
#   VPS 127.0.0.1:13000-13002  ->  this PC's game server (3000-3002)
#   this PC's localhost:8787   ->  the VPS's Discord login service
# Then choose "My PC" in the Account page's admin card on the website.
# Stop with Ctrl+C: the website moves new games back to the VPS by itself
# within a few seconds.
#
# Needs: this repo with `npm install` done, and `ssh oracle` working without
# a password prompt (or set OPENPLUS_VPS to another ssh host).
# Don't run `npm run dev` at the same time: it uses the same ports.
#
#   powershell -ExecutionPolicy Bypass -File deploy\pc-host.ps1

$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
Set-Location $Root

$Node24 = Join-Path (Split-Path $Root -Parent) "node24"
$env:Path = "$Root\node_modules\.bin;" + $env:Path
if (Test-Path $Node24) { $env:Path = "$Node24;" + $env:Path }

$Vps = if ($env:OPENPLUS_VPS) { $env:OPENPLUS_VPS } else { "oracle" }

# Every player's browser runs the game too, so this PC must serve exactly the
# code the website runs: the main branch on GitHub.
$live = ((git ls-remote https://github.com/Lukka14/OpenFrontIO.git refs/heads/main) -split "\s+")[0]
$here = git rev-parse HEAD
if ($live -and $live -ne $here) {
  Write-Warning "This checkout ($($here.Substring(0, 7))) isn't what the website runs ($($live.Substring(0, 7))). Players may fail to join or desync. Update it first, e.g.: git pull fork main"
}
if (git status --porcelain --untracked-files=no) {
  Write-Warning "This checkout has uncommitted changes; the website doesn't have them."
}

# The game server's private keys must match the VPS's: read them from there
# each time (nothing secret is stored on this PC).
$keys = ssh $Vps "grep -E '^(API_KEY|ADMIN_BOT_API_KEY)=' ~/openfront/openfront.env"
foreach ($line in $keys) {
  $name, $value = $line -split "=", 2
  Set-Item -Path "env:$name" -Value $value
}
if (-not $env:API_KEY -or -not $env:ADMIN_BOT_API_KEY) {
  throw "Couldn't read the game keys from the VPS ($Vps)."
}
$env:GAME_ENV = "dev"
$env:DOMAIN = "localhost"
$env:GIT_COMMIT = "DEV"
$env:TURNSTILE_SITE_KEY = "1x00000000000000000000AA"
$env:SKIP_BROWSER_OPEN = "true"
$env:INSTANCE_ID = "pc"

Write-Host "==> Starting the game server on this PC"
$node = (Get-Command node).Source
$server = Start-Process -FilePath $node `
  -ArgumentList "node_modules/tsx/dist/cli.mjs", "src/server/Server.ts" `
  -NoNewWindow -PassThru
try {
  Write-Host "==> Connecting to the VPS ($Vps). Leave this window open; Ctrl+C stops."
  while (-not $server.HasExited) {
    ssh -N `
      -o ExitOnForwardFailure=yes `
      -o ServerAliveInterval=15 `
      -o ServerAliveCountMax=3 `
      -R 13000:localhost:3000 `
      -R 13001:localhost:3001 `
      -R 13002:localhost:3002 `
      -L 8787:localhost:8787 `
      $Vps
    if ($server.HasExited) { break }
    Write-Warning "Tunnel to the VPS dropped; reconnecting in 5 seconds."
    Start-Sleep -Seconds 5
  }
} finally {
  if (-not $server.HasExited) {
    taskkill /T /F /PID $server.Id | Out-Null
  }
  Write-Host "==> Stopped. The website sends new games to the VPS again."
}
