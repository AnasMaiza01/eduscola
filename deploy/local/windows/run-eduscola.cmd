@echo off
setlocal
REM Working directory is the application install. The env file is NOT in that directory.
if "%EDUSCOLA_ENV_FILE%"=="" (
  echo Set EDUSCOLA_ENV_FILE to the absolute path of eduscola.env
  exit /b 1
)
set EDUSCOLA_DEPLOYMENT=local
REM Load KEY=value lines. Values must not contain unescaped & or %.
for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%EDUSCOLA_ENV_FILE%") do (
  if not "%%A"=="" set "%%A=%%B"
)
set EDUSCOLA_DEPLOYMENT=local
cd /d "%~dp0..\..\.."
node deploy\local\check-runtime.mjs || exit /b 1
npm run local:server
