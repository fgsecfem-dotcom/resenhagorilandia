# Recompila o ajudante da ilha. O .exe acompanha o app dentro de resources/app/overlay.
$ErrorActionPreference = 'Stop'
$overlay = Join-Path (Split-Path $PSScriptRoot) 'overlay'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
& $csc /nologo /warnaserror+ /optimize+ /target:winexe /platform:anycpu "/out:$overlay\foreground.exe" "$overlay\foreground.cs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
