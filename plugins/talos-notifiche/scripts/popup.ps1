param([string]$J = "")
$ErrorActionPreference = 'SilentlyContinue'

$info = $null
try { $info = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($J)) | ConvertFrom-Json } catch {}
function Campo($nome) { [string]$info.$nome }

$Casa = Campo 'dati'
if (-not $Casa) { $Casa = Join-Path $env:USERPROFILE '.talos\notifiche' }
try { New-Item -ItemType Directory -Force -Path $Casa | Out-Null } catch {}

$cs  = Join-Path $PSScriptRoot 'riquadro.cs'
$dll = Join-Path $Casa 'riquadro.dll'
$rif = @('System.Windows.Forms', 'System.Drawing', 'UIAutomationClient', 'UIAutomationTypes', 'WindowsBase')

$caricato = $false
$mx = New-Object Threading.Mutex($false, 'Local\TalosNotificaCompila')
try {
  [void]$mx.WaitOne(20000)
  $vecchia = (-not (Test-Path $dll)) -or ((Get-Item $cs).LastWriteTimeUtc -gt (Get-Item $dll).LastWriteTimeUtc)
  if ($vecchia) {
    try { Add-Type -Path $cs -ReferencedAssemblies $rif -OutputAssembly $dll -OutputType Library -ErrorAction Stop } catch {}
  }
} finally { try { $mx.ReleaseMutex() } catch {} }
try { Add-Type -Path $dll -ErrorAction Stop; $caricato = $true } catch {}
if (-not $caricato) {
  try { Add-Type -TypeDefinition (Get-Content $cs -Raw -Encoding UTF8) -ReferencedAssemblies $rif -ErrorAction Stop; $caricato = $true } catch {}
}
if (-not $caricato) { exit 1 }

$posto = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*popup.ps1*' -and $_.ProcessId -ne $PID }).Count

$finestra = [int64]0
try {
  $padri = @{}
  Get-CimInstance Win32_Process | ForEach-Object { $padri[[int]$_.ProcessId] = [int]$_.ParentProcessId }
  $p = [int](Campo 'pid')
  for ($i = 0; $i -lt 12 -and $p -gt 0; $i++) {
    $g = Get-Process -Id $p -ErrorAction SilentlyContinue
    if ($g -and $g.MainWindowHandle -ne [IntPtr]::Zero) { $finestra = $g.MainWindowHandle.ToInt64(); break }
    if (-not $padri.ContainsKey($p)) { break }
    $p = $padri[$p]
  }
} catch {}

$spec = Campo 'tema'
if ($spec -eq 'auto') {
  $chiaro = 1
  try { $chiaro = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -ErrorAction Stop).AppsUseLightTheme } catch {}
  $spec = if ($chiaro -eq 0) { Campo 'temaScuro' } else { Campo 'temaChiaro' }
}

if ((Campo 'muto') -eq 'True') { $env:TALOS_NOTIFICA_MUTO = '1' }
$secondi = 8
try { $s = [int](Campo 'secondi'); if ($s -ge 2 -and $s -le 60) { $secondi = $s } } catch {}

try { [TalosNotifica.Riquadro]::Animazioni((Campo 'entrata'), (Campo 'uscita')) } catch {}

[TalosNotifica.Riquadro]::Mostra((Campo 'evento'), (Campo 'cartella'), (Campo 'sessione'), (Campo 'corpo'), $secondi, (Campo 'wav'), $posto, $finestra, (Campo 'scheda'), $spec)
