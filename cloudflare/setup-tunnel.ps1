# Cree le tunnel Cloudflare dedie a Nocturne et la route DNS nocturne.velox-panel.org.
# A lancer une seule fois : powershell -ExecutionPolicy Bypass -File cloudflare\setup-tunnel.ps1
$ErrorActionPreference = "Stop"
$TunnelName = "nocturne"
$Hostname = "nocturne.velox-panel.org"
$Port = 3050
$Dir = $PSScriptRoot

$cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $cloudflared -and (Test-Path "C:\Program Files (x86)\cloudflared\cloudflared.exe")) { $cloudflared = "C:\Program Files (x86)\cloudflared\cloudflared.exe" }
if (-not $cloudflared) {
  Write-Host "[tunnel] Installation de cloudflared via winget..."
  winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
  $cloudflared = "C:\Program Files (x86)\cloudflared\cloudflared.exe"
}

# Connexion au compte Cloudflare (ouvre le navigateur) si aucun certificat n'est present.
if (-not (Test-Path "$env:USERPROFILE\.cloudflared\cert.pem")) {
  & $cloudflared tunnel login
}

$existing = & $cloudflared tunnel list --output json | ConvertFrom-Json | Where-Object { $_.name -eq $TunnelName }
if (-not $existing) {
  & $cloudflared tunnel create $TunnelName
  $existing = & $cloudflared tunnel list --output json | ConvertFrom-Json | Where-Object { $_.name -eq $TunnelName }
}
$id = $existing.id
$credentials = "$env:USERPROFILE\.cloudflared\$id.json"

& $cloudflared tunnel route dns $TunnelName $Hostname

@"
tunnel: $id
credentials-file: $credentials

ingress:
  - hostname: $Hostname
    service: http://localhost:$Port
  - service: http_status:404
"@ | Set-Content -Encoding utf8 "$Dir\config.yml"

Write-Host "[tunnel] Pret : $Hostname -> http://localhost:$Port (config : $Dir\config.yml)"
