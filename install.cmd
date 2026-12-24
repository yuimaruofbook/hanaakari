@echo off
where uv >nul 2>nul || (echo uv is required. Run "winget install astral-sh.uv", then open a new window and try again. & pause & exit /b 1)
uv run --no-project --python 3.13 "%~dp0install.py"
pause
