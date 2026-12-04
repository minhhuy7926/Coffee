# BrewPOS - Automated Cloudflare Free Setup (Workers + D1)
# Usage: powershell -ExecutionPolicy Bypass -File scripts\setup-cloudflare-free.ps1

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$cloudDir = Join-Path $repoRoot "apps\cloud-api"
$freeConfig = Join-Path $cloudDir "wrangler.free.jsonc"
$dbName = "brewpos-free"
$workerName = "brewpos-api-free"

Write-Host "=== BrewPOS Cloudflare Free Setup (Workers + D1) ===" -ForegroundColor Cyan
Set-Location $cloudDir

# 1. Check Cloudflare login
Write-Host "`n[1/5] Checking Cloudflare Wrangler authentication..." -ForegroundColor Yellow
$whoamiOut = & npx.cmd wrangler whoami 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $whoamiOut -match "not authenticated") {
  Write-Host "Opening Cloudflare OAuth login - click Allow in your browser..." -ForegroundColor Yellow
  & npx.cmd wrangler login
  if ($LASTEXITCODE -ne 0) {
    throw "Cloudflare login did not complete. Please retry and click Allow in your browser."
  }
}
Write-Host "Cloudflare authentication OK." -ForegroundColor Green

# 2. Reuse or create D1 database brewpos-free
Write-Host "`n[2/5] Checking or creating Cloudflare D1 database '$dbName'..." -ForegroundColor Yellow
$listJson = & npx.cmd wrangler d1 list --json 2>&1 | Out-String
$dbId = $null
try {
  $dbs = $listJson | ConvertFrom-Json
  $existing = $dbs | Where-Object { $_.name -eq $dbName } | Select-Object -First 1
  if ($existing) {
    $dbId = $existing.uuid
    Write-Host "Found existing D1 '$dbName' (ID: $dbId)." -ForegroundColor Green
  }
} catch {
  # Continue to create D1
}

if (-not $dbId) {
  $createOut = & npx.cmd wrangler d1 create $dbName 2>&1 | Out-String
  Write-Host $createOut
  if ($createOut -match 'database_id"\s*:\s*"([0-9a-fA-F-]+)"') {
    $dbId = $Matches[1]
  } elseif ($createOut -match 'database_id\s*=\s*"([0-9a-fA-F-]+)"') {
    $dbId = $Matches[1]
  }
}
if (-not $dbId) {
  throw "Could not determine database_id for D1 '$dbName'."
}

# 3. Write isolated wrangler.free.jsonc (does not touch dev wrangler.jsonc)
Write-Host "`n[3/5] Writing $freeConfig..." -ForegroundColor Yellow
$cfgObj = [ordered]@{
  name = $workerName
  main = "src/index.ts"
  compatibility_date = "2026-11-30"
  workers_dev = $true
  assets = [ordered]@{
    directory = "../admin-web/dist"
    not_found_handling = "single-page-application"
    run_worker_first = @("/api/*", "/health")
  }
  d1_databases = @(
    [ordered]@{
      binding = "BREWPOS_DB"
      database_name = $dbName
      database_id = $dbId
      migrations_dir = "migrations"
    }
  )
}
$cfgJson = $cfgObj | ConvertTo-Json -Depth 6
Set-Content -Path $freeConfig -Value $cfgJson -Encoding UTF8

# 4. Apply all D1 migrations remotely
Write-Host "`n[4/5] Applying D1 migrations (0001..0010) to Cloudflare..." -ForegroundColor Yellow
& npx.cmd wrangler d1 migrations apply $dbName --remote --force -c $freeConfig
if ($LASTEXITCODE -ne 0) {
  throw "Applying D1 migrations failed."
}

# 5. Deploy Worker and provision 43-char DEVICE + ADMIN tokens
Write-Host "`n[5/5] Deploying Worker to Cloudflare Free..." -ForegroundColor Yellow
$deployOut = & npx.cmd wrangler deploy -c $freeConfig 2>&1 | Out-String
Write-Host $deployOut
if ($LASTEXITCODE -ne 0) {
  throw "Cloudflare Worker deployment failed."
}

$workerUrl = $null
if ($deployOut -match '(https://[a-zA-Z0-9._-]+\.workers\.dev)') {
  $workerUrl = $Matches[1]
}

function New-BrewPosToken43 {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  return [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_').Replace('=', '')
}

function Get-Sha256Hex([string]$text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $hashBytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($text))
  return (-join ($hashBytes | ForEach-Object { $_.ToString("x2") }))
}

$deviceToken = New-BrewPosToken43
$deviceHash = Get-Sha256Hex $deviceToken
$adminToken = New-BrewPosToken43
$adminHash = Get-Sha256Hex $adminToken
$deviceTokenId = [Guid]::NewGuid().ToString()
$adminTokenId = [Guid]::NewGuid().ToString()
$expiresEpoch = [DateTimeOffset]::UtcNow.AddDays(365).ToUnixTimeSeconds()

$sqlLines = @(
  "INSERT OR IGNORE INTO principals (principal_id, role) VALUES ('pos-main-01', 'DEVICE');",
  "INSERT OR IGNORE INTO principals (principal_id, role) VALUES ('admin-owner', 'ADMIN');",
  "INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('$deviceTokenId', 'pos-main-01', '$deviceHash', $expiresEpoch);",
  "INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('$adminTokenId', 'admin-owner', '$adminHash', $expiresEpoch);"
)

$tmpSql = Join-Path $env:TEMP ("brewpos-d1-seed-" + [Guid]::NewGuid().ToString() + ".sql")
Set-Content -Path $tmpSql -Value ($sqlLines -join "`n") -Encoding UTF8
try {
  & npx.cmd wrangler d1 execute $dbName --remote --yes --file $tmpSql -c $freeConfig
  if ($LASTEXITCODE -ne 0) {
    throw "Failed inserting device token into Cloudflare D1."
  }
} finally {
  Remove-Item -Force -ErrorAction SilentlyContinue $tmpSql
}

$credDir = Join-Path $env:LOCALAPPDATA "BrewPOS"
New-Item -ItemType Directory -Force -Path $credDir | Out-Null
$credFile = Join-Path $credDir "cloudflare-free-credentials.txt"
$credLines = @(
  "BrewPOS Cloudflare Free Credentials (DO NOT SHARE PUBLICLY)",
  "Worker URL: $workerUrl",
  "D1 Database: $dbName ($dbId)",
  "POS Device Token (43 chars): $deviceToken",
  "Web Admin Token (43 chars): $adminToken"
)
Set-Content -Path $credFile -Value ($credLines -join "`r`n") -Encoding UTF8

Write-Host "`n============================================================" -ForegroundColor Green
Write-Host "CLOUDFLARE FREE DEPLOYMENT COMPLETE!" -ForegroundColor Green
Write-Host "Worker URL:  $workerUrl" -ForegroundColor Cyan
Write-Host "D1 ID:       $dbId" -ForegroundColor Cyan
Write-Host "Credentials: $credFile" -ForegroundColor Yellow
Write-Host "============================================================" -ForegroundColor Green
