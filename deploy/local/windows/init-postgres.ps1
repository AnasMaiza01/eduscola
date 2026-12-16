# Create the local PostgreSQL role and database from DATABASE_URL.
# Refuses a non-loopback host and the hosted database names.
# Run from an elevated prompt only on the customer's machine:
#   $env:DATABASE_URL = 'postgres://eduscola_local:CHOOSE_ONE@127.0.0.1:5432/eduscola_local'
#   powershell -File deploy\local\windows\init-postgres.ps1
$ErrorActionPreference = 'Stop'
if (-not $env:DATABASE_URL) { throw 'DATABASE_URL is required' }

$uri = [Uri]$env:DATABASE_URL
$hostName = $uri.Host
if ($hostName -notin @('127.0.0.1', 'localhost', '::1')) {
  throw "refusing host $hostName"
}
$role = [Uri]::UnescapeDataString($uri.UserInfo.Split(':')[0])
$password = [Uri]::UnescapeDataString($uri.UserInfo.Split(':')[1])
$database = $uri.AbsolutePath.Trim('/')
if ($database -in @('eduscola2', 'eduscola2_prod')) { throw "refusing database $database" }
if ($role -notmatch '^[a-z][a-z0-9_]{0,62}$' -or $database -notmatch '^[a-z][a-z0-9_]{0,62}$') {
  throw 'role and database must be lowercase identifiers'
}
if (-not $password) { throw 'DATABASE_URL has no password' }

$literal = $password.Replace("'", "''")
$sql = @"
DO `$`$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$role') THEN
    CREATE ROLE $role LOGIN PASSWORD '$literal';
  ELSE
    ALTER ROLE $role WITH LOGIN PASSWORD '$literal';
  END IF;
END
`$`$;
SELECT format('CREATE DATABASE %I OWNER %I', '$database', '$role')
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$database')\gexec
REVOKE ALL ON DATABASE $database FROM PUBLIC;
GRANT CONNECT, TEMP ON DATABASE $database TO $role;
"@

$sql | & psql -v ON_ERROR_STOP=1 -d postgres
if ($LASTEXITCODE -ne 0) { throw "psql exited $LASTEXITCODE" }
Write-Output "role $role and database $database are ready on $hostName"
Write-Output "Restrict pg_hba.conf to 127.0.0.1. See deploy/local/postgres/pg_hba.snippet.conf"
