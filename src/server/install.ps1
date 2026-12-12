param([switch]$OpenSetup)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
if((Get-TimeZone).Id -ne 'Eastern Standard Time'){throw 'Server timezone must be Eastern before installing the 12:15 task; no system timezone was changed'}
$projectRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$dataRoot=Join-Path $projectRoot 'data'
New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
$python=(Get-Command python.exe -ErrorAction Stop).Source
$pythonw=Join-Path (Split-Path $python) 'pythonw.exe'
$chrome='C:\Program Files\Google\Chrome\Application\chrome.exe'
if(-not (Test-Path -LiteralPath $chrome)){throw 'Installed Google Chrome was not found'}
$extension=Join-Path $dataRoot 'chrome-extension'
$manifest=Get-Content -LiteralPath (Join-Path $extension 'manifest.json') -Raw | ConvertFrom-Json
$sha=[Security.Cryptography.SHA256]::Create()
$keyHash=$sha.ComputeHash([Convert]::FromBase64String($manifest.key))
$id=''
foreach($byte in $keyHash[0..15]){$id += [char](97+($byte -shr 4));$id += [char](97+($byte -band 15))}
$parent=Split-Path $projectRoot
$config=@{python=$python;chrome=$chrome;profile=(Join-Path $dataRoot 'chrome-profile');extension_id=$id;email_helper=(Join-Path $parent 'BlackHole_Tech_Expenses\src\service_email.py');daily_time='12:15';time_zone='Eastern Standard Time'}
if(-not(Test-Path -LiteralPath $config.email_helper)){throw 'Established SMTP helper not found'}
New-Item -ItemType Directory -Path $config.profile -Force | Out-Null
$config | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dataRoot 'server-config.json') -Encoding UTF8
# Private browser/session state remains local to this Windows account and SYSTEM.
& icacls.exe $dataRoot /inheritance:r /grant:r ($env:USERNAME+':(OI)(CI)F') 'SYSTEM:(OI)(CI)F' | Out-Null
if($LASTEXITCODE -ne 0){throw 'Could not restrict runtime/profile permissions'}
$hostExe=Join-Path $dataRoot 'FreeGamesClaimNative.exe'
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /target:exe /reference:System.Web.Extensions.dll (('/out:'+$hostExe)) (Join-Path $PSScriptRoot 'native_launcher.cs')
if($LASTEXITCODE -ne 0){throw 'Native host compilation failed'}
$hostManifest=Join-Path $dataRoot 'native-host.json'
@{name='com.free_games_claim.daily';description='Free Games Claim daily completion bridge';path=$hostExe;type='stdio';allowed_origins=@('chrome-extension://'+$id+'/')} | ConvertTo-Json | Set-Content -LiteralPath $hostManifest -Encoding ASCII
$registry='HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.free_games_claim.daily'
New-Item -Path $registry -Force | Out-Null
Set-Item -LiteralPath $registry -Value $hostManifest
$runner=Join-Path $PSScriptRoot 'runner.pyw'
$principal=New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 40)
$dailyAction=New-ScheduledTaskAction -Execute $pythonw -Argument ('"'+$runner+'" daily') -WorkingDirectory $projectRoot
$watchAction=New-ScheduledTaskAction -Execute $pythonw -Argument ('"'+$runner+'" watchdog') -WorkingDirectory $projectRoot
$dailyTrigger=New-ScheduledTaskTrigger -Daily -At '12:15'
$logonTrigger=New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$repeat=New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName 'Free Games Claim Daily' -Action $dailyAction -Trigger $dailyTrigger -Principal $principal -Settings $settings -Force | Out-Null
Register-ScheduledTask -TaskName 'Free Games Claim Watchdog' -Action $watchAction -Trigger @($logonTrigger,$repeat) -Principal $principal -Settings $settings -Force | Out-Null
$setupAction=New-ScheduledTaskAction -Execute $pythonw -Argument ('"'+$runner+'" setup') -WorkingDirectory $projectRoot
Register-ScheduledTask -TaskName 'Free Games Claim Setup' -Action $setupAction -Principal $principal -Settings $settings -Force | Out-Null
$escaped=[System.Net.WebUtility]::HtmlEncode($extension)
$setup=@"
<!doctype html><html><head><meta charset="utf-8"><title>Free Games Claim Setup</title><style>body{color-scheme:dark;background:#0b1019;color:#e5ecf7;font:18px/1.7 system-ui;max-width:850px;margin:60px auto;padding:24px}code{color:#a7c8ff}a{color:#a7c8ff}</style></head><body><h1>Free Games Claim Setup</h1><p>This Chrome window has its own persistent profile. Other apps use their own Chrome instances.</p><ol><li>Open <code>chrome://extensions</code> in this window and enable Developer mode.</li><li>Select <b>Load unpacked</b> and choose:<p><code>$escaped</code></p></li><li>Open the extension's Settings &amp; activity page.</li><li>Sign in to Epic, Steam and GOG in this window. Use each store's Remember me option.</li><li>Select <b>Check now</b>, then enable <b>daily claiming</b> and save settings when ready.</li></ol><p>Daily at <b>12:15 Eastern</b>, the server reopens this profile, completes a check, and closes it normally after success. Login or security issues keep it open and send an email from your configured account to itself.</p><p>You can close this setup window after setup. The saved profile will be reused.</p></body></html>
"@
$setup | Set-Content -LiteralPath (Join-Path $dataRoot 'setup.html') -Encoding UTF8
$desktop=[Environment]::GetFolderPath('Desktop')
$shell=New-Object -ComObject WScript.Shell
$link=$shell.CreateShortcut((Join-Path $desktop 'Free Games Claim Setup.lnk'));$link.TargetPath=$pythonw;$link.Arguments='"'+$runner+'" setup';$link.WorkingDirectory=$projectRoot;$link.WindowStyle=7;$link.Save()
$statusUrl='[InternetShortcut]'+[Environment]::NewLine+'URL='+([Uri](Join-Path $dataRoot 'status.html')).AbsoluteUri
[IO.File]::WriteAllText((Join-Path $desktop 'Free Games Claim Status.url'),$statusUrl)
& $python $runner init
if($LASTEXITCODE -ne 0){throw 'Initial status report failed'}
if($OpenSetup){Start-ScheduledTask -TaskName 'Free Games Claim Setup'}
Write-Output ('Extension ID: '+$id)
Write-Output ('Dedicated profile: '+$config.profile)
Write-Output 'Registered daily task at 12:15 Eastern; logon and five-minute watchdog are configured.'
Write-Output 'Daily claiming remains paused until the extension is installed and enabled by the user.'
