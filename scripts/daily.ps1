# Daily top-up of the publishing queue on this laptop: make a few reels from the stack, queue them,
# commit data/stack.json. Keeps the queue from running dry. Needs the publishing queue (README).
#   pnpm daily:install     install the daily task (14:00 local time)
#   pnpm daily:remove      remove it
#   pnpm daily:run | daily:status
# "run" appends to .cache\daily.log. If the laptop is off at 14:00 it runs at the next start-up.
# Plain ASCII only: Windows PowerShell 5.1 reads scripts without a BOM as ANSI.
param([Parameter(Mandatory = $true)][ValidateSet("install", "uninstall", "run", "status")][string]$Action)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$TaskName = "Repo Reels daily"
$Log = Join-Path $Root ".cache\daily.log"
$Me = "$env:USERDOMAIN\$env:USERNAME"
$Count = 5  # a bit over 3 posts a day; small enough for the free Groq/Gemini limits

function Invoke-Logged([string]$what) {
    Add-Content -Path $Log -Value "--- $(Get-Date -Format s) $what"
    & cmd.exe /c "$what >> `"$Log`" 2>&1"
    return $LASTEXITCODE
}

switch ($Action) {
    "run" {
        New-Item -ItemType Directory -Force -Path (Split-Path $Log) | Out-Null
        if ((Test-Path $Log) -and (Get-Item $Log).Length -gt 5MB) { Move-Item -Force $Log "$Log.1" }
        # pnpm.cmd, not pnpm.ps1: the steps run under cmd.exe, which can't run a .ps1 (it silently did nothing).
        $pnpm = (Get-Command pnpm.cmd -ErrorAction SilentlyContinue).Source
        if (-not $pnpm) { $pnpm = Join-Path $env:LOCALAPPDATA "pnpm\pnpm.cmd" }
        Set-Location $Root
        $env:NO_COLOR = "1"
        Add-Content -Path $Log -Value "`r`n=== $(Get-Date -Format s) daily run ==="
        # Copy back what the cloud published first, so nothing published counts as waiting.
        Invoke-Logged "`"$pnpm`" -s reel queue pull" | Out-Null
        # A rate limit stops the batch early; whatever was made still gets queued. --when-needed: only
        # once the queue has under 2 days left, so what gets posted is never very old.
        Invoke-Logged "`"$pnpm`" -s reel batch --count $Count --when-needed" | Out-Null
        Invoke-Logged "`"$pnpm`" -s reel queue add --waiting" | Out-Null
        if (git status --porcelain data/stack.json) {
            Invoke-Logged "git add data/stack.json && git commit -q -m `"Stack: daily batch $(Get-Date -Format yyyy-MM-dd)`" && git push -q" | Out-Null
        }
        Add-Content -Path $Log -Value "=== $(Get-Date -Format s) done ==="
    }
    "install" {
        $taskAction = New-ScheduledTaskAction -Execute "powershell.exe" -WorkingDirectory $Root `
            -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`" run"
        $trigger = New-ScheduledTaskTrigger -Daily -At "14:00"
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
            -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 4) -MultipleInstances IgnoreNew
        $principal = New-ScheduledTaskPrincipal -UserId $Me -LogonType Interactive -RunLevel Limited
        Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger -Settings $settings -Principal $principal `
            -Description "Makes $Count reels from the stack and adds them to the publishing queue. Logs: $Log" -Force | Out-Null
        Write-Host "Installed: every day at 14:00 (or at the next start-up if the laptop was off)."
    }
    "uninstall" {
        if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
            Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
            Write-Host "Removed the daily task."
        } else { Write-Host "No daily task was installed." }
    }
    "status" {
        $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        if ($task) {
            $info = $task | Get-ScheduledTaskInfo
            Write-Host "Daily task: on. Last run $($info.LastRunTime) (result $($info.LastTaskResult)), next $($info.NextRunTime)"
        } else { Write-Host "Daily task: off (pnpm daily:install)" }
        if (Test-Path $Log) { Write-Host "`nLast log lines ($Log):"; Get-Content $Log -Tail 12 -Encoding UTF8 }
    }
}
