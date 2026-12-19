param([switch]$Build, [switch]$Portable)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
function Check-Exit {
    if ($LASTEXITCODE -ne 0) { throw "Command failed with exit code $LASTEXITCODE" }
}

$bin = Join-Path $PWD '.local\node_modules\@embedded-postgres\windows-x64\native\bin'
if ($Portable -and !(Test-Path '.env') -and !$env:DATABASE_URL) {
    if (Test-Path '.local/pgdata') { throw 'Existing pgdata found. Restore .env instead.' }
    npm.cmd install --prefix .local --ignore-scripts --no-fund --no-audit @embedded-postgres/windows-x64@17.12.0-beta.19
    Check-Exit
    $pw = [guid]::NewGuid().ToString('N')
    $pw | Set-Content -Encoding ascii .local/pgpw
    & "$bin\initdb.exe" -D .local/pgdata -A scram-sha-256 -U flowpilot -E UTF8 --locale=C --pwfile=.local/pgpw
    Check-Exit
    "DATABASE_URL=postgresql+psycopg://flowpilot:$pw@127.0.0.1:55438/postgres" | Set-Content -Encoding ascii .env
    Remove-Item -LiteralPath .local/pgpw
}
if (!(Test-Path '.env') -and !$env:DATABASE_URL) {
    throw 'Provide DATABASE_URL in .env or use -Portable on Windows x64.'
}
if ((Test-Path '.local/pgdata/PG_VERSION') -and (Test-Path "$bin\pg_ctl.exe")) {
    & "$bin\pg_ctl.exe" -D .local/pgdata status | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & "$bin\pg_ctl.exe" -D .local/pgdata -l .local/pg.log -o '-p 55438 -h 127.0.0.1' -w start
        Check-Exit
    }
}
if ($Build -or !(Test-Path 'apps/web/dist/index.html')) {
    Push-Location apps/web
    try {
        pnpm.cmd install --frozen-lockfile
        Check-Exit
        pnpm.cmd build
        Check-Exit
    } finally { Pop-Location }
}
Set-Location apps/server
uv run --frozen alembic upgrade head
Check-Exit
Write-Host 'FlowPilot: http://127.0.0.1:8000'
uv run --frozen uvicorn main:app --host 127.0.0.1 --port 8000 --no-access-log
Check-Exit
