# Builds resources/bin/statusline-sink.exe with the C# compiler that ships with Windows (.NET Framework 4).
# Skips the build when the exe is newer than the source.
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $PSScriptRoot 'StatusLineSink.cs'
$outDir = Join-Path $root 'resources\bin'
$out = Join-Path $outDir 'statusline-sink.exe'

if ((Test-Path $out) -and ((Get-Item $out).LastWriteTime -ge (Get-Item $src).LastWriteTime)) {
    Write-Output 'statusline-sink.exe is up to date'
    exit 0
}

$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $fw 'csc.exe'
if (-not (Test-Path $csc)) {
    Write-Error "C# compiler not found at $csc"
    exit 1
}

New-Item -ItemType Directory -Force $outDir | Out-Null
& $csc /nologo /codepage:65001 /target:exe /optimize+ `
    "/r:$fw\System.Web.Extensions.dll" `
    "/out:$out" $src
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Output "Built $out"
