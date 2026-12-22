# Automated Gate 2 (Windows): verify upgrading Danil Desk from a baseline
# release (e.g. 0.3.8) to the candidate preserves the OS Credential Manager
# session in the exact service and record format used by `desk_auth`, without
# real credentials or network calls.
#
# Usage:
#   # Full real-installer upgrade (used by promote-update.yml):
#   pwsh -File apps/desktop/scripts/upgrade-session-gate-windows.ps1 `
#     -BaselineInstaller .\Danil_0.3.8_x64-setup.exe `
#     -CandidateInstaller .\Danil_0.3.9_x64-setup.exe
#
#   # PR smoke with freshly compiled candidate binary over real 0.3.8 install:
#   pwsh -File apps/desktop/scripts/upgrade-session-gate-windows.ps1 `
#     -BaselineInstaller .\Danil_0.3.8_x64-setup.exe `
#     -CandidateBinary .\apps\desktop\src-tauri\target\debug\danil-desktop.exe

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BaselineInstaller,
    [string]$CandidateInstaller = "",
    [string]$CandidateBinary = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ([string]::IsNullOrWhiteSpace($CandidateInstaller) -and [string]::IsNullOrWhiteSpace($CandidateBinary)) {
    throw "Provide either -CandidateInstaller or -CandidateBinary."
}

$Service = "ai.danil.desktop.desk-session"
$FamilyId = "fam_upgrade_gate_win"
$SyntheticRefresh = "synthetic-upgrade-gate-win-refresh-0001"
$SyntheticSid = "sid-upgrade-gate-win-0001"
$SingleRefresh = "synthetic-upgrade-gate-win-single-0002"
$SingleSid = "sid-upgrade-gate-win-0002"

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
    $accounts = @("sessions-index", "danil", "session:$FamilyId")
    foreach ($fam in $ExtraFamilies) {
        if (-not [string]::IsNullOrWhiteSpace($fam)) {
            $accounts += "session:$fam"
        }
    }
    foreach ($acc in $accounts) {
        [DanilCredVault]::DeleteKeyringEntry($Service, $acc)
    }
}

function Invoke-SilentInstaller {
    param([string]$InstallerPath, [string]$Label)
    $full = (Resolve-Path $InstallerPath).Path
    Write-Host "Installing $Label silently: $full"
    $proc = Start-Process -FilePath $full -ArgumentList "/S" -Wait -PassThru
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

try {
    Clear-TestCredentials

    # 1. Install real baseline (0.3.8)
    Invoke-SilentInstaller -InstallerPath $BaselineInstaller -Label "baseline"
    if (-not (Test-Path $installedExe)) {
        throw "Baseline installer did not place binary at $installedExe"
    }
    $baselineHash = (Get-FileHash -Algorithm SHA256 $installedExe).Hash
    Write-Host "Baseline binary installed at $installedExe (sha256=$baselineHash)"

    # 2. Seed synthetic Desk session in Windows Credential Manager (exact desk_auth format)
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

    # Sanity-check Windows Credential Manager readback before upgrade
    if ([DanilCredVault]::ReadKeyringEntry($Service, "session:$FamilyId") -ne $storedJson) {
        throw "Seeded Windows Credential Manager entry did not read back identically before upgrade"
    }
    Write-Host "Seeded synthetic Desk session in Windows Credential Manager ($Service)"

    # 3. Upgrade to candidate
    if (-not [string]::IsNullOrWhiteSpace($CandidateInstaller)) {
        Invoke-SilentInstaller -InstallerPath $CandidateInstaller -Label "candidate"
        if (-not (Test-Path $installedExe)) {
            throw "Candidate installer left $installedExe missing"
        }
        $candidateHash = (Get-FileHash -Algorithm SHA256 $installedExe).Hash
        Write-Host "Candidate binary installed at $installedExe (sha256=$candidateHash)"
        $probeExe = $installedExe
    } else {
        $probeExe = (Resolve-Path $CandidateBinary).Path
        Write-Host "Using compiled candidate binary: $probeExe"
    }

    # 4. Case A: Verify candidate binary reads the seeded multi-family session
    $res1 = Invoke-SessionProbe -ExePath $probeExe -OutFile $out1
    if ($res1.Raw.Contains($SyntheticRefresh) -or $res1.Raw.Contains($SyntheticSid)) {
        throw "SECURITY VIOLATION: --check-desk-session leaked token/sid in output!"
    }
    if ($res1.Json.identifier -ne "ai.danil.desktop") {
        throw "Unexpected identifier: $($res1.Json.identifier)"
    }
    if ($res1.Json.service -ne $Service) {
        throw "Unexpected service: $($res1.Json.service)"
    }
    if ($res1.Json.default_family -ne $FamilyId) {
        throw "Expected default_family=$FamilyId, got $($res1.Json.default_family)"
    }
    $famMatch = $res1.Json.families | Where-Object { $_.family -eq $FamilyId -and $_.has_stored_session -eq $true }
    if (-not $famMatch) {
        throw "Candidate binary did not read seeded family $FamilyId from Windows Credential Manager"
    }
    Write-Host "PASS Case A: Windows upgrade preserved multi-family session and candidate binary read it cleanly."

    # 5. Case B: Verify single-slot `danil` credential migrates into families cleanly
    Clear-TestCredentials
    $singleStored = (@{
        version = 1
        refresh_token = $SingleRefresh
        sid = $SingleSid
    } | ConvertTo-Json -Compress)
    [DanilCredVault]::WriteKeyringEntry($Service, "danil", $singleStored)

    $res2 = Invoke-SessionProbe -ExePath $probeExe -OutFile $out2
    if ($res2.Raw.Contains($SingleRefresh) -or $res2.Raw.Contains($SingleSid)) {
        throw "SECURITY VIOLATION: --check-desk-session leaked single-slot token/sid in output!"
    }
    if ($res2.Json.has_stored_session -ne $true -or $res2.Json.families.Count -lt 1) {
        throw "Candidate binary failed to read/migrate single-slot danil session"
    }
    foreach ($f in $res2.Json.families) {
        $createdFamilies += $f.family
    }
    Write-Host "PASS Case B: Candidate binary migrated and read single-slot danil session from Windows Credential Manager."
}
finally {
    Clear-TestCredentials -ExtraFamilies $createdFamilies
    if (Test-Path $out1) { Remove-Item -Force $out1 }
    if (Test-Path $out2) { Remove-Item -Force $out2 }
}
