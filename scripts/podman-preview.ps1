param(
  [string]$DevImage = 'localhost/recordit-teaching-dev:latest',
  [string]$BaseImage = '43949053e1a85c7f7e2ae86260013e6a7f305fbd3a0eab4995b68631f7b3a09b',
  [string]$Image = 'localhost/bingyan-recordit:teaching-v3',
  [string]$Name = 'recordit-teaching-preview',
  [int]$Port = 18082
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$context = Join-Path $repoRoot ('.run/teaching-preview/' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $context -Force | Out-Null
Write-Host "Building the current source: $repoRoot"
# The Windows source is read-only. Only build artifacts go to the new output directory.
$build = 'set -eu; cmp /workspace/package-lock.json /app/package-lock.json || { echo "Dependency lock changed; rebuild the development image first."; exit 1; }; mkdir -p /tmp/recordit-build; cp -a /workspace/src /workspace/scripts /workspace/.opencode /tmp/recordit-build/; cp /workspace/*.json /workspace/app.config.ts /workspace/babel.config.js /workspace/metro.config.js /workspace/eslint.config.js /workspace/jest.config.js /tmp/recordit-build/; if [ -d /workspace/public ]; then cp -a /workspace/public /tmp/recordit-build/; fi; ln -s /app/node_modules /tmp/recordit-build/node_modules; cd /tmp/recordit-build; npm run server:build; npm run export:check; cp -a dist /output/web; cp -a server-build /output/server; cp -a .opencode/skills /output/skills'
& podman run --rm --http-proxy=false --network=none -v "${repoRoot}:/workspace:ro" -v "${context}:/output" --entrypoint sh $DevImage -c $build
if ($LASTEXITCODE -ne 0) { throw 'Source build failed.' }
@"
FROM $BaseImage
COPY web /app/web
COPY server /app/server
COPY skills /app/server/skills
"@ | Set-Content -LiteralPath (Join-Path $context 'Containerfile') -Encoding utf8
& podman build --network=none --pull=never --format docker -f (Join-Path $context 'Containerfile') -t $Image $context
if ($LASTEXITCODE -ne 0) { throw 'Runtime image build failed.' }
& podman container exists $Name
if ($LASTEXITCODE -eq 0) {
  Write-Host "Built $Image. Existing $Name was left running. To update this preview:"
  Write-Host "podman stop $Name"
  Write-Host "podman rm $Name"
  Write-Host "podman run -d --name $Name --http-proxy=false -p 127.0.0.1:${Port}:8080 $Image"
  exit 0
}
& podman run -d --name $Name --http-proxy=false --restart unless-stopped -p "127.0.0.1:${Port}:8080" $Image
if ($LASTEXITCODE -ne 0) { throw 'Preview could not start. Existing application was not stopped.' }
Write-Host "Preview: http://127.0.0.1:$Port/recordit"
Write-Host 'No AI request was made. Configure credentials manually in Settings when ready.'
Write-Host 'Saved data is per browser origin: this separate preview has separate history.'
