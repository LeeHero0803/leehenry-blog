@echo off
chcp 65001 >nul
REM Launcher for the friend-circle proxy subscription manager (GUI).
REM Double-click this file. Do not double-click manage_sub_helper.pyw directly: on this PC the .pyw
REM association points at a Python 3.11 that no longer exists, so it would fail silently.
where pythonw >nul 2>&1 && ( start "" pythonw "%~dp0manage_sub_helper.pyw" & exit /b 0 )
py -3.10 -c "import tkinter" >nul 2>&1 && ( start "" pyw -3.10 "%~dp0manage_sub_helper.pyw" & exit /b 0 )
echo [ERR] 找不到可用的 Python（需要带 tkinter 的 Python 3）。
echo       请安装 Python 3 并勾选 "Add python.exe to PATH"，然后重试。
pause
