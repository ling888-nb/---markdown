@echo off
setlocal
cd /d "%~dp0"
start "" /B cmd /c "npm run dev -- --port 5173"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:5173"
endlocal
