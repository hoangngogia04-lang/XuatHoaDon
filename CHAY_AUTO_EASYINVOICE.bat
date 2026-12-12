@echo off
title NGO GIA POS - Auto EasyInvoice Server
cd /d "%~dp0"
echo ========================================================
echo   NGO GIA POS - TOOL DAY HOA DON TU DONG LEN EASYINVOICE
echo ========================================================
echo.
echo Dang khoi dong may chu tai http://localhost:3000 ...
echo (Giu cua so nay mo trong luc su dung tinh nang Day len EasyInvoice)
echo.
node server.js
pause
