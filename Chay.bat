@echo off
chcp 65001 >nul
title Vision - Tro ly e-QLTA
cd /d "%~dp0"
if not exist node_modules (
  echo Chua cai dat. Hay chay Cai-dat.bat truoc.
  pause
  exit /b 1
)
call npm start
echo.
echo Chuong trinh da dung. Neu co loi o tren, hay chup man hinh gui lai.
pause
