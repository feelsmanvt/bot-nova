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

# Windows PowerShell 5.1 : ConvertFrom-Json renvoie le tableau comme un seul objet,
# ForEach-Object le deroule pour que le filtre par nom s'applique a chaque tunnel.
function Find-NocturneTunnel {
  (& $cloudflared tunnel list --output json | Out-String | ConvertFrom-Json) | ForEach-Object { $_ } | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
}

$existing = Find-NocturneTunnel
if (-not $existing) {
  & $cloudflared tunnel create $TunnelName
  $existing = Find-NocturneTunnel
}
$id = [string]$existing.id
if ($id -notmatch '^[0-9a-f-]{36}$') { throw "Identifiant de tunnel introuvable pour '$TunnelName'" }
$credentials = "$env:USERPROFILE\.cloudflared\$id.json"

$yaml = @"
tunnel: $id
credentials-file: $credentials

ingress:
  - hostname: $Hostname
    service: http://localhost:$Port
  - service: http_status:404
"@
[IO.File]::WriteAllText("$Dir\config.yml", $yaml, (New-Object Text.UTF8Encoding $false))

# --config : sans lui, cloudflared lit ~/.cloudflared/config.yml (un autre tunnel) et y route le DNS.
& $cloudflared --config "$Dir\config.yml" tunnel route dns --overwrite-dns $id $Hostname

Write-Host "[tunnel] Pret : $Hostname -> http://localhost:$Port (config : $Dir\config.yml)"
