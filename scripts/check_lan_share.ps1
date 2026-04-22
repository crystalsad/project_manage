param(
  [int]$Port = 3000,
  [switch]$OpenFirewall
)

$ErrorActionPreference = 'Stop'

function Write-Section {
  param([string]$Title)
  Write-Host ""
  Write-Host "=== $Title ===" -ForegroundColor Cyan
}

function Get-PrimaryIPv4 {
  Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object {
      $_.IPAddress -notlike '127.*' -and
      $_.IPAddress -notlike '169.254.*' -and
      $_.PrefixOrigin -ne 'WellKnown'
    } |
    Sort-Object InterfaceMetric, SkipAsSource
}

Write-Section "1) Check local listening port"
$listeners = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
if ($listeners) {
  $pids = $listeners | Select-Object -ExpandProperty OwningProcess -Unique
  $procNames = @()
  foreach ($procId in $pids) {
    try {
      $proc = Get-Process -Id $procId -ErrorAction Stop
      $procNames += "$($proc.ProcessName)(PID=$procId)"
    } catch {
      $procNames += "PID=$procId"
    }
  }
  Write-Host "Port $Port is listening: $($procNames -join ', ')" -ForegroundColor Green
} else {
  Write-Host "Port $Port is NOT listening. Start app with: npm start" -ForegroundColor Yellow
}

Write-Section "2) Check localhost access"
$localOk = $false
try {
  $resp = Invoke-WebRequest -Uri "http://localhost:$Port" -UseBasicParsing -TimeoutSec 3
  if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500) {
    $localOk = $true
    Write-Host "Local access OK: http://localhost:$Port (HTTP $($resp.StatusCode))" -ForegroundColor Green
  }
} catch {
  Write-Host "Local access failed: http://localhost:$Port" -ForegroundColor Yellow
}

Write-Section "3) Detect LAN IPv4 addresses"
$ipv4List = Get-PrimaryIPv4
if (-not $ipv4List -or $ipv4List.Count -eq 0) {
  Write-Host "No valid LAN IPv4 detected." -ForegroundColor Red
  exit 1
}

$shareUrls = @()
foreach ($ip in $ipv4List) {
  $url = "http://$($ip.IPAddress):$Port"
  $shareUrls += $url
  Write-Host "Try URL: $url    (NIC: $($ip.InterfaceAlias))" -ForegroundColor Green
}

Write-Section "4) Check firewall rule"
$ruleName = "nn_project_mgt_$Port"
$existingRule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existingRule) {
  Write-Host "Firewall rule exists: $ruleName" -ForegroundColor Green
} else {
  Write-Host "Firewall rule missing: $ruleName" -ForegroundColor Yellow
  if ($OpenFirewall) {
    try {
      New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow | Out-Null
      Write-Host "Firewall rule created: $ruleName" -ForegroundColor Green
    } catch {
      Write-Host "Failed to create firewall rule. Run script as Administrator." -ForegroundColor Red
    }
  } else {
    Write-Host "Use -OpenFirewall to auto-create firewall rule." -ForegroundColor Yellow
  }
}

Write-Section "5) Next steps"
if (-not $listeners) {
  Write-Host "Run: npm start" -ForegroundColor Yellow
}
if (-not $localOk) {
  Write-Host "Verify app startup and port conflict." -ForegroundColor Yellow
}

Write-Host "LAN share URLs:" -ForegroundColor Cyan
$shareUrls | ForEach-Object { Write-Host "  $_" -ForegroundColor Cyan }

Write-Host ""
Write-Host "If peers still cannot access, run this on peer machine:" -ForegroundColor Yellow
Write-Host "  Test-NetConnection <YOUR_IP> -Port $Port" -ForegroundColor Yellow
