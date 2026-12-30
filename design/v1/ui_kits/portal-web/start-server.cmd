@echo off
setlocal

set "PORT=4173"
set "URL=http://localhost:%PORT%/index.html"

cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (
  set "PYTHON_CMD=py"
) else (
  where python >nul 2>nul
  if %errorlevel%==0 (
    set "PYTHON_CMD=python"
  ) else (
    echo Python was not found. Install Python or add it to PATH.
    pause
    exit /b 1
  )
)

echo Starting portal-web UI kit at %URL%
start "portal-web static server" cmd /k "%PYTHON_CMD% -m http.server %PORT%"

ping -n 2 127.0.0.1 >nul
start "" "%URL%"

endlocal
