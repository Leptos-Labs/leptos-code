# Installs Leptos Code on Windows, or updates it to the newest version. No administrator rights needed.
# LEPTOS_CODE_BIN   another folder than .local\bin in your user folder
# LEPTOS_CODE_FROM  another release, like https://github.com/Leptos-Labs/leptos-code/releases/download/v0.1.0
# (a block, so that a download of this script that was cut off runs nothing; only .NET and what Windows PowerShell 5.1 has)
& {
  $ErrorActionPreference = 'Stop'
  function Stop-Install($why) { throw "leptos-code: $why" }
  # (a virus scanner has a program open for a moment after it was written or started)
  function Move-Program($path, $to) {
    for ($tries = 1; ; $tries++) {
      try { [IO.File]::Move($path, $to); return } catch { if ($tries -ge 60) { throw } }
      Start-Sleep -Milliseconds 250
    }
  }

  $from = if ($env:LEPTOS_CODE_FROM) { $env:LEPTOS_CODE_FROM.TrimEnd('/') } else { 'https://github.com/Leptos-Labs/leptos-code/releases/latest/download' }
  $bin = if ($env:LEPTOS_CODE_BIN) { [IO.Path]::GetFullPath($env:LEPTOS_CODE_BIN) } else { [IO.Path]::Combine($env:USERPROFILE, '.local', 'bin') }
  # (the registry: a program for x64 is told AMD64 on an arm64 computer too)
  $processor = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment').PROCESSOR_ARCHITECTURE
  if ($processor -ne 'AMD64') { Stop-Install "there is no build for Windows on a processor of the kind $processor, only for x64" }

  $name = 'leptos-code-windows-x64.zip'
  $program = [IO.Path]::Combine($bin, 'leptos.exe')
  $temp = [IO.Path]::Combine($bin, '.leptos-code.' + [Guid]::NewGuid().ToString('N'))
  $protocols = [Net.ServicePointManager]::SecurityProtocol
  [IO.Directory]::CreateDirectory($temp) | Out-Null
  try {
    # (what an older Windows doesn't offer by itself, and GitHub asks for)
    [Net.ServicePointManager]::SecurityProtocol = $protocols -bor [Net.SecurityProtocolType]::Tls12
    foreach ($file in $name, 'SHA256SUMS') {
      Write-Host "Downloading $file"
      try { (New-Object Net.WebClient).DownloadFile("$from/$file", [IO.Path]::Combine($temp, $file)) }
      catch { Stop-Install "couldn't download $from/$file" }
    }
    $zip = [IO.Path]::Combine($temp, $name)
    $line = [IO.File]::ReadAllLines([IO.Path]::Combine($temp, 'SHA256SUMS')) | Where-Object { $_ -match "^[0-9a-f]{64} [ *]$([Regex]::Escape($name))$" } | Select-Object -First 1
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($zip)
    try { $got = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() } finally { $stream.Dispose() }
    if (-not $line -or $line.Substring(0, 64) -cne $got) { Stop-Install 'the download is damaged (its checksum is wrong), so nothing was installed' }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $new = [IO.Path]::Combine($temp, 'leptos.exe')
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try { [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry('leptos.exe'), $new) } finally { $archive.Dispose() }
    $version = $null
    try { $version = & $new --version } catch {}
    if (-not $version -or $LASTEXITCODE -ne 0) { Stop-Install "it doesn't run on this computer, so nothing was installed" }

    # Windows doesn't replace a program that runs, but it can get another name: the next install removes that one.
    foreach ($old in [IO.Directory]::GetFiles($bin, '.leptos-code-old-*.exe')) { try { [IO.File]::Delete($old) } catch {} }
    $old = [IO.Path]::Combine($bin, '.leptos-code-old-' + [Guid]::NewGuid().ToString('N') + '.exe')
    $isUpdate = [IO.File]::Exists($program)
    if ($isUpdate) { Move-Program $program $old }
    try { Move-Program $new $program }
    catch {
      if ($isUpdate) { Move-Program $old $program }
      Stop-Install "another program has the download open, so nothing was installed. Try again in a moment"
    }
    if ($isUpdate) { try { [IO.File]::Delete($old) } catch {} }
    # (the launcher from before had this name too, and Git Bash would start that one)
    foreach ($before in 'leptos.cmd', 'leptos') {
      $file = [IO.Path]::Combine($bin, $before)
      if ([IO.File]::Exists($file) -and [IO.File]::ReadAllText($file).Contains('LEPTOS_LAUNCHER')) { [IO.File]::Delete($file) }
    }
  } finally {
    [Net.ServicePointManager]::SecurityProtocol = $protocols
    try { [IO.Directory]::Delete($temp, $true) } catch {}
  }

  Write-Host "Installed $version in $bin"
  # (the registry itself: [Environment] would fill in the %VARIABLES% of a Path, and change its type)
  $settings = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
  $path = [string]$settings.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
  $known = "$([Environment]::GetEnvironmentVariable('Path', 'Machine'));$path" -split ';' | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') }
  if ($known -notcontains $bin.TrimEnd('\')) {
    $kind = if ($path) { $settings.GetValueKind('Path') } else { 'ExpandString' }
    $settings.SetValue('Path', ((@($path.TrimEnd(';'), $bin) | Where-Object { $_ }) -join ';'), $kind)
    # (removing a variable that isn't there tells Windows that Path changed)
    [Environment]::SetEnvironmentVariable('LEPTOS_CODE_PATH_CHANGED', $null, 'User')
    Write-Host 'Added that folder to your Path'
  }
  Write-Host "`nOpen a new window, go to the folder of a project and run: leptos"
  Write-Host 'The first time, /login asks where your models come from: a Leptos, or your own API key.'
}
