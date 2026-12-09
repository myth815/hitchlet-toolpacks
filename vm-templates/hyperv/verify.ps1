param(
    [Parameter(Mandatory=$true)][string]$ExportRoot,
    [Parameter(Mandatory=$true)][string]$ConfigPath,
    [Parameter(Mandatory=$true)][string]$GuestProbe,
    [Parameter(Mandatory=$true)][string]$WorkDirectory
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $WorkDirectory 'verification'
$null = New-Item -ItemType Directory -Path $root
$config = Join-Path $ExportRoot $ConfigPath
$vm = $null
try {
    $vm = Import-VM -Path $config -Copy -GenerateNewId -VirtualMachinePath $root -VhdDestinationPath $root -SnapshotFilePath $root
    if ($vm.State -ne 'Off') { throw 'The verification clone is expected to start from a cold export.' }
    $prefix = [IO.Path]::GetFullPath($root) + [IO.Path]::DirectorySeparatorChar
    $drives = @(Get-VMHardDiskDrive -VM $vm)
    if ($drives.Count -eq 0) { throw 'The imported VM has no disks.' }
    foreach ($drive in $drives) {
        if (!$drive.Path -or ![IO.Path]::GetFullPath($drive.Path).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'The imported VM has a disk outside the verification directory.'
        }
        if ((Get-VHD -Path $drive.Path).ParentPath) { throw 'The imported VM depends on a parent disk.' }
    }
    Start-VM -VM $vm
    & $GuestProbe $vm.Id
    if (!$?) { throw 'The guest probe failed.' }
} finally {
    if ($vm) {
        $owned = Get-VM -Id $vm.Id -ErrorAction SilentlyContinue
        if ($owned -and $owned.State -ne 'Off') { Stop-VM -VM $owned -TurnOff -Force }
        if ($owned) { Remove-VM -VM $owned -Force }
        if (Get-VM -Id $vm.Id -ErrorAction SilentlyContinue) { throw 'The verification VM was not removed.' }
    }
}
