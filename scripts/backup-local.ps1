param(
    [string]$DatabaseName = 'collabcanvas',
    [string]$BackupRoot = (Join-Path $PSScriptRoot '..\backups')
)

$ErrorActionPreference = 'Stop'
$envFile = Join-Path $PSScriptRoot '..\backend\.env'
if (-not (Test-Path $envFile)) { throw "Missing $envFile" }
$flywayLine = (Get-Content $envFile | Where-Object { $_ -match '^FLYWAY_DATABASE_URL=' } | Select-Object -First 1)
if (-not $flywayLine) { throw 'FLYWAY_DATABASE_URL not found in backend/.env' }

$rawUrl = $flywayLine.Substring('FLYWAY_DATABASE_URL='.Length).Trim().Trim('"').Trim("'")
$uri = [System.Uri]$rawUrl
$userInfo = $uri.UserInfo.Split(':', 2)
$dbUser = [System.Uri]::UnescapeDataString($userInfo[0])
$dbPass = [System.Uri]::UnescapeDataString($userInfo[1])
$dbHost = $uri.Host
$dbPort = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (-not $pgDump) {
    $candidates = Get-ChildItem 'C:\Program Files\PostgreSQL' -Filter 'pg_dump.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $candidates) { throw 'pg_dump not found on PATH or C:\Program Files\PostgreSQL' }
    $pgDump = $candidates.FullName
} else {
    $pgDump = $pgDump.Source
}

New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outDir = Join-Path $BackupRoot "${DatabaseName}-${stamp}"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$dumpFile = Join-Path $outDir "${DatabaseName}.dump"
$env:PGPASSWORD = $dbPass
try {
    & $pgDump -h $dbHost -p $dbPort -U $dbUser -F c -b -f $dumpFile $DatabaseName
    if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE" }
} finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

$uploadsDir = Join-Path $PSScriptRoot '..\backend\uploads'
if (Test-Path $uploadsDir) {
    $uploadsZip = Join-Path $outDir 'uploads.zip'
    Compress-Archive -Path (Join-Path $uploadsDir '*') -DestinationPath $uploadsZip -Force -ErrorAction SilentlyContinue
}

Write-Host "Backup completed: $outDir"
