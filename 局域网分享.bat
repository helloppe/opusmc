@echo off
chcp 65001 >nul
title OpusMC 局域网分享
cd /d "%~dp0"
echo.
echo   正在启动分享服务（8090 端口）...
where py >nul 2>nul
if not errorlevel 1 ( start "" /b py -m http.server 8090 --bind 0.0.0.0 ) else ( start "" /b python -m http.server 8090 --bind 0.0.0.0 )
timeout /t 3 >nul
echo.
echo   自己这台电脑： http://127.0.0.1:8090/
echo   同一个 WiFi 的别人，用下面这个地址：
echo.
ipconfig | findstr /i "IPv4"
echo.
echo   地址就是 http:// 加上上面那串数字，后面接 :8090/
echo   同学必须连同一个 WiFi；关掉这个黑窗口就停止分享
echo.
start "" "http://127.0.0.1:8090/"
pause
