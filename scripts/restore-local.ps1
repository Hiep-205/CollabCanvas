param(
    [Parameter(Mandatory = $true)]
    [string]$BackupDir,
    [string]$TargetDatabase = 'collabcanvas_restore_test'
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $BackupDir)) { throw "Backup directory not found: $BackupDir" }

$dumpFile = Get-ChildItem $BackupDir -Filter '*.dump' | Select-Object -First 1
if (-not $dumpFile) { throw "No .dump file found in $BackupDir" }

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

$psql = Get-Command psql -ErrorAction SilentlyContinue
$pgRestore = Get-Command pg_restore -ErrorAction SilentlyContinue
if (-not $psql) {
    $psql = (Get-ChildItem 'C:\Program Files\PostgreSQL' -Filter 'psql.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
} else { $psql = $psql.Source }
if (-not $pgRestore) {
    $pgRestore = (Get-ChildItem 'C:\Program Files\PostgreSQL' -Filter 'pg_restore.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
} else { $pgRestore = $pgRestore.Source }
if (-not $psql -or -not $pgRestore) { throw 'psql or pg_restore not found' }

$env:PGPASSWORD = $dbPass
try {
    $exists = & $psql -h $dbHost -p $dbPort -U $dbUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$TargetDatabase'"
    if (-not $exists) {
        & $psql -h $dbHost -p $dbPort -U $dbUser -d postgres -c "CREATE DATABASE `"$TargetDatabase`";"
        if ($LASTEXITCODE -ne 0) { throw "Failed creating $TargetDatabase" }
    }
    & $pgRestore -h $dbHost -p $dbPort -U $dbUser -d $TargetDatabase --clean --if-exists $dumpFile.FullName
    if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE" }
} finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

$uploadsZip = Join-Path $BackupDir 'uploads.zip'
if (Test-Path $uploadsZip) {
    $restoreUploads = Join-Path $BackupDir 'restored_uploads'
    New-Item -ItemType Directory -Force -Path $restoreUploads | Out-Null
    Expand-Archive -Path $uploadsZip -DestinationPath $restoreUploads -Force
}

Write-Host "Restore verified into database '$TargetDatabase' from $($dumpFile.Name)"
