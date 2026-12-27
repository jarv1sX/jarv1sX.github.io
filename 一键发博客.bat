@echo off
chcp 65001 >nul
title Blog Publisher Studio - jarv1sX.github.io
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先确认已安装 Node.js。
  pause
  exit /b 1
)

if "%~1"=="" (
  node "tools\blog-publisher.mjs" gui
) else (
  node "tools\blog-publisher.mjs" gui "%~1"
)
