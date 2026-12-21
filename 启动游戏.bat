@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   OpusMC 本地副本 - 启动本地服务 (http://127.0.0.1:8080)
echo   关闭本窗口即停止服务。
echo.
start "" /b python -m http.server 8080
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8080/"
echo   已在浏览器中打开。若无反应，请手动访问 http://127.0.0.1:8080/
echo.
pause
