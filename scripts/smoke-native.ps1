param([Parameter(Mandatory=$true)][string]$Binary)
$ErrorActionPreference = 'Stop'
$root = Join-Path ([System.IO.Path]::GetTempPath()) ('talos-native-smoke-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
$priorLocation = Get-Location
$savedEnvironment = @{}
foreach ($name in @('HOME','USERPROFILE','PATH','TALOS_CONFIG_DIR','TALOS_NO_GLOBAL_CONFIG','TALOS_NO_UPDATE_CHECK','TALOS_NO_LOGIN','TALOS_NO_ONBOARDING','TALOS_DEFAULT_TRUST','TALOS_MODELS_DEV','TALOS_WORKSPACE_SESSIONS','BUN_BE_BUN','BUN_OPTIONS','NODE_OPTIONS')) {
    $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
try {
    $exe = Join-Path $root 'talos.exe'
    Copy-Item -LiteralPath $Binary -Destination $exe
    $env:HOME = $root
    $env:USERPROFILE = $root
    $env:TALOS_CONFIG_DIR = Join-Path $root 'config'
    $env:TALOS_NO_GLOBAL_CONFIG = '1'
    $env:TALOS_NO_UPDATE_CHECK = '1'
    $env:TALOS_NO_LOGIN = '1'
    $env:TALOS_NO_ONBOARDING = '1'
    $env:TALOS_DEFAULT_TRUST = 'deny'
    $env:TALOS_MODELS_DEV = '0'
    $env:TALOS_WORKSPACE_SESSIONS = '0'
    Remove-Item Env:BUN_BE_BUN -ErrorAction SilentlyContinue
    Remove-Item Env:BUN_OPTIONS -ErrorAction SilentlyContinue
    Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue
    Set-Location $root
    $version = & $exe --version
    if ($LASTEXITCODE -ne 0 -or "$version" -notmatch '\d+\.\d+\.\d+' -or "$version" -match 'dev') { throw 'Native version smoke failed' }
    $help = & $exe --help
    if ($LASTEXITCODE -ne 0 -or "$help" -notmatch '--print') { throw 'Native help smoke failed' }
    $doctor = & $exe --doctor --json
    if ($LASTEXITCODE -notin @(0,1) -or -not ($doctor | ConvertFrom-Json).checks) { throw 'Native doctor smoke failed' }
    $helper = Join-Path $root 'helper.cjs'
    [System.IO.File]::WriteAllText($helper, "console.log('WINDOWS_EMBEDDED_RUNTIME_OK')")
    $env:BUN_BE_BUN = '1'
    $env:PATH = $root
    $result = & $exe run $helper
    if ($LASTEXITCODE -ne 0 -or "$result" -notmatch 'WINDOWS_EMBEDDED_RUNTIME_OK') { throw 'Native helper runtime smoke failed' }
    Write-Output 'PASS: Windows executable relocated, version, help, doctor and embedded runtime without Node/Bun on PATH'
} finally {
    Set-Location $priorLocation
    foreach ($name in $savedEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process') }
    Remove-Item -LiteralPath $root -Recurse -Force
}
