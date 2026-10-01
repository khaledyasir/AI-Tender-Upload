@echo off
REM Wrapper the Windows Scheduled Task calls (see setup-schedule.ps1).
REM Runs the tender scraper from the project root and appends output to a log.
REM Safe to double-click for a manual test run.
cd /d "%~dp0..\.."
echo ============================================================>> scrape-job.log
echo [%date% %time%] starting scrape-job>> scrape-job.log
node server\scrape-job.mjs %*>> scrape-job.log 2>&1
echo [%date% %time%] exit code %errorlevel%>> scrape-job.log
