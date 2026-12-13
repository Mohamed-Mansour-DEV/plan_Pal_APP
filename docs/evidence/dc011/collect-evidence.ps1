# DC-011 evidence collector.
#
# Run from the repository root, AFTER the DC-011 code is committed:
#   powershell -ExecutionPolicy Bypass -File docs/evidence/dc011/collect-evidence.ps1
#
# Runs every verification command for real and writes the actual output to
# docs/evidence/dc011/*.log, plus a machine-readable summary in verification.json.
# Nothing in the logs is hand-written.
#
# The PostgreSQL suites need a local database. Without one (no Docker), they are
# recorded as "CI" and run in the CI steps "Verify DC-011 classification
# lifecycle, history and concurrency" and "Verify DC-008 task and list lifecycle".
# With a local loopback DATABASE_URL in .env, add -WithDatabase to run them here too.

param([switch]$WithDatabase)

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:NO_COLOR = "1"
$env:FORCE_COLOR = "0"

$root = (git rev-parse --show-toplevel).Trim()
Set-Location $root
$dir = Join-Path $root "docs/evidence/dc011"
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
        "# DC-011 evidence: $name",
        "# command:   $command",
        "# started:   $($started.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))",
        "# exit code: $code",
        ""
    )
    Set-Content -Path (Join-Path $dir $logName) -Value ($header + $text) -Encoding utf8
    $status = if ($code -eq 0) { "PASS" } else { "FAIL" }
    $color = if ($code -eq 0) { "Green" } else { "Red" }
    Write-Host "    $status -> docs/evidence/dc011/$logName" -ForegroundColor $color
    $script:checks += [ordered]@{
        name      = $name
        command   = $command
        exit_code = $code
        status    = $status
        log       = "docs/evidence/dc011/$logName"
    }
    return $text
}

function Get-TestCount([string]$text, [string]$what) {
    if ($text -match "Tests\s+[^\r\n]*?\b(\d+) $what") { return [int]$Matches[1] }
    return 0
}

# --- the checks --------------------------------------------------------------
$null    = Invoke-Check "Clean install"                    "npm ci --no-fund"                                                                         "install.log"
$null    = Invoke-Check "Build (domain + API)"             "npm run build --workspace @plan-pal/api"                                                  "build.log"
$null    = Invoke-Check "Typecheck"                        "npm run typecheck"                                                                        "typecheck.log"
$null    = Invoke-Check "Lint"                             "npm run lint"                                                                             "lint.log"
$full    = Invoke-Check "Full test suite"                  "npm test"                                                                                 "tests.log"
$rules   = Invoke-Check "DC-011 rule tests (verbose)"      "npx vitest run tests/domain/classification/lifecycle-rules.test.ts --reporter=verbose"    "lifecycle-rules.log"
$dc010   = Invoke-Check "DC-010 tests still pass"          "npx vitest run tests/domain tests/integration/classification"                             "dc010-regression.log"
$null    = Invoke-Check "Outcome demonstration"            "node docs/evidence/dc011/outcome-demo.mjs"                                                "outcome-demonstration.log"
$null    = Invoke-Check "Contracts unchanged"              "git diff --exit-code origin/main -- packages/contracts"                                   "contracts-unchanged.log"
if ($WithDatabase) {
    $null  = Invoke-Check "Migrate (applies 003)"          "npm run db:migrate"                                                                       "db-migrate.log"
    $dbLc  = Invoke-Check "DC-011 lifecycle on PostgreSQL" "npm run test:classification:db -- --reporter=verbose"                                     "classification-db.log"
    $null  = Invoke-Check "DC-008 tasks on PostgreSQL"     "npm run test:tasks:db"                                                                    "tasks-db.log"
    $null  = Invoke-Check "DC-007 profile on PostgreSQL"   "npm run test:profile:db"                                                                  "profile-db.log"
    $null  = Invoke-Check "Refresh job runs"               "npm run jobs:classification:refresh"                                                      "refresh-job.log"
} else {
    $dbLc = ""
    Write-Host "==> PostgreSQL suites: not run locally (no -WithDatabase). They run in CI." -ForegroundColor Yellow
}

# --- summary -----------------------------------------------------------------
$policyTs = Get-Content "packages/domain/classification/types.ts" -Raw
$policyVersion = if ($policyTs -match 'policy_version:\s*"([^"]+)"') { $Matches[1] } else { $null }
$uncommitted = git status --porcelain -- packages/domain apps/api/src db/migrations tests/domain tests/classification-db tests/integration/classification vitest.*.ts package.json .github
$allPass = -not ($script:checks | Where-Object { $_.status -ne "PASS" })

$summary = [ordered]@{
    ticket                  = "DC-011"
    title                   = "Clarification, override and refresh lifecycle"
    generated_at            = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    branch                  = (git rev-parse --abbrev-ref HEAD).Trim()
    commit                  = (git rev-parse HEAD).Trim()
    dc011_code_uncommitted  = [bool]$uncommitted
    node                    = (node -v).Trim()
    npm                     = (npm -v).Trim()
    os                      = [System.Environment]::OSVersion.VersionString
    policy_version          = $policyVersion
    postgresql_suites       = $(if ($WithDatabase) { "run locally" } else { "CI (no local database)" })
    results                 = [ordered]@{
        lifecycle_rule_tests_passed = Get-TestCount $rules "passed"
        lifecycle_rule_tests_failed = Get-TestCount $rules "failed"
        dc010_regression_passed     = Get-TestCount $dc010 "passed"
        dc010_regression_failed     = Get-TestCount $dc010 "failed"
        lifecycle_db_tests_passed   = Get-TestCount $dbLc "passed"
        lifecycle_db_tests_failed   = Get-TestCount $dbLc "failed"
        full_suite_passed           = Get-TestCount $full "passed"
        full_suite_failed           = Get-TestCount $full "failed"
        full_suite_skipped          = Get-TestCount $full "skipped"
    }
    checks                  = $script:checks
    overall                 = $(if ($allPass) { "PASS" } else { "FAIL" })
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $dir "verification.json") -Encoding utf8

# verify:part-a style scripts rewrite DC-001 logs; never let them leak into this commit.
git restore docs/evidence/dc001 2>$null

Write-Host ""
Write-Host "===== DC-011 EVIDENCE SUMMARY =====" -ForegroundColor Cyan
foreach ($c in $script:checks) {
    $color = if ($c.status -eq "PASS") { "Green" } else { "Red" }
    Write-Host ("{0,-5} {1}" -f $c.status, $c.name) -ForegroundColor $color
}
Write-Host ("Lifecycle rules: {0} passed, {1} failed | DC-010 regression: {2} passed | full suite: {3} passed, {4} failed | PostgreSQL: {5}" -f `
    $summary.results.lifecycle_rule_tests_passed, $summary.results.lifecycle_rule_tests_failed, $summary.results.dc010_regression_passed, `
    $summary.results.full_suite_passed, $summary.results.full_suite_failed, $summary.postgresql_suites)
Write-Host "Commit: $($summary.commit)   Policy: $policyVersion"
if ($uncommitted) { Write-Host "WARNING: DC-011 code has uncommitted changes. Commit the code first, then re-run this script." -ForegroundColor Yellow }
Write-Host ("OVERALL: " + $summary.overall) -ForegroundColor $(if ($allPass) { "Green" } else { "Red" })
