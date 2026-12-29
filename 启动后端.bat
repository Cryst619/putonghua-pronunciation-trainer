@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel%==0 (
  set "NODE=node"
) else (
  echo [ERROR] 未检测到 Node.js，请先安装 Node.js 20 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

if not exist config.local.json (
  echo [提示] 首次运行，正在从模板生成 config.local.json ...
  copy /Y config.local.example.json config.local.json >nul
  echo [提示] 请用记事本打开 config.local.json，填入讯飞 appid/apiKey/apiSecret 后重新运行本脚本。
  pause
  exit /b 0
)

echo Starting server on http://127.0.0.1:8787 ...
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start "" http://127.0.0.1:8787"
"%NODE%" server\main.mjs
echo.
echo Server stopped. Press any key to close.
pause >nul
