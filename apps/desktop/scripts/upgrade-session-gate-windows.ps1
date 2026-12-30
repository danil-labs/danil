# Automated Gate 2 (Windows, CI-only): verify upgrading Danil Desk from baseline
# releases (0.3.8 -> candidate AND 0.3.7 -> candidate with legacy #1661 keyring
# migration) preserves/migrates the Windows Credential Manager session in the
# exact service and record format used by `desk_auth`, without real credentials
# or network calls.
#
# WARNING: Destructive (installs baseline/candidate over %LOCALAPPDATA%\Danil
# and writes/deletes synthetic entries in Windows Credential Manager). Refuses
# to run outside GitHub Actions ($env:GITHUB_ACTIONS -eq 'true') or if real
# Desk credentials already exist in the Credential Manager.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BaselineInstaller,
    [string]$LegacyBaselineInstaller = "",
    [string]$CandidateInstaller = "",
    [string]$CandidateBinary = "",
    [string]$UpdateRsPath = "apps/desktop/src-tauri/src/extracted/update.rs"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ($env:GITHUB_ACTIONS -ne "true") {
    throw "Refusing to run destructive Windows Credential Manager gate outside GitHub Actions (GITHUB_ACTIONS != 'true')."
}

if ([string]::IsNullOrWhiteSpace($CandidateInstaller) -and [string]::IsNullOrWhiteSpace($CandidateBinary)) {
    throw "Provide either -CandidateInstaller or -CandidateBinary."
}

$Service = "ai.danil.desktop.desk-session"
$updateRs = Get-Content -Raw -Path $UpdateRsPath
$legacyMatch = [regex]::Match($updateRs, 'LEGACY_IDENTITY:\s*&str\s*=\s*"([^"]+)"')
if (-not $legacyMatch.Success) {
    throw "Could not resolve LEGACY_IDENTITY from $UpdateRsPath"
}
$LegacyService = "$($legacyMatch.Groups[1].Value).desk-session"

$FamilyId = "fam_upgrade_gate_win"
$SyntheticRefresh = "synthetic-upgrade-gate-win-refresh-0001"
$SyntheticSid = "sid-upgrade-gate-win-0001"
$SingleRefresh = "synthetic-upgrade-gate-win-single-0002"
$SingleSid = "sid-upgrade-gate-win-0002"
$LegacyFamilyId = "fam_legacy_037_win"
$LegacyRefresh = "synthetic-upgrade-gate-win-legacy-0003"
$LegacySid = "sid-upgrade-gate-win-legacy-0003"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class DanilCredVault {
    private const uint CRED_TYPE_GENERIC = 1;
    private const uint CRED_PERSIST_ENTERPRISE = 3;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWrite([In] ref CREDENTIAL userCredential, [In] uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredDelete(string target, uint type, uint flags);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern void CredFree([In] IntPtr buffer);

    public static void WriteKeyringEntry(string service, string user, string secret) {
        // Matches Rust `keyring` 3.6 `windows-native` default target format: "{user}.{service}"
        // and UTF-16LE credential blob encoding.
        string target = user + "." + service;
        byte[] blob = Encoding.Unicode.GetBytes(secret);
        IntPtr blobPtr = Marshal.AllocCoTaskMem(blob.Length);
        try {
            Marshal.Copy(blob, 0, blobPtr, blob.Length);
            CREDENTIAL cred = new CREDENTIAL {
                Type = CRED_TYPE_GENERIC,
                TargetName = target,
                CredentialBlobSize = (uint)blob.Length,
                CredentialBlob = blobPtr,
                Persist = CRED_PERSIST_ENTERPRISE,
                UserName = user
            };
            if (!CredWrite(ref cred, 0)) {
                throw new InvalidOperationException("CredWriteW failed for " + target + " (win32=" + Marshal.GetLastWin32Error() + ")");
            }
        } finally {
            Marshal.FreeCoTaskMem(blobPtr);
        }
    }

    public static string ReadKeyringEntry(string service, string user) {
        string target = user + "." + service;
        IntPtr credPtr;
        if (!CredRead(target, CRED_TYPE_GENERIC, 0, out credPtr)) {
            return null;
        }
        try {
            CREDENTIAL cred = Marshal.PtrToStructure<CREDENTIAL>(credPtr);
            byte[] blob = new byte[cred.CredentialBlobSize];
            if (cred.CredentialBlobSize > 0) {
                Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
            }
            return Encoding.Unicode.GetString(blob);
        } finally {
            CredFree(credPtr);
        }
    }

    public static void DeleteKeyringEntry(string service, string user) {
        string target = user + "." + service;
        CredDelete(target, CRED_TYPE_GENERIC, 0);
    }
}
"@

function Clear-TestCredentials {
    param([string[]]$ExtraFamilies = @())
    $accounts = @("sessions-index", "danil", "session:$FamilyId", "session:$LegacyFamilyId")
    foreach ($fam in $ExtraFamilies) {
        if (-not [string]::IsNullOrWhiteSpace($fam)) {
            $accounts += "session:$fam"
        }
    }
    foreach ($svc in @($Service, $LegacyService)) {
        foreach ($acc in $accounts) {
            [DanilCredVault]::DeleteKeyringEntry($svc, $acc)
        }
    }
}

function Invoke-SilentInstaller {
    param([string]$InstallerPath, [string]$Label, [string[]]$InstallerArgs = @("/S"))
    $full = (Resolve-Path $InstallerPath).Path
    Write-Host "Installing $Label silently ($($InstallerArgs -join ' ')): $full"
    $proc = Start-Process -FilePath $full -ArgumentList $InstallerArgs -PassThru
    if (-not $proc.WaitForExit(180000)) {
        try { $proc.Kill($true) } catch {}
        throw "$Label installer timed out after 180s"
    }
    if ($proc.ExitCode -ne 0) {
        throw "$Label installer exited with code $($proc.ExitCode)"
    }
}

function Invoke-SessionProbe {
    param([string]$ExePath, [string]$OutFile)
    if (Test-Path $OutFile) { Remove-Item -Force $OutFile }
    $proc = Start-Process -FilePath $ExePath -ArgumentList @("--check-desk-session", $OutFile) -Wait -PassThru -NoNewWindow
    $raw = if (Test-Path $OutFile) { Get-Content -Raw -Path $OutFile } else { "" }
    Write-Host "Probe ($ExePath) exit=$($proc.ExitCode) output=$($raw.Trim())"
    if ($proc.ExitCode -ne 0) {
        throw "Candidate binary failed --check-desk-session (exit=$($proc.ExitCode)): $raw"
    }
    return @{ Raw = $raw; Json = ($raw | ConvertFrom-Json) }
}

$installedExe = Join-Path $env:LOCALAPPDATA "Danil\danil-desktop.exe"
$createdFamilies = @()
$out1 = Join-Path $env:TEMP "danil-upgrade-probe-1.json"
$out2 = Join-Path $env:TEMP "danil-upgrade-probe-2.json"
$out3 = Join-Path $env:TEMP "danil-upgrade-probe-3.json"

$seededAny = $false
try {
    # Fail closed if any pre-existing Desk session exists in Credential Manager.
    foreach ($svc in @($Service, $LegacyService)) {
        foreach ($acc in @("sessions-index", "danil")) {
            if ($null -ne [DanilCredVault]::ReadKeyringEntry($svc, $acc)) {
                throw "Pre-existing credential found for $acc in $svc; refusing to overwrite or delete."
            }
        }
    }
    $seededAny = $true

    # ── Case A: 0.3.8 -> candidate (current service preserved) ───────────────
    Invoke-SilentInstaller -InstallerPath $BaselineInstaller -Label "baseline-0.3.8"
    if (-not (Test-Path $installedExe)) {
        throw "Baseline 0.3.8 installer did not place binary at $installedExe"
    }
    $baselineHash = (Get-FileHash -Algorithm SHA256 $installedExe).Hash
    Write-Host "Baseline 0.3.8 installed at $installedExe (sha256=$baselineHash)"

    $indexJson = (@{
        version = 1
        items = @(
            @{
                family = $FamilyId
                email = "prueba@acme.example"
                contexts = @()
            }
        )
        default_family = $FamilyId
    } | ConvertTo-Json -Compress -Depth 5)
    $storedJson = (@{
        version = 1
        refresh_token = $SyntheticRefresh
        sid = $SyntheticSid
    } | ConvertTo-Json -Compress)

    [DanilCredVault]::WriteKeyringEntry($Service, "sessions-index", $indexJson)
    [DanilCredVault]::WriteKeyringEntry($Service, "session:$FamilyId", $storedJson)
    if ([DanilCredVault]::ReadKeyringEntry($Service, "session:$FamilyId") -ne $storedJson) {
        throw "Seeded Windows Credential Manager entry did not read back identically before upgrade"
    }

    if (-not [string]::IsNullOrWhiteSpace($CandidateInstaller)) {
        Invoke-SilentInstaller -InstallerPath $CandidateInstaller -Label "candidate" -InstallerArgs @("/S", "/UPDATE")
        if (-not (Test-Path $installedExe)) {
            throw "Candidate installer left $installedExe missing"
        }
        $candidateHash = (Get-FileHash -Algorithm SHA256 $installedExe).Hash
        Write-Host "Candidate installed at $installedExe (sha256=$candidateHash)"
        $probeExe = $installedExe
    } else {
        $probeExe = (Resolve-Path $CandidateBinary).Path
        Write-Host "Using compiled candidate binary: $probeExe"
    }

    $res1 = Invoke-SessionProbe -ExePath $probeExe -OutFile $out1
    if ($res1.Raw.Contains($SyntheticRefresh) -or $res1.Raw.Contains($SyntheticSid)) {
        throw "SECURITY VIOLATION: --check-desk-session leaked token/sid in output!"
    }
    if ($res1.Json.identifier -ne "ai.danil.desktop" -or $res1.Json.service -ne $Service) {
        throw "Unexpected identifier/service: $($res1.Raw)"
    }
    if ($res1.Json.default_family -ne $FamilyId) {
        throw "Expected default_family=$FamilyId, got $($res1.Json.default_family)"
    }
    $famMatch = $res1.Json.families | Where-Object { $_.family -eq $FamilyId -and $_.has_stored_session -eq $true }
    if (-not $famMatch) {
        throw "Candidate binary did not read seeded family $FamilyId from Windows Credential Manager"
    }
    Write-Host "PASS Case A (0.3.8 -> candidate): Windows upgrade preserved multi-family session."

    # ── Case B: single-slot `danil` credential migration ─────────────────────
    Clear-TestCredentials
    $singleStored = (@{
        version = 1
        refresh_token = $SingleRefresh
        sid = $SingleSid
    } | ConvertTo-Json -Compress)
    [DanilCredVault]::WriteKeyringEntry($Service, "danil", $singleStored)

    $res2 = Invoke-SessionProbe -ExePath $probeExe -OutFile $out2
    if ($res2.Raw.Contains($SingleRefresh) -or $res2.Raw.Contains($SingleSid)) {
        throw "SECURITY VIOLATION: --check-desk-session leaked single-slot token/sid!"
    }
    if ($res2.Json.has_stored_session -ne $true -or $res2.Json.families.Count -lt 1) {
        throw "Candidate binary failed to migrate single-slot danil session"
    }
    foreach ($f in $res2.Json.families) {
        $createdFamilies += $f.family
    }
    Write-Host "PASS Case B (single-slot): Candidate migrated and read single-slot danil session."

    # ── Case C: 0.3.7 -> candidate (legacy keychain service migration #1661) ─
    Clear-TestCredentials -ExtraFamilies $createdFamilies
    if (-not [string]::IsNullOrWhiteSpace($LegacyBaselineInstaller)) {
        Invoke-SilentInstaller -InstallerPath $LegacyBaselineInstaller -Label "baseline-0.3.7"
        if (-not (Test-Path $installedExe)) {
            throw "Baseline 0.3.7 installer did not place binary at $installedExe"
        }
    }

    $legacyIndex = (@{
        version = 1
        items = @(
            @{
                family = $LegacyFamilyId
                email = "legado@acme.example"
                contexts = @()
            }
        )
        default_family = $LegacyFamilyId
    } | ConvertTo-Json -Compress -Depth 5)
    $legacyStored = (@{
        version = 1
        refresh_token = $LegacyRefresh
        sid = $LegacySid
    } | ConvertTo-Json -Compress)

    [DanilCredVault]::WriteKeyringEntry($LegacyService, "sessions-index", $legacyIndex)
    [DanilCredVault]::WriteKeyringEntry($LegacyService, "session:$LegacyFamilyId", $legacyStored)

    if (-not [string]::IsNullOrWhiteSpace($CandidateInstaller)) {
        Invoke-SilentInstaller -InstallerPath $CandidateInstaller -Label "candidate-over-0.3.7" -InstallerArgs @("/S", "/UPDATE")
        $probeExe = $installedExe
    }

    $res3 = Invoke-SessionProbe -ExePath $probeExe -OutFile $out3
    if ($res3.Raw.Contains($LegacyRefresh) -or $res3.Raw.Contains($LegacySid)) {
        throw "SECURITY VIOLATION: --check-desk-session leaked legacy token/sid!"
    }
    if ($res3.Json.default_family -ne $LegacyFamilyId) {
        throw "Expected migrated default_family=$LegacyFamilyId, got $($res3.Json.default_family)"
    }
    $legMatch = $res3.Json.families | Where-Object { $_.family -eq $LegacyFamilyId -and $_.has_stored_session -eq $true }
    if (-not $legMatch) {
        throw "Candidate binary did not migrate/read legacy 0.3.7 family $LegacyFamilyId"
    }
    if ([DanilCredVault]::ReadKeyringEntry($Service, "session:$LegacyFamilyId") -ne $legacyStored) {
        throw "Migrated credential missing from target service $Service"
    }
    if ($null -ne [DanilCredVault]::ReadKeyringEntry($LegacyService, "session:$LegacyFamilyId")) {
        throw "Legacy credential was not deleted after migration from $LegacyService"
    }
    Write-Host "PASS Case C (0.3.7 -> candidate): Legacy keychain migrated byte-for-byte and cleaned up."
}
finally {
    if ($seededAny) {
        Clear-TestCredentials -ExtraFamilies $createdFamilies
    }
    foreach ($f in @($out1, $out2, $out3)) {
        if (Test-Path $f) { Remove-Item -Force $f }
    }
}
