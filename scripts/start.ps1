param([switch]$Build, [switch]$Portable, [switch]$Check)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
function Check-Exit {
    if ($LASTEXITCODE -ne 0) { throw "Command failed with exit code $LASTEXITCODE" }
}

function Require-Tool($Name) {
    if (!(Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Missing $Name on PATH. See README.md for setup."
    }
}
function Assert-FreePort($Port) {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    foreach ($listener in $listeners) {
        if ($listener.Port -eq $Port -and $listener.Address.ToString() -in @('127.0.0.1','0.0.0.0','::')) {
            throw "Port $Port is already in use. If FlowPilot is running, open http://127.0.0.1:8000 instead. Stop it before upgrading."
        }
    }
}

$bin = Join-Path $PWD '.local\node_modules\@embedded-postgres\windows-x64\native\bin'
$initialize = $Portable -and !(Test-Path '.env') -and !$env:DATABASE_URL
$rebuild = $Build -or !(Test-Path 'apps/web/dist/index.html')
Assert-FreePort 8000
Require-Tool uv
if ($rebuild) { Require-Tool node; Require-Tool pnpm.cmd }
if ($initialize) {
    Require-Tool npm.cmd
    Assert-FreePort 55438
    if (Test-Path '.local/pgdata') { throw 'Existing pgdata found. Restore .env instead.' }
} elseif (!(Test-Path '.env') -and !$env:DATABASE_URL) {
    throw 'Provide DATABASE_URL in .env or use -Portable on Windows x64.'
}
if (Test-Path '.local/pgdata') {
    if (!(Test-Path '.local/pgdata/PG_VERSION') -or !(Test-Path "$bin\pg_ctl.exe")) {
        throw 'Incomplete portable PostgreSQL. Preserve .local/pgdata and check .local/pg.log.'
    }
    & "$bin\pg_ctl.exe" -D .local/pgdata status | Out-Null
    if ($LASTEXITCODE -ne 0) { Assert-FreePort 55438 }
}
if ($Check) {
    Write-Host "Preflight OK. Initialize database: $initialize. Build UI: $rebuild. Database connection not tested."
    exit 0
}
if ($initialize) {
    npm.cmd install --prefix .local --ignore-scripts --no-fund --no-audit @embedded-postgres/windows-x64@17.12.0-beta.19
    Check-Exit
    $pw = [guid]::NewGuid().ToString('N')
    $pw | Set-Content -Encoding ascii .local/pgpw
    try {
        & "$bin\initdb.exe" -D .local/pgdata -A scram-sha-256 -U flowpilot -E UTF8 --locale=C --pwfile=.local/pgpw
        Check-Exit
    } finally {
        Remove-Item -LiteralPath .local/pgpw
    }
    "DATABASE_URL=postgresql+psycopg://flowpilot:$pw@127.0.0.1:55438/postgres" | Set-Content -Encoding ascii .env
}
if ((Test-Path '.local/pgdata/PG_VERSION') -and (Test-Path "$bin\pg_ctl.exe")) {
    & "$bin\pg_ctl.exe" -D .local/pgdata status | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & "$bin\pg_ctl.exe" -D .local/pgdata -l .local/pg.log -o '-p 55438 -h 127.0.0.1' -w start
        if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL startup failed. Check .local/pg.log.' }
    }
}
if ($rebuild) {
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
