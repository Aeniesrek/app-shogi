@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  python -m venv .venv
  .venv\Scripts\python -m pip install -q -r requirements.txt
)
start "" /b cmd /c "ping -n 4 127.0.0.1 >nul & start http://127.0.0.1:8010/"
.venv\Scripts\python -m uvicorn app.main:app --port 8010 --log-level warning
pause
