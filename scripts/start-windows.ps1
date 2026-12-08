[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

function Fail([string]$message) {
  Write-Host $message -ForegroundColor Red
  exit 1
}

$nodeRequired = 'local-design needs Node.js 20.19+ or 22.12+. Install the LTS version from https://nodejs.org and run this again.'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail $nodeRequired }
$nodeOk = & node -p "const [a, b] = process.versions.node.split('.').map(Number); a > 22 || (a === 22 && b >= 12) || (a === 20 && b >= 19)"
if ($nodeOk -ne 'true') { Fail $nodeRequired }

if (-not (Test-Path -LiteralPath 'node_modules')) {
  Write-Host 'Installing dependencies (npm ci)...'
  & npm ci
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci failed. See the error above.' }
}

if (-not (Test-Path -LiteralPath 'dist/server/prod.js') -or -not (Test-Path -LiteralPath 'dist/client/index.html')) {
  Write-Host 'Building (npm run build)...'
  & npm run build
  if ($LASTEXITCODE -ne 0) { Fail 'The build failed. See the error above.' }
}

$workspace = if ($env:LOCAL_DESIGN_WORKSPACE) { $env:LOCAL_DESIGN_WORKSPACE } else { Join-Path $env:USERPROFILE 'Documents\local-design' }
# A trailing backslash would escape the closing quote when the path is passed to node.
if ($workspace.Length -gt 3) { $workspace = $workspace.TrimEnd('\') }
New-Item -ItemType Directory -Force -Path $workspace | Out-Null

# parseServerArgs takes the first occurrence of each flag, so user arguments go first
# and override the defaults. --host is dropped so the server only listens on 127.0.0.1.
$userArgs = @()
for ($i = 0; $i -lt $args.Count; $i++) {
  if ($args[$i] -eq '--host') { $i++; continue }
  $userArgs += [string]$args[$i]
}
$nodeArgs = @('dist/server/prod.js') + $userArgs + @('--host', '127.0.0.1', '--port', '4173', '--workspace', $workspace)

Write-Host "Starting local-design. Documents are saved in: $workspace"
Write-Host 'Close this window to stop local-design.'
& node @nodeArgs
exit $LASTEXITCODE
