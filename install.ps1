$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$repo = 'VascendTechnologies/vascend-talos'
$dir = if ($env:TALOS_INSTALL_DIR) { $env:TALOS_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Talos' }
$version = if ($env:TALOS_VERSION) { $env:TALOS_VERSION } else { (Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest").tag_name.TrimStart('v') }
$name = "talos-$version-windows-x64"
$base = "https://github.com/$repo/releases/download/v$version"
$tmp = Join-Path ([IO.Path]::GetTempPath()) "talos-install-$version"

Write-Host "Downloading Talos $version for windows-x64..."
New-Item -ItemType Directory -Force $tmp, $dir | Out-Null
try {
  Invoke-WebRequest "$base/$name.zip" -OutFile (Join-Path $tmp "$name.zip")
  Invoke-WebRequest "$base/SHA256SUMS" -OutFile (Join-Path $tmp 'SHA256SUMS')
  $expected = (Get-Content (Join-Path $tmp 'SHA256SUMS') | Where-Object { $_ -match "  $([regex]::Escape("$name.zip"))$" }) -split '\s+' | Select-Object -First 1
  $actual = (Get-FileHash (Join-Path $tmp "$name.zip") -Algorithm SHA256).Hash
  if (-not $expected -or $actual -ne $expected.ToUpper()) { throw "Checksum mismatch for $name.zip" }
  Expand-Archive (Join-Path $tmp "$name.zip") $tmp -Force
  Copy-Item (Join-Path $tmp "$name\*") $dir -Recurse -Force
} finally {
  [IO.Directory]::Delete($tmp, $true)
}

$path = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($path -split ';') -notcontains $dir) {
  [Environment]::SetEnvironmentVariable('Path', ((@($path, $dir) | Where-Object { $_ }) -join ';'), 'User')
  $env:Path = "$env:Path;$dir"
}

& (Join-Path $dir 'talos.exe') --version
Write-Host "Installed in $dir. Open a new terminal and run: talos"
