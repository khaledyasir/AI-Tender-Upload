@echo off
chcp 65001 >nul
echo Starting TenderJo (Frontend + AI API). Make sure SQL Server is running.
echo If this is a fresh setup, run:  npm run db:setup
start cmd /k "chcp 65001 >nul && npm run dev:all"
