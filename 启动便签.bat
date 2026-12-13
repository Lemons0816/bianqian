@echo off
cd /d "%~dp0"
REM 优先用"安装版"（已安装到本地，原地运行，启动最快，不会每次自解压）
set "INSTALLED=%LOCALAPPDATA%\Programs\便签\便签.exe"
if exist "%INSTALLED%" (
  start "" "%INSTALLED%"
) else if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" "%~dp0."
) else (
  echo [桌面便签] 缺少运行时，请先执行: npm install
  pause
)
