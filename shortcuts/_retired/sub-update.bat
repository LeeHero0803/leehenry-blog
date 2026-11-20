@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul

REM ======================================================================
REM  fcircle 兜底代理订阅 · 连通性测试 / 更新云端订阅链接
REM  用法:
REM    sub-update.bat            交互菜单
REM    sub-update.bat check      只测试云端当前链接
REM    sub-update.bat set        输入新链接 -> 先测试 -> 通过才替换云端
REM
REM  说明:
REM   * 通过 SSH 密钥登录服务器，调用 /opt/apps/fcircle-proxy/sub-tool.py
REM   * 新链接由同目录的 sub-update-set.ps1 读取并校验（避免 cmd 误解析 & | ^ 等字符），
REM     经 SSH 标准输入传到服务器，不出现在命令行/进程列表里，也不回显完整令牌
REM   * 本脚本与 sub-update-set.ps1 必须放在同一目录
REM   * 新链接测试不通过时，云端旧链接保持不变
REM ======================================================================

set "HOST=39.104.64.173"
set "PORT=22"
set "USER=root"
set "KEY=%USERPROFILE%\.ssh\id_ed25519"
set "PY=/root/miniconda3/envs/fcircle-env/bin/python3"
set "TOOL=/opt/apps/fcircle-proxy/sub-tool.py"
if not defined PAUSE_AT_END set "PAUSE_AT_END=1"

if not exist "%KEY%" (
  echo [ERR] 找不到 SSH 私钥: %KEY%
  goto :fail
)
where ssh >nul 2>&1 || ( echo [ERR] 未找到 ssh 命令，请安装 OpenSSH 客户端 & goto :fail )

set "SSH=ssh -n -i "%KEY%" -o BatchMode=yes -o StrictHostKeyChecking=no -o ConnectTimeout=15 -p %PORT% %USER%@%HOST%"

set "MODE=%~1"
if /i "%MODE%"=="check" goto :do_check
if /i "%MODE%"=="set"   goto :do_set

:menu
echo.
echo ================ 兜底抓取代理订阅 ================
echo   1. 测试云端当前订阅链接是否可用
echo   2. 输入新的订阅链接并更新云端
echo   0. 退出
echo ==================================================
set "CHOICE="
set /p "CHOICE=请选择 [1/2/0]: "
if "%CHOICE%"=="1" goto :do_check
if "%CHOICE%"=="2" goto :do_set
if "%CHOICE%"=="0" goto :end
echo 无效选择。
goto :menu

:do_check
echo.
echo [INFO] 连接 %HOST% 并测试云端当前订阅链接（约 10~30 秒）...
echo.
REM 注: 这里的 ssh 带 -n（不读取 stdin），避免吃掉菜单后续输入；set 模式由 ps1 单独调用 ssh
%SSH% "%PY% %TOOL% check"
set "RC=%ERRORLEVEL%"
echo.
call :report %RC% check
goto :after

:do_set
echo.
echo 请粘贴新的订阅链接（Clash 格式，形如 http://IP:端口/令牌/clash-lite）。
echo 直接回车 = 取消。
REM 输入/校验/发送全部交给同目录的 sub-update-set.ps1（cmd 不接触链接内容，避免 & | ^ 等字符出问题）
REM 退出码: 0 ok | 2 输入有误 | 5 取消 | 其余为服务器端 sub-tool 的退出码
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0sub-update-set.ps1" -HostName "%HOST%" -Port "%PORT%" -User "%USER%" -Key "%KEY%" -Py "%PY%" -Tool "%TOOL%"
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="5" ( set "RC=0" & goto :after )
call :report %RC% set
goto :after

:report
if "%~1"=="0" (
  if /i "%~2"=="set" ( echo [OK] 新链接可用，云端订阅已更新。 ) else ( echo [OK] 云端订阅链接可用。 )
  goto :eof
)
if "%~1"=="3" (
  echo [FAIL] 测试未通过。
  if /i "%~2"=="set"   echo        云端链接未改动，请检查新链接是否正确、VPS 代理是否在运行。
  if /i "%~2"=="check" echo        云端当前链接已失效：请选 2 输入新链接。
  goto :eof
)
if "%~1"=="2" ( echo [FAIL] 输入或云端配置有问题（见上方提示）。 & goto :eof )
if "%~1"=="4" ( echo [BUSY] 服务器上的补抓任务正在运行，请几分钟后再试。 & goto :eof )
if "%~1"=="255" ( echo [ERR] SSH 连接失败：请检查网络、密钥或服务器是否在线。 & goto :eof )
echo [ERR] 未知错误，退出码 %~1。
goto :eof

:after
if "%MODE%"=="" (
  echo.
  goto :menu
)
goto :end

:fail
set "RC=1"

:end
if "%PAUSE_AT_END%"=="1" if not "%MODE%"=="" pause
if not defined RC set "RC=0"
exit /b %RC%
