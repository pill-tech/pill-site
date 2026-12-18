# Installs pill on Windows: https://pill.dev/install.ps1, generated from pill/scripts/install.ps1 in git.
#
#   powershell -ExecutionPolicy Bypass -c "irm https://pill.dev/install.ps1 | iex"
#
# The same checks as install.sh, in the same order: before any downloaded byte
# runs, the release manifest's signature is checked against the release keys
# below (ssh-keygen -Y verify, from the Windows OpenSSH client), then its
# channel, expiry, sequence and version, then the tarball's size and SHA-256.
#
#   PILL_VERSION=1.2.3       a release, not the newest
#   PILL_SHA256=<hex>        the tarball's SHA-256, checked as well
#   PILL_INSTALL_DIR=<dir>   default %LOCALAPPDATA%\pill\bin
#   PILL_HOME=<dir>          default %LOCALAPPDATA%\pill
#   PILL_BASE_URL=<url>      a mirror, https:// or file:// (default https://releases.pill.dev)
#   -AllowDowngrade          or PILL_ALLOW_DOWNGRADE=1: install an older release
param([switch]$AllowDowngrade)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$asFile = [bool]$PSCommandPath
function Fail([string]$msg) {
  [Console]::Error.WriteLine("pill install: $msg")
  if ($asFile) { exit 1 } else { throw "pill install: $msg" }
}

$onWindows = [Environment]::OSVersion.Platform -eq 'Win32NT'
$exe = if ($onWindows) { '.exe' } else { '' }
$allow = $AllowDowngrade.IsPresent -or ($env:PILL_ALLOW_DOWNGRADE -eq '1')
$base = if ($env:PILL_BASE_URL) { $env:PILL_BASE_URL.TrimEnd('/') } else { 'https://releases.pill.dev' }
if ($onWindows) {
  $installDir = if ($env:PILL_INSTALL_DIR) { $env:PILL_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'pill\bin' }
  $pillHome = if ($env:PILL_HOME) { $env:PILL_HOME } else { Join-Path $env:LOCALAPPDATA 'pill' }
} else {
  $installDir = if ($env:PILL_INSTALL_DIR) { $env:PILL_INSTALL_DIR } else { Join-Path $HOME '.local/bin' }
  $data = if ($env:XDG_DATA_HOME) { $env:XDG_DATA_HOME } else { Join-Path $HOME '.local/share' }
  $pillHome = if ($env:PILL_HOME) { $env:PILL_HOME } else { Join-Path $data 'pill' }
}
$github = 'https://github.com/pill-tech/pill/releases/download'
if (-not ($base -like 'https://*' -or $base -like 'file://*')) { Fail 'PILL_BASE_URL must be https:// or file://' }
$curl = if ($onWindows) { 'curl.exe' } else { 'curl' }
$versionPattern = '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'

function Fetch([string]$url, [string]$out) {
  if ($url -like 'https://*') { & $curl --proto '=https' --tlsv1.2 -fsSL --retry 2 -o $out $url 2>$null }
  elseif ($url -like 'file://*' -and $base -like 'file://*') { & $curl --proto '=file' -fsSL -o $out $url 2>$null }
  else { return $false }
  return ($LASTEXITCODE -eq 0)
}

function Sha256([string]$path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant() }

# Runs a program with a file's exact bytes on its standard input; what it
# printed (stdout, then stderr) is left in $script:lastOutput.
function Invoke-WithInput([string]$program, [string[]]$arguments, [string]$inputFile) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $program
  $psi.Arguments = ($arguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  $errTask = $p.StandardError.ReadToEndAsync()
  $outTask = $p.StandardOutput.ReadToEndAsync()
  $bytes = [IO.File]::ReadAllBytes($inputFile)
  $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
  $p.StandardInput.Close()
  $p.WaitForExit()
  $script:lastOutput = $outTask.Result + $errTask.Result
  return $p.ExitCode
}

# Did the YubiKey that made the release signature have its PIN given? As
# install.sh's pin_given: ssh-keygen -Y verify takes a YubiKey signature
# whatever its FIDO flags say, so they are read from what ssh-keygen -vv says
# of the signature it has just verified, and must say it was touched (0x01)
# and its PIN given (0x04). A plain Ed25519 key's has no flags. OpenSSH
# prints them from 8.2 on (checked below); output without them fails closed.
function Test-PinGiven([string]$said) {
  $lines = $said -split "`r?`n"
  if ($lines -match '^Good "pill-release" signature for pill-release with ED25519 key SHA256:') { return $true }
  if (-not ($lines -match '^Good "pill-release" signature for pill-release with ED25519-SK key SHA256:')) { return $false }
  $flags = @($lines | Where-Object { $_ -match '^debug[0-9]: [A-Za-z_]*: signature details: counter = [0-9]*, flags = 0x([0-9a-f]{2})$' } | ForEach-Object { [Convert]::ToInt32(($_ -replace '^.*flags = 0x', ''), 16) })
  return ($flags.Count -eq 1 -and ($flags[0] -band 5) -eq 5)
}

# Is $a older than $b? MAJOR.MINOR.PATCH[-pre], ordered as semver orders them.
function Test-Older([string]$a, [string]$b) {
  $a = ($a -split '\+')[0]; $b = ($b -split '\+')[0]
  $ac, $ap = $a -split '-', 2; $bc, $bp = $b -split '-', 2
  $x = $ac -split '\.'; $y = $bc -split '\.'
  for ($i = 0; $i -lt 3; $i++) {
    if ([bigint]$x[$i] -lt [bigint]$y[$i]) { return $true }
    if ([bigint]$x[$i] -gt [bigint]$y[$i]) { return $false }
  }
  if (-not $ap) { return $false }
  if (-not $bp) { return $true }
  $x = $ap -split '\.'; $y = $bp -split '\.'
  for ($i = 0; $i -lt $x.Count -and $i -lt $y.Count; $i++) {
    if ($x[$i] -ceq $y[$i]) { continue }
    $xn = $x[$i] -match '^[0-9]+$'; $yn = $y[$i] -match '^[0-9]+$'
    if ($xn -and $yn) { return ([bigint]$x[$i] -lt [bigint]$y[$i]) }
    if ($xn) { return $true }
    if ($yn) { return $false }
    return ([string]::CompareOrdinal($x[$i], $y[$i]) -lt 0)
  }
  return ($x.Count -lt $y.Count)
}

if (-not (Get-Command $curl -ErrorAction SilentlyContinue)) { Fail 'curl is needed' }
$keygen = Get-Command ssh-keygen -ErrorAction SilentlyContinue
if (-not $keygen) { Fail 'ssh-keygen (the OpenSSH client, 8.2 or later) is needed to check the release signature' }
$sshV = try { (& ssh -V 2>&1 | Out-String) } catch { '' }
if ($sshV -match 'OpenSSH_(?:for_Windows_)?([0-9]+)\.([0-9]+)') {
  $maj = [int]$Matches[1]; $min = [int]$Matches[2]
  if ($maj -lt 8 -or ($maj -eq 8 -and $min -lt 2)) { Fail "OpenSSH $maj.$min is too old to check the release signature; 8.2 or later is needed" }
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('pill-install-' + [guid]::NewGuid().ToString('n'))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  $signers = Join-Path $tmp 'allowed_signers'
  [IO.File]::WriteAllText($signers, @'
# BEGIN PILL RELEASE KEYS
pill-release namespaces="pill-release" sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIA/+AVc5HgGCHbEVeMJMPMsvSHaN5eXCtIxKR0ENsOgEAAAAEHNzaDpwaWxsLXJlbGVhc2U=
pill-release namespaces="pill-release" sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIOyWJ9Uz2syL8uvpa9tbe+oIfc/k0fwHFmGIQ8Ytd/mdAAAAEHNzaDpwaWxsLXJlbGVhc2U=
# END PILL RELEASE KEYS
'@.Replace("`r`n", "`n"))

  # 1. The manifest and its signature, checked before a field is read.
  $want = ''
  if ($env:PILL_VERSION) {
    $want = $env:PILL_VERSION.TrimStart('v')
    if ($want -notmatch $versionPattern) { Fail "PILL_VERSION $($env:PILL_VERSION) is not a version" }
    $where = "$base/v$want/manifest.json"
  } else {
    $where = "$base/channels/stable.json"
  }
  $m = Join-Path $tmp 'manifest.json'
  if (-not (Fetch $where $m)) { Fail "could not download $where" }
  if (-not (Fetch "$where.sig" "$m.sig")) { Fail "could not download $where.sig" }
  $code = Invoke-WithInput $keygen.Source @('-vv', '-Y', 'verify', '-f', $signers, '-I', 'pill-release', '-n', 'pill-release', '-s', "$m.sig") $m
  if ($code -ne 0) { Fail 'the release signature does not verify: refusing to install' }
  if (-not (Test-PinGiven $script:lastOutput)) { Fail 'the release signature does not say the YubiKey was touched and its PIN given: refusing to install' }

  # 2. Its fields, in the manifest's fixed one-field-a-line layout.
  $lines = [IO.File]::ReadAllText($m) -split "`n"
  function Field([string]$name) {
    foreach ($l in $lines) { if ($l -match ('^  "' + $name + '": (.*),$')) { return $Matches[1].Trim('"') } }
    return ''
  }
  $channel = Field 'channel'; $version = Field 'version'; $seq = Field 'manifest_seq'; $expires = Field 'expires_at'
  if ($channel -ne 'stable') { Fail "the manifest is for the '$channel' channel, not stable" }
  if ($version -notmatch $versionPattern) { Fail "the manifest's version is unreadable" }
  if ($seq -notmatch '^[0-9]+$' -or $expires -notmatch '^[0-9]+$') { Fail 'the manifest is unreadable' }
  if ($want -and $version -ne $want) { Fail "asked for $want, the manifest is for $version" }
  if ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() -ge [int64]$expires) { Fail "the manifest expired at ${expires}: the mirror is stale" }
  $msha = Sha256 $m
  $seqFile = Join-Path $pillHome 'manifest_seq'
  if (Test-Path -LiteralPath $seqFile) {
    $seen = ([IO.File]::ReadAllText($seqFile).Trim() -split ' ')
    if ($seen[0] -match '^[0-9]+$') {
      if ([int64]$seq -lt [int64]$seen[0]) { Fail "the manifest's sequence $seq is older than $($seen[0]), already installed: refusing a replay" }
      if ([int64]$seq -eq [int64]$seen[0] -and ($seen.Count -lt 2 -or $msha -ne $seen[1])) { Fail "a different manifest under sequence $seq, already installed: refusing it" }
    }
  }
  $installed = Join-Path $installDir "pill$exe"
  if (Test-Path -LiteralPath $installed) {
    $current = ''
    try { $current = ((& $installed --version 2>$null | Select-Object -First 1) -replace '^pill ', '').Trim() } catch { $current = '' }
    if ($current -match $versionPattern -and (Test-Older $version $current) -and -not $allow) {
      Fail "$version is older than $current, installed; pass -AllowDowngrade to go back"
    }
  }

  # 3. This system's tarball, checked against the manifest (and PILL_SHA256).
  if ($onWindows) {
    $os = 'windows'
    $arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'AMD64' { 'x86_64' } 'ARM64' { 'aarch64' } default { Fail "no build for $($env:PROCESSOR_ARCHITECTURE)" } }
  } else {
    $os = switch (& uname -s) { 'Linux' { 'linux' } 'Darwin' { 'macos' } default { Fail 'no build for this system; see https://pill.dev/download' } }
    $arch = switch -regex (& uname -m) { '^(x86_64|amd64)$' { 'x86_64' } '^(aarch64|arm64)$' { 'aarch64' } default { Fail 'no build for this processor' } }
  }
  $line = $lines | Where-Object { $_.Contains("""os"":""$os"",""arch"":""$arch"",""kind"":""cli""") } | Select-Object -First 1
  if (-not $line -and $os -eq 'macos') { $line = $lines | Where-Object { $_.Contains('"os":"macos","arch":"universal","kind":"cli"') } | Select-Object -First 1 }
  if (-not $line) { Fail "release $version has no build for $os $arch" }
  $name = if ($line -match '"name":"([^"]*)"') { $Matches[1] } else { '' }
  $wantSha = if ($line -match '"sha256":"([0-9a-f]{64})"') { $Matches[1] } else { '' }
  $wantSize = if ($line -match '"size":([0-9]+)') { [int64]$Matches[1] } else { -1 }
  if ($name -notmatch '^pill-v[0-9A-Za-z.-]+-(linux|macos|windows)-(x86_64|aarch64|universal)\.tar\.gz$' -or -not $wantSha -or $wantSize -lt 0) {
    Fail "the manifest's entry for $os $arch is unreadable"
  }
  $tarball = Join-Path $tmp $name
  if (-not (Fetch "$base/v$version/$name" $tarball)) {
    if (-not ($base -eq 'https://releases.pill.dev' -and (Fetch "$github/v$version/$name" $tarball))) { Fail "could not download $name" }
  }
  if ((Get-Item -LiteralPath $tarball).Length -ne $wantSize) { Fail "$name is not the size the manifest says: refusing to install" }
  $gotSha = Sha256 $tarball
  if ($gotSha -ne $wantSha) { Fail "$name does not match the manifest's SHA-256: refusing to install" }
  if ($env:PILL_SHA256 -and $gotSha -ne $env:PILL_SHA256.ToLowerInvariant()) { Fail "$name does not match PILL_SHA256: refusing to install" }

  # 4. Only now unpacked, checked, and moved into place.
  $top = $name.Substring(0, $name.Length - '.tar.gz'.Length)
  foreach ($entry in (& tar -tzf $tarball)) {
    $e = $entry.TrimEnd('/')
    if (-not ($e -eq $top -or $e.StartsWith("$top/")) -or $e.Contains('..')) { Fail "$name holds a path outside $top/" }
  }
  $x = Join-Path $tmp 'x'
  New-Item -ItemType Directory -Path $x | Out-Null
  & tar -xzf $tarball -C $x
  if ($LASTEXITCODE -ne 0) { Fail "could not unpack $name" }
  $src = Join-Path $x $top
  $staged = Join-Path $src "pill$exe"
  if (-not (Test-Path -LiteralPath $staged)) { Fail "$name has no pill program" }
  $says = try { (& $staged --version 2>$null | Select-Object -First 1) } catch { '' }
  if ($says -ne "pill $version") { Fail "the downloaded pill does not say it is $version" }
  New-Item -ItemType Directory -Force -Path $installDir, $pillHome | Out-Null
  foreach ($bin in 'pill', 'pill-hub', 'pill-node', 'pill-gateway', 'pill-watchdog', 'pill-shim', 'pill-sendblue', 'pill-linq', 'pill-photon', 'pill-whatsapp', 'pill-telegram', 'pill-sandbox-boat', 'pill-sandbox-instabox', 'pill-sandbox-daytona', 'pill-sandbox-e2b', 'pill-sandbox-boxd', 'pill-sandbox-sprites', 'pill-sandbox-modal', 'pill-sandbox-blaxel', 'pill-sandbox-morph') {
    $from = Join-Path $src "$bin$exe"
    if (-not (Test-Path -LiteralPath $from)) { continue }
    $next = Join-Path $installDir ".$bin$exe.new.$PID"
    Copy-Item -LiteralPath $from -Destination $next
    if (-not $onWindows) { & chmod 755 $next }
    Move-Item -LiteralPath $next -Destination (Join-Path $installDir "$bin$exe") -Force
  }
  $share = Join-Path (Split-Path -Parent $installDir) 'share/pill'
  # cua is Cua Driver (bundled from trycua/cua, MIT): Pill's own copy, in
  # share/pill/cua where pill-node looks, never in $installDir, where a
  # person's own cua-driver may be on PATH.
  foreach ($dir in 'app', 'harnesses', 'plugins', 'cua') {
    $from = Join-Path $src $dir
    if (-not (Test-Path -LiteralPath $from -PathType Container)) { continue }
    New-Item -ItemType Directory -Force -Path $share | Out-Null
    $next = Join-Path $share ".$dir.new.$PID"; $old = Join-Path $share ".$dir.old.$PID"; $dest = Join-Path $share $dir
    Copy-Item -LiteralPath $from -Destination $next -Recurse
    if ($dir -eq 'cua' -and -not $onWindows) {
      foreach ($b in 'cua-driver', 'cua-cursor-theme') { $p = Join-Path $next $b; if (Test-Path -LiteralPath $p) { & chmod 755 $p } }
    }
    if (Test-Path -LiteralPath $dest) { Move-Item -LiteralPath $dest -Destination $old }
    Move-Item -LiteralPath $next -Destination $dest
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
  }
  $says = try { (& $installed --version 2>$null | Select-Object -First 1) } catch { '' }
  if ($says -ne "pill $version") { Fail "the installed pill does not say it is $version" }
  $seqNext = Join-Path $pillHome ".manifest_seq.$PID"
  [IO.File]::WriteAllText($seqNext, "$seq $msha`n")
  Move-Item -LiteralPath $seqNext -Destination $seqFile -Force
  Write-Output "pill $version installed in $installDir"
  $sep = [IO.Path]::PathSeparator
  if (-not (($env:PATH -split [regex]::Escape($sep)) -contains $installDir)) { Write-Output "Add $installDir to your PATH to run pill." }
} finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
