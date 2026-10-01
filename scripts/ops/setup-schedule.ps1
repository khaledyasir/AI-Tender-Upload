<#
  Registers a Windows Scheduled Task that runs the tender scraper twice a day:
  17:00 and 22:00, because data entry collects most tenders through the evening.

    .\scripts\ops\setup-schedule.ps1      # create or update the task
    .\scripts\ops\setup-schedule.ps1 -Remove  # delete it

  The task runs as the current user, only while that user is logged on. To run it
  headless (machine on, nobody logged in), open Task Scheduler, find
  "TenderJo Tender Scrape", and tick "Run whether user is logged on or not".

  Needs: Node.js on the system PATH, the DB reachable, and .env filled in.
  Output is appended to scrape-job.log in the project folder.
#>
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$TaskName = 'TenderJo Tender Scrape'
$Cmd  = Join-Path $PSScriptRoot 'run-scrape.cmd'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # scripts/ops -> project root

if ($Remove) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Removed scheduled task '$TaskName'."
  return
}

if (-not (Test-Path $Cmd)) { throw "run-scrape.cmd not found next to this script." }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Warning "node is not on PATH - the task will fail until Node.js is on the system PATH."
}

$action   = New-ScheduledTaskAction -Execute $Cmd -WorkingDirectory $Root
$triggers = @(
  New-ScheduledTaskTrigger -Daily -At 5:00PM
  New-ScheduledTaskTrigger -Daily -At 10:00PM
)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Hours 4) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers `
  -Settings $settings -Force `
  -Description 'Re-checks every active TenderJo watchlist for new tenders.' | Out-Null

Write-Host "Registered '$TaskName' - runs daily at 17:00 and 22:00."
Write-Host "  command : $Cmd"
Write-Host "  log     : $(Join-Path $Root 'scrape-job.log')"
Write-Host "Test it now:  Start-ScheduledTask -TaskName '$TaskName'"
