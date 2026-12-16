$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$envFile = Join-Path $repoRoot "apps/api/.env.production"
$composeFile = Join-Path $repoRoot "docker-compose.production.yml"

if (-not (Test-Path $envFile)) {
  throw "Missing apps/api/.env.production. Copy the repository-root .env.example to apps/api/.env.production and replace every placeholder first."
}

$values = @{}
Get-Content $envFile | ForEach-Object {
  $line = $_.Trim()
  if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
    $parts = $line.Split("=", 2)
    $values[$parts[0].Trim()] = $parts[1].Trim()
  }
}

$required = @(
  "POSTGRES_PASSWORD",
  "DATABASE_URL",
  "JWT_ACCESS_SECRET",
  "PUBLIC_APP_URL",
  "RESEND_API_KEY",
  "EMAIL_OUTBOX_ENCRYPTION_KEY",
  "ENFORCE_PLAN_LIMITS"
)
foreach ($name in $required) {
  if (-not $values.ContainsKey($name) -or -not $values[$name] -or $values[$name] -match '^(REPLACE_|CHANGE_ME|CHANGEME)') {
    throw "Production configuration value '$name' is missing or still contains a placeholder. No service was changed."
  }
}

if ($values["JWT_ACCESS_SECRET"].Length -lt 48) {
  throw "JWT_ACCESS_SECRET must contain at least 48 characters. No service was changed."
}
if ($values["DATABASE_URL"] -match 'REPLACE_|CHANGE_ME|CHANGEME|example\.com') {
  throw "DATABASE_URL still contains an example or placeholder value. No service was changed."
}
if (-not $values.ContainsKey("EMAIL_FROM") -or $values["EMAIL_FROM"] -match 'example\.com|your-verified-domain\.com|REPLACE_|CHANGE_ME|CHANGEME') {
  throw "EMAIL_FROM must use a sender address on a verified domain. No service was changed."
}
try {
  $publicUri = [System.Uri]$values["PUBLIC_APP_URL"]
} catch {
  throw "PUBLIC_APP_URL must be a valid HTTPS URL. No service was changed."
}
if ($publicUri.Scheme -ne "https" -or $publicUri.Host -match '(^|\.)example\.com$' -or $publicUri.Host -in @("localhost", "127.0.0.1")) {
  throw "PUBLIC_APP_URL must use HTTPS and a real public domain. No service was changed."
}
if (-not $values.ContainsKey("CORS_ORIGIN") -or $values["CORS_ORIGIN"] -match 'example\.com|localhost') {
  throw "CORS_ORIGIN must contain the actual public web origin(s). No service was changed."
}
if ($values["EMAIL_OUTBOX_ENCRYPTION_KEY"] -notmatch '^[A-Za-z0-9_-]{43}$') {
  throw "EMAIL_OUTBOX_ENCRYPTION_KEY must be a 32-byte base64url key (43 characters). No service was changed."
}
if ($values["AUTH_REQUIRE_VERIFIED_EMAIL"] -ne "true" -or $values["EMAIL_PROVIDER"] -ne "resend") {
  throw "Production must require verified email and configure EMAIL_PROVIDER=resend. No service was changed."
}
if ($values["ENFORCE_PLAN_LIMITS"] -ne "true") {
  throw "ENFORCE_PLAN_LIMITS must be true in production. No service was changed."
}
$providerKeyName = switch ($values["AI_PROVIDER"]) {
  "gemini" { "GEMINI_API_KEY" }
  "anthropic" { "ANTHROPIC_API_KEY" }
  "orcarouter" { "ORCAROUTER_API_KEY" }
  "groq" { "GROQ_API_KEY" }
  "gapgpt" { "GAPGPT_API_KEY" }
  default { throw "AI_PROVIDER must be a supported production provider (mock is not accepted by this preflight)." }
}
if (-not $values.ContainsKey($providerKeyName) -or -not $values[$providerKeyName] -or $values[$providerKeyName] -match '^(REPLACE_|CHANGE_ME|CHANGEME)') {
  throw "The selected provider key '$providerKeyName' is missing or contains a placeholder. No service was changed."
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw "Docker CLI was not found. Install Docker Engine/Desktop and retry."
}

Push-Location $repoRoot
try {
  Write-Host "Validating production Compose configuration..."
  docker compose --env-file $envFile -f $composeFile config --quiet
  if ($LASTEXITCODE -ne 0) { throw "Compose configuration validation failed. No service was changed." }

  Write-Host "Building and starting NEXORA production services..."
  docker compose --env-file $envFile -f $composeFile up -d --build
  if ($LASTEXITCODE -ne 0) { throw "Production deployment failed. Inspect Docker Compose logs." }

  Write-Host "Waiting for the API readiness endpoint..."
  $ready = $false
  for ($attempt = 1; $attempt -le 12; $attempt++) {
    docker compose --env-file $envFile -f $composeFile exec -T api node -e "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" 2>$null
    if ($LASTEXITCODE -eq 0) {
      $ready = $true
      break
    }
    Start-Sleep -Seconds 5
  }
  if (-not $ready) {
    docker compose --env-file $envFile -f $composeFile ps
    docker compose --env-file $envFile -f $composeFile logs --tail 80 api migrate
    throw "API did not become ready. Review the logs above before retrying."
  }

  Write-Host "NEXORA API is ready. Review service status and logs before opening public traffic."
  docker compose --env-file $envFile -f $composeFile ps
}
finally {
  Pop-Location
}
