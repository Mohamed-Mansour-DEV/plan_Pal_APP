# DC-021 evidence collector.
#
# Run from the repository root, AFTER the DC-021 code is committed:
#   powershell -ExecutionPolicy Bypass -File docs/evidence/dc021/collect-evidence.ps1
#
# Runs every verification command for real and writes the actual output to
# docs/evidence/dc021/*.log, plus a machine-readable summary in verification.json.
# Nothing in the logs is hand-written. No OpenAI key is needed or used: every
# automated check uses a fake provider or a local stand-in for it.
#
# The LIVE microphone + real transcription results are recorded by hand in
# live-device-checklist.md (they need a funded key and real devices).

param()

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:NO_COLOR = "1"
$env:FORCE_COLOR = "0"

$root = (git rev-parse --show-toplevel).Trim()
Set-Location $root
$dir = Join-Path $root "docs/evidence/dc021"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$esc = [char]27
$script:checks = @()

function Invoke-Check([string]$name, [string]$command, [string]$logName) {
    Write-Host "==> $name" -ForegroundColor Cyan
    $started = Get-Date
    $output = cmd /c "chcp 65001>nul & $command 2>&1"
    $code = $LASTEXITCODE
    $text = (($output | Out-String) -replace "$esc\[[0-9;]*[A-Za-z]", "")
    $header = @(
        "# DC-021 evidence: $name",
        "# command:   $command",
        "# started:   $($started.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))",
        "# exit code: $code",
        ""
    )
    Set-Content -Path (Join-Path $dir $logName) -Value ($header + $text) -Encoding utf8
    $status = if ($code -eq 0) { "PASS" } else { "FAIL" }
    $color = if ($code -eq 0) { "Green" } else { "Red" }
    Write-Host "    $status -> docs/evidence/dc021/$logName" -ForegroundColor $color
    $script:checks += [ordered]@{
        name      = $name
        command   = $command
        exit_code = $code
        status    = $status
        log       = "docs/evidence/dc021/$logName"
    }
    return $text
}

function Get-TestCount([string]$text, [string]$what) {
    if ($text -match "Tests\s+[^\r\n]*?\b(\d+) $what") { return [int]$Matches[1] }
    return 0
}

# --- the checks --------------------------------------------------------------
$null    = Invoke-Check "Clean install"                      "npm ci --no-fund"                                                                     "install.log"
$null    = Invoke-Check "Build (all workspaces)"             "npm run build"                                                                        "build.log"
$null    = Invoke-Check "Typecheck"                          "npm run typecheck"                                                                    "typecheck.log"
$null    = Invoke-Check "Lint"                               "npm run lint"                                                                         "lint.log"
$full    = Invoke-Check "Full unit test suite"               "npm test"                                                                             "tests.log"
$fixture = Invoke-Check "DC-021 intent fixtures (verbose)"   "npx vitest run tests/foundation/command-resolve.test.ts --reporter=verbose"           "intent-fixtures.log"
$route   = Invoke-Check "DC-021 route, adapter, config"      "npx vitest run tests/foundation/commands-route.test.ts --reporter=verbose"            "commands-route.log"
$null    = Invoke-Check "Outcome demonstration"              "node --import tsx docs/evidence/dc021/outcome-demo.ts"                                "outcome-demonstration.log"
$null    = Invoke-Check "Contracts and migrations unchanged" "git diff --exit-code origin/main -- packages/contracts db/migrations"                 "contracts-unchanged.log"
if ($WithDatabase) {
    $null = Invoke-Check "Migrate"                           "npm run db:migrate"                                                                   "db-migrate.log"
    $db   = Invoke-Check "DC-021 on PostgreSQL (verbose)"    "npx vitest run --config vitest.integration.config.ts tests/integration/commands --reporter=verbose" "commands-db.log"
} else {
    $db = ""
    Write-Host "==> PostgreSQL suite: not run locally (no -WithDatabase). It runs in CI (npm run test:integration)." -ForegroundColor Yellow
}

# --- summary -----------------------------------------------------------------
$uncommitted = git status --porcelain -- apps/api/src tests .env.example docs/architecture/command-interpretation.md
$allPass = -not ($script:checks | Where-Object { $_.status -ne "PASS" })

$summary = [ordered]@{
    ticket                 = "DC-021"
    title                  = "Typed and spoken intent drafts"
    generated_at           = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    branch                 = (git rev-parse --abbrev-ref HEAD).Trim()
    commit                 = (git rev-parse HEAD).Trim()
    dc021_code_uncommitted = [bool]$uncommitted
    node                   = (node -v).Trim()
    npm                    = (npm -v).Trim()
    os                     = [System.Environment]::OSVersion.VersionString
    openai_key_used        = $false
    prompt_version         = "dc021-intent-1"
    postgresql_suite       = $(if ($WithDatabase) { "run locally" } else { "CI (npm run test:integration)" })
    results                = [ordered]@{
        fixture_tests_passed = Get-TestCount $fixture "passed"
        fixture_tests_failed = Get-TestCount $fixture "failed"
        route_tests_passed   = Get-TestCount $route "passed"
        route_tests_failed   = Get-TestCount $route "failed"
        db_tests_passed      = Get-TestCount $db "passed"
        db_tests_failed      = Get-TestCount $db "failed"
        full_suite_passed    = Get-TestCount $full "passed"
        full_suite_failed    = Get-TestCount $full "failed"
    }
    checks                 = $script:checks
    overall                = $(if ($allPass) { "PASS" } else { "FAIL" })
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $dir "verification.json") -Encoding utf8

# Scripts from earlier tickets rewrite their own logs; never let them leak into this commit.
git restore docs/evidence/dc001 docs/evidence/dc011 docs/evidence/dc020 2>$null

Write-Host ""
Write-Host "===== DC-021 EVIDENCE SUMMARY =====" -ForegroundColor Cyan
foreach ($c in $script:checks) {
    $color = if ($c.status -eq "PASS") { "Green" } else { "Red" }
    Write-Host ("{0,-5} {1}" -f $c.status, $c.name) -ForegroundColor $color
}
Write-Host ("Fixtures: {0} passed, {1} failed | route: {2} passed | PostgreSQL: {3} passed ({4}) | full suite: {5} passed, {6} failed" -f `
    $summary.results.fixture_tests_passed, $summary.results.fixture_tests_failed, $summary.results.route_tests_passed, `
    $summary.results.db_tests_passed, $summary.postgresql_suite, $summary.results.full_suite_passed, $summary.results.full_suite_failed)
Write-Host "Commit: $($summary.commit)"
if ($uncommitted) { Write-Host "WARNING: DC-021 code has uncommitted changes. Commit the code first, then re-run this script." -ForegroundColor Yellow }
Write-Host ("OVERALL: " + $summary.overall) -ForegroundColor $(if ($allPass) { "Green" } else { "Red" })
