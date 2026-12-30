// oxlint-disable-next-line effecttsgo/node-builtin-import -- A plain hash of a text, before any Effect runs.
import * as NodeCrypto from "node:crypto";

/** Exit codes of the script that asks for administrator rights. */
export const EXIT_PROMPT_CLOSED = 77;
const EXIT_PROMPT_FAILED = 78;

const base64Utf16 = (text: string) => Buffer.from(text, "utf16le").toString("base64");
const POWERSHELL_ARGUMENTS = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand";
const encoded = (text: string) => `${POWERSHELL_ARGUMENTS} ${base64Utf16(text)}`;

/** `ShellExecute`, which shows the prompt, is said to take about 2,048 characters. */
const MAX_COMMAND_LENGTH = 2_000;

// Before any command: finding one can load a module, and the user's own folder is searched first.
const SYSTEM_MODULES = '$env:PSModulePath = "$PSHOME\\Modules"';

/** Asks for administrator rights and waits. The command comes in a variable of this process. */
const ASK = `${SYSTEM_MODULES}
$ErrorActionPreference = 'Stop'
try {
  $p = Start-Process -FilePath $env:T3_SETUP_SHELL -ArgumentList $env:T3_SETUP_COMMAND -Verb RunAs -WindowStyle Hidden -Wait -PassThru
  exit $p.ExitCode
} catch {
  $closed = (New-Object ComponentModel.Win32Exception 1223).Message
  if ("$($_.Exception.Message)".Contains($closed)) { exit ${EXIT_PROMPT_CLOSED} }
  exit ${EXIT_PROMPT_FAILED}
}`;

/**
 * All that the administrator prompt starts. The file lies where the user can change it, so it is
 * read once, and only the text this app wrote runs, from memory. It runs in this scope, as the
 * firewall commands do not see an error setting made in another.
 */
const boot = (file: string, sha256: string) =>
  `${SYSTEM_MODULES}
$b = [IO.File]::ReadAllBytes('${file.replaceAll(/['\u2018-\u201B]/g, "$&$&")}')
$h = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)) -replace '-'
if ($h -ne '${sha256}') { exit 1 }
. ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($b)))`;

const PRELUDE = `${SYSTEM_MODULES}
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$in = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('@INPUT@')) | ConvertFrom-Json
`;

// What was changed here and has to come back stands where only an administrator can write.
const UNDO = `$notes = 'HKLM:\\SOFTWARE\\T3Code\\ComputerSetup'
$failed = $false
function Attempt([scriptblock]$step) { try { & $step } catch { $script:failed = $true } }
function Read-Note([string]$name) { (Get-ItemProperty -LiteralPath $notes -ErrorAction SilentlyContinue).$name }
function Write-Note([string]$name, [string[]]$value) {
  if (-not (Test-Path -LiteralPath $notes)) { New-Item -Path $notes -Force | Out-Null }
  New-ItemProperty -LiteralPath $notes -Name $name -Value $value -PropertyType MultiString -Force | Out-Null
}
function Remove-Note([string]$name) { Remove-ItemProperty -LiteralPath $notes -Name $name -ErrorAction SilentlyContinue }
function Disable-Theirs([string]$note, $theirs) {
  $on = @($theirs | Where-Object { $_ -and "$($_.Enabled)" -eq 'True' })
  if ($on.Count -eq 0) { return }
  Write-Note $note (@(Read-Note $note) + @($on | ForEach-Object { $_.Name }) | Where-Object { $_ } | Select-Object -Unique)
  $on | Disable-NetFirewallRule
}
function Enable-Theirs([string]$note) {
  $names = @(Read-Note $note | Where-Object { $_ })
  if ($names.Count -gt 0) { Get-NetFirewallRule | Where-Object { $names -ccontains $_.Name } | Enable-NetFirewallRule }
  Remove-Note $note
}
`;

const FIREWALL_RULE = "T3Code-Network";

// Windows adds blocking rules when its own question is closed, and those win over any other. A rule
// for other kinds of networks is not in the way of ours, so it stays.
const FIREWALL = `${PRELUDE}${UNDO}function Remove-Ours { Get-NetFirewallRule -Name '${FIREWALL_RULE}' -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
if (-not $in.on) {
  Attempt { Remove-Ours }
  Attempt { Enable-Theirs 'BlockingRules' }
  if ($failed) { exit 1 }
  exit 0
}
try {
  Remove-Ours
  New-NetFirewallRule -Name '${FIREWALL_RULE}' -DisplayName 'T3 Code: devices in the home network' -Direction Inbound -Action Allow -Profile Private -RemoteAddress LocalSubnet -Program $in.program | Out-Null
  $blocking = Get-NetFirewallApplicationFilter -Program $in.program -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { "$($_.Direction)" -eq 'Inbound' -and "$($_.Action)" -eq 'Block' -and "$($_.Profile)" -match 'Any|Private' }
  Disable-Theirs 'BlockingRules' $blocking
} catch {
  Attempt { Remove-Ours }
  Attempt { Enable-Theirs 'BlockingRules' }
  exit 1
}
exit 0`;

/** Reads what is there, without administrator rights. Prints one line of JSON. */
const STATE = `${PRELUDE}$firewall = 'unknown'
$made = ''
# Windows calls it an error when no rule fits. Any other error means that it could not be read.
function Find-Rule([hashtable]$by) {
  try { Get-NetFirewallRule @by -ErrorAction Stop } catch { if ("$($_.FullyQualifiedErrorId)" -notlike 'CmdletizationQuery_NotFound*') { throw } }
}
function Read-All([string]$kind) { $all = @{}; & "Get-NetFirewall\${kind}Filter" -PolicyStore $store -ErrorAction Stop | ForEach-Object { $all[$_.InstanceID] = $_ }; $all }
# Without administrator rights, Windows gives ports and addresses only rule by rule.
function Read-For([string]$kind, $rules) { $all = @{}; if ($rules.Count -gt 0) { $rules | & "Get-NetFirewall\${kind}Filter" -ErrorAction Stop | ForEach-Object { $all[$_.InstanceID] = $_ } }; $all }
function Test-Port($rule) {
  $id = $rule.InstanceID
  if ("$($ports[$id].Protocol)" -notin @('Any', 'TCP', '6')) { return $false }
  foreach ($port in @($ports[$id].LocalPort)) {
    $first, $last = "$port" -split '-'
    if ("$port" -eq 'Any' -or ("$port" -match '^[0-9]+(-[0-9]+)?$' -and [int]$first -le $in.port -and [int]$(if ($last) { $last } else { $first }) -ge $in.port)) { return $true }
  }
  $false
}
# Whether a rule is for all of the home network. Tailscale's rule lets everything in, but only on its
# own address; a rule for WSL, on its own network card.
function Test-Network($rule) {
  $address = $addresses[$rule.InstanceID]
  if ("$($rule.Action)" -eq 'Allow' -and "$($address.LocalAddress)" -ne 'Any') { return $false }
  @($address.RemoteAddress | Where-Object { "$_" -in @('Any', 'LocalSubnet', 'LocalSubnet4') }).Count -gt 0
}
try {
  # By its name: a list of all rules takes seconds.
  $own = Find-Rule @{ Name = '${FIREWALL_RULE}'; PolicyStore = 'PersistentStore' } | Where-Object { "$($_.Direction)" -eq 'Inbound' -and "$($_.Enabled)" -eq 'True' }
  if ($own) { $made = "$(($own | Get-NetFirewallApplicationFilter -ErrorAction Stop).Program)" }
  if ($own -and $made -ne $in.program) { $firewall = 'moved' } else {
  # This store has the policy of an organization in it. Where none is set, the computer's own rules are all.
  $store = 'ActiveStore'
  $wanted = @{ PolicyStore = $store; Direction = 'Inbound'; Enabled = 'True' }
  # Next to our own rule, only one that blocks can change the answer.
  if ($own) { $wanted.Action = 'Block' }
  try { $rules = @(Find-Rule $wanted) } catch {
    if ((Test-Path -LiteralPath 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\WindowsFirewall') -or (Test-Path -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\Mdm')) { throw }
    $store = 'PersistentStore'
    $wanted.PolicyStore = $store
    $rules = @(Find-Rule $wanted)
  }
  $zone = Get-NetFirewallProfile -Name Private -PolicyStore $store -ErrorAction Stop
  # Each step asks Windows only about the rules that the step before left over, as every question is slow.
  $near = @($rules | Where-Object {
    "$($_.Profile)" -match 'Any|Private' -and $_.Name -ne '${FIREWALL_RULE}' -and -not $_.PackageFamilyName -and -not ("$($_.Action)" -eq 'Allow' -and $_.Owner)
  })
  if ($near.Count -gt 0) {
    $programs = Read-All 'Application'; $services = Read-All 'Service'
    # A Store app's rule says "Any" program and names its app only beside it.
    $near = @($near | Where-Object {
      $program = $programs[$_.InstanceID]
      -not $program.Package -and [Environment]::ExpandEnvironmentVariables("$($program.Program)") -in @('Any', $in.program) -and "$($services[$_.InstanceID].Service)" -in @('', 'Any')
    })
  }
  $ports = Read-For 'Port' $near
  $near = @($near | Where-Object { Test-Port $_ })
  $addresses = Read-For 'Address' $near
  $near = @($near | Where-Object { Test-Network $_ })
  $cards = Read-For 'Interface' @($near | Where-Object { "$($_.Action)" -eq 'Allow' })
  $about = @($near | Where-Object { "$($_.Action)" -ne 'Allow' -or "$($cards[$_.InstanceID].InterfaceAlias)" -eq 'Any' })
  $isShut = "$($zone.AllowInboundRules)" -eq 'False' -or @($about | Where-Object { "$($_.Action)" -eq 'Block' }).Count -gt 0
  $isOff = "$($zone.Enabled)" -eq 'False'
  if ($own) {
    $networks = @(Get-NetConnectionProfile -ErrorAction Stop | Where-Object { $_.InterfaceAlias -ne 'Tailscale' })
    $firewall = if ($isOff) { 'on' }
      elseif ($isShut -or "$($zone.AllowLocalFirewallRules)" -eq 'False') { 'overruled' }
      elseif ($networks.Count -gt 0 -and -not ($networks | Where-Object { "$($_.NetworkCategory)" -eq 'Private' })) { 'public' }
      else { 'on' }
  } elseif ($isOff -or (-not $isShut -and ($about | Where-Object { "$($_.Action)" -eq 'Allow' }))) { $firewall = 'before' } else { $firewall = 'off' }
  }
} catch { $firewall = 'unknown' }
$system = ''
try { $system = "$((Get-CimInstance Win32_OperatingSystem).Caption)" } catch { }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
@{ systemName = $system; firewall = $firewall; madeFor = $made } | ConvertTo-Json -Compress`;

/** The text with its values, which stand in it only as base64 of JSON: letters, digits, `+/=`. */
const withInput = (text: string, input: unknown) =>
  text.replace("@INPUT@", () => Buffer.from(JSON.stringify(input), "utf8").toString("base64"));

/** T3 Code's own rule in the firewall, for the program that serves the network. */
export interface FirewallStep {
  readonly on: boolean;
  readonly program: string;
}

/** What runs with administrator rights, with its values in it. */
export const windowsElevatedText = (step: FirewallStep) => withInput(FIREWALL, step);

/** The command for the prompt, which runs only this text from the file; null when it is too long. */
export function windowsElevatedCommand(shell: string, file: string, text: string): string | null {
  const sha256 = NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
  const command = encoded(boot(file, sha256));
  return `"${shell}" ${command}`.length < MAX_COMMAND_LENGTH ? command : null;
}

export const WINDOWS_ASK_ARGUMENTS = encoded(ASK).split(" ");
export const windowsStateArguments = (input: { readonly program: string; readonly port: number }) =>
  encoded(withInput(STATE, input)).split(" ");
