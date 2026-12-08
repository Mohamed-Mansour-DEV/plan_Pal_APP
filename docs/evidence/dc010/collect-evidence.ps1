# DC-010 evidence collector.
#
# Run from the repository root, AFTER the DC-010 code is committed:
#   powershell -ExecutionPolicy Bypass -File docs/evidence/dc010/collect-evidence.ps1
#
# Runs every verification command for real and writes the actual output to
# docs/evidence/dc010/*.log, plus a machine-readable summary in verification.json.
# Nothing in the logs is hand-written.

$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:NO_COLOR = "1"
$env:FORCE_COLOR = "0"

$root = (git rev-parse --show-toplevel).Trim()
Set-Location $root
$dir = Join-Path $root "docs/evidence/dc010"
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
        "# DC-010 evidence: $name",
        "# command:   $command",
        "# started:   $($started.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))",
        "# exit code: $code",
        ""
    )
    Set-Content -Path (Join-Path $dir $logName) -Value ($header + $text) -Encoding utf8
    $status = if ($code -eq 0) { "PASS" } else { "FAIL" }
    $color = if ($code -eq 0) { "Green" } else { "Red" }
    Write-Host "    $status -> docs/evidence/dc010/$logName" -ForegroundColor $color
    $script:checks += [ordered]@{
        name      = $name
        command   = $command
        exit_code = $code
        status    = $status
        log       = "docs/evidence/dc010/$logName"
    }
    return $text
}

function Get-TestCount([string]$text, [string]$what) {
    if ($text -match "Tests\s+[^\r\n]*?\b(\d+) $what") { return [int]$Matches[1] }
    return 0
}

# --- the checks --------------------------------------------------------------
$null    = Invoke-Check "Clean install"                "npm ci --no-fund"                                                                                   "install.log"
$null    = Invoke-Check "Build (domain package first)" "npm run build --workspace @plan-pal/domain"                                                         "build-domain.log"
$null    = Invoke-Check "Typecheck"                    "npm run typecheck"                                                                                  "typecheck.log"
$null    = Invoke-Check "Lint"                         "npm run lint"                                                                                       "lint.log"
$full    = Invoke-Check "Full test suite"              "npm test"                                                                                           "tests.log"
$rules   = Invoke-Check "DC-010 rule tests (verbose)"  "npx vitest run tests/domain --reporter=verbose"                                                     "rule-tests.log"
$refs    = Invoke-Check "Reference examples (verbose)" "npx vitest run tests/domain/classification/reference-examples.test.ts --reporter=verbose"          "reference-examples.log"
$service = Invoke-Check "Service tests (verbose)"      "npx vitest run tests/integration/classification/policy-service.test.ts --reporter=verbose"         "service-tests.log"
$lockOrd = Invoke-Check "Lock-order test (verbose)"    "npx vitest run tests/integration/classification/lock-order.test.ts --reporter=verbose"             "lock-order.log"
$consq   = Invoke-Check "Consequence timing (verbose)" "npx vitest run tests/integration/classification/consequence-timing.test.ts --reporter=verbose"     "consequence-timing.log"
$null    = Invoke-Check "Outcome demonstration"        "node docs/evidence/dc010/outcome-demo.mjs"                                                          "outcome-demonstration.log"

# --- summary -----------------------------------------------------------------
$policyTs = Get-Content "packages/domain/classification/types.ts" -Raw
$policyVersion = if ($policyTs -match 'policy_version:\s*"([^"]+)"') { $Matches[1] } else { $null }
$uncommitted = git status --porcelain -- packages/domain apps/api/src/modules/classification apps/api/src/modules/domain/classifications.ts tests/domain tests/integration/classification
$allPass = -not ($script:checks | Where-Object { $_.status -ne "PASS" })

$summary = [ordered]@{
    ticket                  = "DC-010"
    title                   = "Actual Eisenhower classifier"
    generated_at            = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    branch                  = (git rev-parse --abbrev-ref HEAD).Trim()
    commit                  = (git rev-parse HEAD).Trim()
    dc010_code_uncommitted  = [bool]$uncommitted
    node                    = (node -v).Trim()
    npm                     = (npm -v).Trim()
    os                      = [System.Environment]::OSVersion.VersionString
    policy_version          = $policyVersion
    availability_source     = "mock snapshot in the agreed format (DC-014 not merged); real DC-014 integration test is a closure gate"
    results                 = [ordered]@{
        rule_tests_passed         = Get-TestCount $rules "passed"
        rule_tests_failed         = Get-TestCount $rules "failed"
        reference_examples_passed = Get-TestCount $refs "passed"
        reference_examples_failed = Get-TestCount $refs "failed"
        service_tests_passed      = Get-TestCount $service "passed"
        service_tests_failed      = Get-TestCount $service "failed"
        lock_order_tests_passed   = Get-TestCount $lockOrd "passed"
        lock_order_tests_failed   = Get-TestCount $lockOrd "failed"
        consequence_tests_passed  = Get-TestCount $consq "passed"
        consequence_tests_failed  = Get-TestCount $consq "failed"
        full_suite_passed         = Get-TestCount $full "passed"
        full_suite_failed         = Get-TestCount $full "failed"
        full_suite_skipped        = Get-TestCount $full "skipped"
    }
    checks                  = $script:checks
    overall                 = $(if ($allPass) { "PASS" } else { "FAIL" })
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $dir "verification.json") -Encoding utf8

# verify:part-a style scripts rewrite DC-001 logs; never let them leak into this commit.
git restore docs/evidence/dc001 2>$null

Write-Host ""
Write-Host "===== DC-010 EVIDENCE SUMMARY =====" -ForegroundColor Cyan
foreach ($c in $script:checks) {
    $color = if ($c.status -eq "PASS") { "Green" } else { "Red" }
    Write-Host ("{0,-5} {1}" -f $c.status, $c.name) -ForegroundColor $color
}
Write-Host ("Rule tests: {0} passed, {1} failed | reference examples: {2}/6 | service: {3} passed | lock order: {4} passed | consequence timing: {5} passed | full suite: {6} passed, {7} failed" -f `
    $summary.results.rule_tests_passed, $summary.results.rule_tests_failed, $summary.results.reference_examples_passed, `
    $summary.results.service_tests_passed, $summary.results.lock_order_tests_passed, $summary.results.consequence_tests_passed, `
    $summary.results.full_suite_passed, $summary.results.full_suite_failed)
Write-Host "Commit: $($summary.commit)   Policy: $policyVersion"
if ($uncommitted) { Write-Host "WARNING: DC-010 code has uncommitted changes. Commit the code first, then re-run this script." -ForegroundColor Yellow }
Write-Host ("OVERALL: " + $summary.overall) -ForegroundColor $(if ($allPass) { "Green" } else { "Red" })
