param([string]$Image='localhost/recordit-teaching-dev:latest')
$ErrorActionPreference='Stop'
$repoRoot=Split-Path -Parent $PSScriptRoot
Write-Host "Checking the current working tree: $repoRoot"
# Pass a mounted script path, not an embedded sh -c program. Windows PowerShell
# 5.1 otherwise strips nested double quotes while assembling native arguments.
& podman run --rm --http-proxy=false --network=none -v "${repoRoot}:/workspace:ro" --entrypoint sh $Image /workspace/scripts/podman-check.sh
if($LASTEXITCODE -ne 0){throw 'Checks failed. Review the command output.'}
