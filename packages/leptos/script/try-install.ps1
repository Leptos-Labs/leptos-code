param([string]$Out, [switch]$AsStandardUser, [string]$Log)
$ErrorActionPreference = 'Stop'
$installer = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', '..', '..', 'install.ps1'))
$name = 'leptos-code-windows-x64.zip'

if (-not $AsStandardUser) {
  $user = "Zo$([char]0xEB) de Vries"
  $password = ConvertTo-SecureString ([Guid]::NewGuid().ToString() + 'aA1!') -AsPlainText -Force
  New-LocalUser -Name $user -Password $password | Out-Null
  Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $user -ErrorAction SilentlyContinue
  $shared = 'C:\leptos-try'
  New-Item -ItemType Directory -Force "$shared\packages\leptos\script", "$shared\out" | Out-Null
  Copy-Item $installer $shared
  Copy-Item $PSCommandPath "$shared\packages\leptos\script"
  Copy-Item "$Out\*" "$shared\out"
  $log = "$shared\log.txt"
  icacls $shared /grant '*S-1-5-32-545:(OI)(CI)M' /T /Q | Out-Null
  $credential = New-Object Management.Automation.PSCredential ("$env:COMPUTERNAME\$user", $password)
  $run = Start-Process powershell.exe -Credential $credential -LoadUserProfile -WorkingDirectory $shared -PassThru -Wait -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$shared\packages\leptos\script\try-install.ps1", '-AsStandardUser', '-Out', "$shared\out", '-Log', $log
  if (Test-Path $log) { Get-Content $log -Encoding UTF8 }
  if ($run.ExitCode -ne 0 -or -not (Test-Path $log) -or -not (Select-String -Quiet -LiteralPath $log -Pattern '^all passed')) { throw "failed: $($run.ExitCode)" }
  exit 0
}

$script:failed = 0
function Say($text) { [IO.File]::AppendAllText($Log, "$text`r`n") }
function Check($what, $isRight, $info) { if (-not $isRight) { $script:failed++ }; Say "$(if ($isRight) { 'PASS' } else { 'FAIL' }) $what$(if (-not $isRight) { ": $info" })" }
$home1 = [Environment]::GetFolderPath('UserProfile')
function Install($from, $bin) {
  $env:LEPTOS_CODE_FROM = ([Uri]$from).AbsoluteUri
  $env:LEPTOS_CODE_BIN = $bin
  $ErrorActionPreference = 'Continue'
  $said = & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "[IO.File]::ReadAllText('$installer') | Invoke-Expression" 2>&1 | Out-String
  $result = @{ code = $LASTEXITCODE; said = $said }
  $env:LEPTOS_CODE_FROM = $env:LEPTOS_CODE_BIN = $null
  $result
}
function Release($what, $make) {
  $folder = Join-Path $home1 $what
  New-Item -ItemType Directory $folder | Out-Null
  & $make $folder
  $folder
}
function Sums($folder) { [IO.File]::WriteAllText("$folder\SHA256SUMS", (Get-FileHash "$folder\$name").Hash.ToLower() + "  $name`n") }
function Zipped($folder, $text) {
  New-Item -ItemType Directory "$folder\in" | Out-Null
  & $text "$folder\in\leptos.exe"
  Compress-Archive "$folder\in\leptos.exe" "$folder\$name"
  Sums $folder
}
$settings = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
function PathNow { @{ value = $settings.GetValue('Path', $null, 'DoNotExpandEnvironmentNames'); kind = $(if ($null -ne $settings.GetValue('Path')) { "$($settings.GetValueKind('Path'))" }) } }
function SetPath($value, $kind) { if ($null -eq $value) { $settings.DeleteValue('Path', $false) } else { $settings.SetValue('Path', $value, $kind) } }
function Inside($folder) { if (Test-Path -LiteralPath $folder) { @(Get-ChildItem -Force -LiteralPath $folder | ForEach-Object Name) -join ',' } }

try {
  $me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  Say "PowerShell $($PSVersionTable.PSVersion), $($me.Identity.Name), $home1"
  Check 'this is Windows PowerShell 5.1' ($PSVersionTable.PSVersion.Major -eq 5) $PSVersionTable.PSVersion
  Check 'this user is no administrator' (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -and -not ((whoami /groups) -match 'S-1-5-32-544')) ''
  Check 'the user folder has a space and an e with dots' ($home1 -match " " -and $home1.Contains([string][char]0xEB)) $home1

  $damaged = Release 'damaged' { param($to) Copy-Item "$Out\*" $to; $bytes = [IO.File]::ReadAllBytes("$to\$name"); $bytes[$bytes.Length / 2] = $bytes[$bytes.Length / 2] -bxor 1; [IO.File]::WriteAllBytes("$to\$name", $bytes) }
  $short = Release 'cut-off' { param($to) Copy-Item "$Out\SHA256SUMS" $to; $bytes = [IO.File]::ReadAllBytes("$Out\$name"); [IO.File]::WriteAllBytes("$to\$name", $bytes[0..1000000]) }
  $unknown = Release 'no-sum' { param($to) Copy-Item "$Out\$name" $to; [IO.File]::WriteAllText("$to\SHA256SUMS", ('0' * 64) + "  other.zip`n") }
  $noSums = Release 'no-sums' { param($to) Copy-Item "$Out\$name" $to }
  $broken = Release 'broken' { param($to) Zipped $to { param($exe) [IO.File]::WriteAllText($exe, 'this is no program') } }
  $fails = Release 'fails' { param($to) Zipped $to { param($exe) Add-Type -OutputType ConsoleApplication -OutputAssembly $exe -TypeDefinition 'class P { static int Main() { System.Console.WriteLine("0.0.0"); return 3; } }' } }
  $bad = [ordered]@{ $damaged = 'is damaged'; $short = 'is damaged'; $unknown = 'is damaged'; $noSums = "couldn't download"; $broken = "doesn't run on this computer"; $fails = "doesn't run on this computer"; (Join-Path $home1 'nowhere') = "couldn't download" }

  foreach ($one in $bad.Keys) {
    $empty = Join-Path $home1 "bin of $(Split-Path -Leaf $one)"
    $got = Install $one $empty
    Check "$(Split-Path -Leaf $one): says why, and nothing is installed" ($got.code -ne 0 -and ($got.said -replace '\s+', ' ').Contains($bad[$one]) -and -not (Inside $empty)) "$($got.code) $($got.said) [$(Inside $empty)]"
  }

  $bin = [IO.Path]::Combine($home1, '.local', 'bin')
  $program = Join-Path $bin 'leptos.exe'
  $got = Install $Out $null
  Check 'installs in .local\bin' ($got.code -eq 0 -and $got.said.Contains('Installed ') -and (Inside $bin) -eq 'leptos.exe') "$($got.code) $($got.said) [$(Inside $bin)]"
  $ways = [ordered]@{ CMD = "$env:SystemRoot\System32\cmd.exe", '/d /c leptos --version'; PowerShell = 'powershell.exe', '-NoProfile -Command "leptos --version; exit $LASTEXITCODE"' }
  foreach ($case in @(
    @('with %VARIABLES%', '%USERPROFILE%\x;%NOT_SET%\y;', 'ExpandString', "%USERPROFILE%\x;%NOT_SET%\y;$bin"),
    @('of plain text', 'C:\one;C:\two', 'String', "C:\one;C:\two;$bin"),
    @('that is empty', '', 'ExpandString', $bin),
    @('that is not there', $null, 'ExpandString', $bin),
    @('with the folder in it', '%USERPROFILE%\.local\bin\;C:\two', 'ExpandString', '%USERPROFILE%\.local\bin\;C:\two')
  )) {
    $what, $value, $kind, $right = $case
    SetPath $value $kind
    foreach ($time in '', ', a second time') {
      $got = Install $Out $null
      $now = PathNow
      Check "a Path $what${time}: the folder is in it once, and the rest stays as it was" ($got.code -eq 0 -and $now.value -ceq $right -and $now.kind -eq $kind) "$($got.code) $($now.kind) $($now.value) $($got.said)"
    }
    foreach ($where in $ways.Keys) {
      $start = New-Object Diagnostics.ProcessStartInfo $ways[$where][0], $ways[$where][1] -Property @{ UseShellExecute = $false; RedirectStandardOutput = $true; RedirectStandardError = $true }
      $start.EnvironmentVariables['Path'] = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      $window = [Diagnostics.Process]::Start($start)
      $said = $window.StandardOutput.ReadToEnd() + $window.StandardError.ReadToEnd()
      $window.WaitForExit()
      Check "a Path ${what}: leptos starts in a new window of $where" ($window.ExitCode -eq 0 -and $said -match '^leptos v\d') "$($window.ExitCode) $said"
    }
  }
  [IO.File]::WriteAllText("$bin\leptos.cmd", "@echo off`r`nset `"LEPTOS_LAUNCHER=%~f0`"`r`necho the one from before`r`n")
  [IO.File]::WriteAllText("$bin\leptos", "#!/bin/sh`nexport LEPTOS_LAUNCHER LEPTOS_FROM`n")
  $got = Install $Out $null
  Check 'the launcher from before makes place for it' ($got.code -eq 0 -and (Inside $bin) -eq 'leptos.exe') "$($got.code) $($got.said) [$(Inside $bin)]"
  [IO.File]::WriteAllText("$bin\leptos.cmd", "@echo something else`r`n")
  $got = Install $Out $null
  Check 'another leptos.cmd is not ours to remove' ($got.code -eq 0 -and (Inside $bin) -eq 'leptos.cmd,leptos.exe') "$($got.code) $($got.said) [$(Inside $bin)]"
  Remove-Item "$bin\leptos.cmd"
  $version = & $program --version
  Check 'it starts' ($LASTEXITCODE -eq 0 -and $version) "$LASTEXITCODE $version"
  $hash = (Get-FileHash -LiteralPath $program).Hash
  foreach ($one in $damaged, $broken) {
    $got = Install $one $null
    Check "$(Split-Path -Leaf $one), as an update: the one that was there stays" ($got.code -ne 0 -and (Get-FileHash -LiteralPath $program).Hash -eq $hash -and (Inside $bin) -eq 'leptos.exe') "$($got.code) $($got.said) [$(Inside $bin)]"
  }
  $scanner = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-EncodedCommand', ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes(@"
for (`$until = (Get-Date).AddSeconds(60); (Get-Date) -lt `$until; Start-Sleep -Milliseconds 5) {
  foreach (`$folder in [IO.Directory]::GetDirectories('$bin', '.leptos-code.*')) {
    try { `$open = [IO.File]::Open("`$folder\leptos.exe", 'Open', 'Read', 'Read') } catch { continue }
    Start-Sleep 7
    `$stuck = try { [IO.File]::Move("`$folder\leptos.exe", "`$folder\moved.exe"); 'no' } catch { 'yes' }
    `$open.Dispose()
    [IO.File]::WriteAllText('$home1\scanned', `$stuck)
    exit
  }
}
"@)))
  Start-Sleep 2
  $got = Install $Out $null
  $scanner.WaitForExit()
  $held = if (Test-Path "$home1\scanned") { [IO.File]::ReadAllText("$home1\scanned") }
  Check 'a virus scanner that has the new program open: it waits for that' ($held -eq 'yes' -and $got.code -eq 0 -and (Inside $bin) -eq 'leptos.exe') "held: $held, $($got.code) $($got.said) [$(Inside $bin)]"
  $running = New-Object Diagnostics.Process
  $running.StartInfo = New-Object Diagnostics.ProcessStartInfo $program, 'acp' -Property @{ UseShellExecute = $false; RedirectStandardInput = $true; RedirectStandardOutput = $true; RedirectStandardError = $true }
  $running.Start() | Out-Null
  Start-Sleep 2
  $got = Install $Out $null
  Check 'an update while it runs' ($got.code -eq 0 -and -not $running.HasExited -and (& $program --version) -eq $version) "$($got.code) running: $(-not $running.HasExited) $($got.said)"
  $running.Kill(); $running.WaitForExit(); Start-Sleep 1
  $got = Install $Out $null
  Check 'the next one removes what was left of it' ($got.code -eq 0 -and (Inside $bin) -eq 'leptos.exe') "[$(Inside $bin)] $($got.said)"
  $ErrorActionPreference = 'Continue'
  $said = & $program run hello 2>&1 | Out-String
  Check 'without a sign-in it says how' ($said.Contains('leptos login')) $said
} catch { $script:failed++; Say "FAIL $_ $($_.ScriptStackTrace)" }
Say $(if ($script:failed) { "$script:failed failed" } else { 'all passed' })
exit $script:failed
