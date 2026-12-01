# SSH über Port 443: powershell -c "irm https://ssh.benjaminberger.at/i | iex"
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
$H = 'ssh.benjaminberger.at'
# WindowsApps steht bei jedem Windows 10/11 schon im PATH: bb geht sofort, auch im offenen cmd.exe-Fenster
$D = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps'
if (-not ((";$env:Path;") -like "*;$D;*" -and (Test-Path $D))) { $D = Join-Path $env:LOCALAPPDATA 'bb' }
$B = Join-Path $D 'bb.exe'
New-Item -ItemType Directory -Force $D | Out-Null
$a = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
Invoke-WebRequest -UseBasicParsing "https://$H/dl/bb-windows-$a.exe" -OutFile "$B.new"
try { Move-Item -Force "$B.new" $B } catch { Write-Host 'bb.exe läuft noch, alte Version bleibt.'; Remove-Item -Force "$B.new" }
$p = [Environment]::GetEnvironmentVariable('Path', 'User')
if ((";$p;") -notlike "*;$D;*") { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ";$D").TrimStart(';'), 'User') }
if ((";$env:Path;") -notlike "*;$D;*") { $env:Path += ";$D" }
# Auch normales ssh/scp/sftp: ssh bb
$S = Join-Path $HOME '.ssh'; New-Item -ItemType Directory -Force $S | Out-Null
$utf8 = New-Object Text.UTF8Encoding $false
$kh = Join-Path $S 'known_hosts'; $line = "$H {{HOSTKEY}}"
if (-not ((Test-Path $kh) -and (Select-String -Quiet -SimpleMatch $line $kh))) { [IO.File]::AppendAllText($kh, "$line`n", $utf8) }
$cf = Join-Path $S 'config'
if (-not ((Test-Path $cf) -and (Select-String -Quiet '^Host bb$' $cf))) {
  [IO.File]::AppendAllText($cf, "`nHost bb`n    HostName $H`n    User benj`n    HostKeyAlias $H`n    ProxyCommand `"$($B -replace '\\','/')`" proxy`n    ServerAliveInterval 30`n", $utf8)
}
Write-Host "bb installiert ($B). Später einfach bb eingeben (cmd oder PowerShell), auch ssh bb und scp datei bb: gehen."
& $B {{CODE}}
