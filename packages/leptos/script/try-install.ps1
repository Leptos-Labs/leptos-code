# Tries install.ps1 as a user without administrator rights, whose folder has a space and a letter like e with dots in it.
#   try-install.ps1 -Out <folder with the zip and SHA256SUMS>      makes that user, and runs itself as that user
param([string]$Out, [string]$As, [string]$Log)
$ErrorActionPreference = 'Stop'
$installer = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', '..', '..', 'install.ps1'))
$name = 'leptos-code-windows-x64.zip'

if (-not $As) {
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
  $run = Start-Process powershell.exe -Credential $credential -LoadUserProfile -WorkingDirectory $shared -PassThru -Wait -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$shared\packages\leptos\script\try-install.ps1", '-As', 'user', '-Out', "$shared\out", '-Log', $log
  if (Test-Path $log) { Get-Content $log -Encoding UTF8 }
  if ($run.ExitCode -ne 0 -or -not (Test-Path $log) -or -not (Select-String -Quiet -LiteralPath $log -Pattern '^all passed')) { throw "failed: $($run.ExitCode)" }
  exit 0
}

$script:failed = 0
function Say($text) { [IO.File]::AppendAllText($Log, "$text`r`n") }
function Check($what, $isRight, $info) { if (-not $isRight) { $script:failed++ }; Say "$(if ($isRight) { 'PASS' } else { 'FAIL' }) $what$(if (-not $isRight) { ": $info" })" }
$home1 = [Environment]::GetFolderPath('UserProfile')
# The way a user does it: the text of the script, run by Windows PowerShell 5.1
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
  & $text "$folder\in\leptos-code.exe"
  Compress-Archive "$folder\in\leptos-code.exe" "$folder\$name"
  Sums $folder
}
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
  $program = Join-Path $bin 'leptos-code.exe'
  $got = Install $Out $null
  Check 'installs in .local\bin' ($got.code -eq 0 -and $got.said.Contains('Installed ') -and (Inside $bin) -eq 'leptos-code.exe') "$($got.code) $($got.said) [$(Inside $bin)]"
  Check 'says how to add it to the Path, and leaves the Path alone' ($got.said.Contains('is not in your Path yet') -and "$([Environment]::GetEnvironmentVariable('Path', 'User'))" -notmatch 'local.bin') $got.said
  $version = & $program --version
  Check 'it starts' ($LASTEXITCODE -eq 0 -and $version) "$LASTEXITCODE $version"
  $hash = (Get-FileHash -LiteralPath $program).Hash
  foreach ($one in $damaged, $broken) {
    $got = Install $one $null
    Check "$(Split-Path -Leaf $one), as an update: the one that was there stays" ($got.code -ne 0 -and (Get-FileHash -LiteralPath $program).Hash -eq $hash -and (Inside $bin) -eq 'leptos-code.exe') "$($got.code) $($got.said) [$(Inside $bin)]"
  }
  # What a virus scanner does: the new program is open for some seconds, and can't be moved meanwhile.
  $scanner = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-EncodedCommand', ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes(@"
for (`$until = (Get-Date).AddSeconds(60); (Get-Date) -lt `$until; Start-Sleep -Milliseconds 5) {
  foreach (`$folder in [IO.Directory]::GetDirectories('$bin', '.leptos-code.*')) {
    try { `$open = [IO.File]::Open("`$folder\leptos-code.exe", 'Open', 'Read', 'Read') } catch { continue }
    Start-Sleep 7
    `$stuck = try { [IO.File]::Move("`$folder\leptos-code.exe", "`$folder\moved.exe"); 'no' } catch { 'yes' }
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
  Check 'a virus scanner that has the new program open: it waits for that' ($held -eq 'yes' -and $got.code -eq 0 -and (Inside $bin) -eq 'leptos-code.exe') "held: $held, $($got.code) $($got.said) [$(Inside $bin)]"
  $running = New-Object Diagnostics.Process
  $running.StartInfo = New-Object Diagnostics.ProcessStartInfo $program, 'acp' -Property @{ UseShellExecute = $false; RedirectStandardInput = $true; RedirectStandardOutput = $true; RedirectStandardError = $true }
  $running.Start() | Out-Null
  Start-Sleep 2
  $got = Install $Out $null
  Check 'an update while it runs' ($got.code -eq 0 -and -not $running.HasExited -and (& $program --version) -eq $version) "$($got.code) running: $(-not $running.HasExited) $($got.said)"
  $running.Kill(); $running.WaitForExit(); Start-Sleep 1
  $got = Install $Out $null
  Check 'the next one removes what was left of it' ($got.code -eq 0 -and (Inside $bin) -eq 'leptos-code.exe') "[$(Inside $bin)] $($got.said)"
  $ErrorActionPreference = 'Continue'
  $said = & $program run hello 2>&1 | Out-String
  Check 'without a sign-in it says how' ($said.Contains('leptos-code login')) $said
} catch { $script:failed++; Say "FAIL $_ $($_.ScriptStackTrace)" }
Say $(if ($script:failed) { "$script:failed failed" } else { 'all passed' })
exit $script:failed
