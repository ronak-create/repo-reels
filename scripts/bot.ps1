# The review bot on this computer: start at Windows login, restart after a crash, stop/start/status/log.
#   pnpm bot:autostart          install the login task and start the bot now
#   pnpm bot:autostart:remove   stop the bot and remove the login task
#   pnpm bot:start | bot:stop | bot:status | bot:log
# "run" is the supervisor the task launches (hidden): it runs `pnpm discord:bot`, appends output to
# .cache\bot.log, and restarts the bot a minute after it exits. Plain ASCII only: Windows
# PowerShell 5.1 reads scripts without a BOM as ANSI.
param([Parameter(Mandatory = $true)][ValidateSet("install", "uninstall", "start", "stop", "status", "log", "run")][string]$Action)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$TaskName = "Repo Reels bot"
$Log = Join-Path $Root ".cache\bot.log"
$Me = "$env:USERDOMAIN\$env:USERNAME"

function Get-BotProcesses {
    # The supervisor (this script with "run") and the bot itself (node running src/discord/bot.ts).
    Get-CimInstance Win32_Process | Where-Object {
        ($_.Name -eq "node.exe" -and $_.CommandLine -match 'discord[\\/]bot\.ts') -or
        ($_.Name -eq "powershell.exe" -and $_.CommandLine -match 'bot\.ps1"?\s+run')
    }
}

function Start-Supervisor {
    if (Get-BotProcesses | Where-Object { $_.Name -eq "powershell.exe" }) { Write-Host "The bot is already running (pnpm bot:status)."; return }
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Start-ScheduledTask -TaskName $TaskName
    } else {
        Start-Process powershell.exe -WindowStyle Hidden -WorkingDirectory $Root -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "run")
    }
    Write-Host "Started. It's online in about 20 seconds: pnpm bot:status"
}

function Stop-Bot {
    $procs = @(Get-BotProcesses)
    # Supervisor first, so it can't restart the bot in between.
    foreach ($p in ($procs | Sort-Object { $_.Name -ne "powershell.exe" })) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    if ($procs.Count) { Write-Host "Stopped (pids $(($procs | ForEach-Object { $_.ProcessId }) -join ', '))." } else { Write-Host "The bot wasn't running." }
}

switch ($Action) {
    "run" {
        New-Item -ItemType Directory -Force -Path (Split-Path $Log) | Out-Null
        $pnpm = (Get-Command pnpm -ErrorAction SilentlyContinue).Source
        if (-not $pnpm) { $pnpm = Join-Path $env:LOCALAPPDATA "pnpm\pnpm.cmd" }
        Set-Location $Root
        $env:NO_COLOR = "1"  # plain text in the log (picocolors honours it)
        while ($true) {
            if ((Test-Path $Log) -and (Get-Item $Log).Length -gt 5MB) { Move-Item -Force $Log "$Log.1" }
            Add-Content -Path $Log -Value "`r`n=== $(Get-Date -Format s) starting the bot ==="
            # No --replace: if a bot started by hand is running, this one is refused and retries later.
            & cmd.exe /c "`"$pnpm`" discord:bot >> `"$Log`" 2>&1"
            Add-Content -Path $Log -Value "=== $(Get-Date -Format s) the bot exited (code $LASTEXITCODE); restarting in 60s ==="
            Start-Sleep -Seconds 60
        }
    }
    "install" {
        $taskAction = New-ScheduledTaskAction -Execute "powershell.exe" -WorkingDirectory $Root `
            -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`" run"
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $Me
        $trigger.Delay = "PT30S"  # let Wi-Fi connect first
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
            -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew
        $principal = New-ScheduledTaskPrincipal -UserId $Me -LogonType Interactive -RunLevel Limited
        Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger -Settings $settings -Principal $principal `
            -Description "Repo Reels Discord bot (/reel, Approve). Logs: $Log" -Force | Out-Null
        Write-Host "Installed: the bot starts 30s after you log in to Windows."
        Start-Supervisor
    }
    "uninstall" {
        Stop-Bot
        if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
            Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
            Write-Host "Removed the login task."
        } else { Write-Host "No login task was installed." }
    }
    "start" { Start-Supervisor }
    "stop" { Stop-Bot }
    "status" {
        $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Write-Host ("Start at login: " + $(if ($task) { "on" } else { "off (pnpm bot:autostart)" }))
        $bot = @(Get-BotProcesses | Where-Object { $_.Name -eq "node.exe" })
        $sup = @(Get-BotProcesses | Where-Object { $_.Name -eq "powershell.exe" })
        Write-Host ("Bot: " + $(if ($bot.Count) { "running (pid $(($bot | ForEach-Object { $_.ProcessId }) -join ', '))" } else { "not running" }) + $(if ($sup.Count) { ", supervised" } else { "" }))
        if (Test-Path $Log) { Write-Host "`nLast log lines ($Log):"; Get-Content $Log -Tail 8 -Encoding UTF8 }
    }
    "log" {
        if (-not (Test-Path $Log)) { Write-Host "No log yet: $Log"; return }
        Get-Content $Log -Tail 40 -Wait -Encoding UTF8
    }
}
