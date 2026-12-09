param([Parameter(Mandatory=$true)][Guid]$VmId)
$ErrorActionPreference = 'Stop'
if (!$env:HITCHLET_VM_PROBE_CREDENTIAL) { throw 'Set HITCHLET_VM_PROBE_CREDENTIAL to a local PowerShell credential file.' }
$credential = Import-Clixml -Path $env:HITCHLET_VM_PROBE_CREDENTIAL
if ($credential -isnot [pscredential]) { throw 'Expected a PowerShell credential.' }

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    try {
        $ready = Invoke-Command -VMId $VmId -Credential $credential -ScriptBlock {
            $temp = New-TemporaryFile
            try {
                Set-Content -Path $temp.FullName -Value 'ready'
                ($env:PROCESSOR_ARCHITECTURE -eq 'AMD64') -and
                ((Get-Service sshd).Status -eq 'Running') -and
                ((Get-Content -Path $temp.FullName) -eq 'ready')
            } finally {
                Remove-Item -LiteralPath $temp.FullName
            }
        }
        if ($ready) { break }
    } catch { }
    Start-Sleep -Seconds 3
}
if (!$ready) { throw 'The Windows guest did not pass its PowerShell Direct probe.' }
