[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

function Fail([string]$message) {
  Write-Host $message -ForegroundColor Red
  exit 1
}

$nodeRequired = 'Node.js 20 以上が必要です。https://nodejs.org から LTS をインストールして、もう一度実行してください。'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail $nodeRequired }
$nodeMajor = 0
[void][int]::TryParse((& node -p "process.versions.node.split('.')[0]"), [ref]$nodeMajor)
if ($nodeMajor -lt 20) { Fail $nodeRequired }

if (-not (Test-Path -LiteralPath 'node_modules')) {
  Write-Host '依存パッケージをインストールしています (npm ci)...'
  & npm ci
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci に失敗しました。上のエラーを確認してください。' }
}

if (-not (Test-Path -LiteralPath 'dist/server/prod.js') -or -not (Test-Path -LiteralPath 'dist/client/index.html')) {
  Write-Host 'ビルドしています (npm run build)...'
  & npm run build
  if ($LASTEXITCODE -ne 0) { Fail 'ビルドに失敗しました。上のエラーを確認してください。' }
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

Write-Host "local-design を起動します (保存先: $workspace)"
Write-Host 'このウィンドウを閉じると終了します。'
& node @nodeArgs
exit $LASTEXITCODE
