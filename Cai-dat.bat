@echo off
chcp 65001 >nul
title Vision - Cai dat
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Chua cai Node.js. Hay tai ban LTS tai https://nodejs.org roi chay lai file nay.
  pause
  exit /b 1
)
echo Dang cai thu vien (can Internet, chi lam mot lan)...
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo Cai dat that bai. Hay chup man hinh loi gui lai.
  pause
  exit /b 1
)
echo.
echo Xong. Bay gio bam Chay.bat de mo chuong trinh.
pause
