# DC-020 evidence collector.
#
# Run from the repository root, AFTER the DC-020 code is committed:
#   powershell -ExecutionPolicy Bypass -File docs/evidence/dc020/collect-evidence.ps1
#
# Runs every verification command for real and writes the actual output to
# docs/evidence/dc020/*.log, plus a machine-readable summary in verification.json.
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
$dir = Join-Path $root "docs/evidence/dc020"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$esc = [char]27
$script:checks = @()

# Logs are committed: replace this machine's paths (repository folder, user folder, user name)
# with placeholders, in both slash styles, so no local user path is published.
$homeDir = [Environment]::GetFolderPath("UserProfile")
function Hide-LocalPaths([string]$text) {
    foreach ($pair in @(@($root, "<repo>"), @($homeDir, "<home>"))) {
        if (-not $pair[0]) { continue }
        foreach ($form in @($pair[0], ($pair[0] -replace "/", "\"), ($pair[0] -replace "\\", "/"))) {
            $text = [regex]::Replace($text, [regex]::Escape($form), $pair[1], "IgnoreCase")
        }
    }
    if ($env:USERNAME) { $text = [regex]::Replace($text, "(?<=[\\/])" + [regex]::Escape($env:USERNAME) + "(?=[\\/])", "<user>", "IgnoreCase") }
    return $text
}

function Invoke-Check([string]$name, [string]$command, [string]$logName) {
    Write-Host "==> $name" -ForegroundColor Cyan
    $started = Get-Date
    $output = cmd /c "chcp 65001>nul & $command 2>&1"
    $code = $LASTEXITCODE
    $text = (($output | Out-String) -replace "$esc\[[0-9;]*[A-Za-z]", "")
    $text = Hide-LocalPaths $text
    $header = @(
        "# DC-020 evidence: $name",
        "# command:   $command",
        "# started:   $($started.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))",
        "# exit code: $code",
        ""
    )
    Set-Content -Path (Join-Path $dir $logName) -Value ($header + $text) -Encoding utf8
    $status = if ($code -eq 0) { "PASS" } else { "FAIL" }
    $color = if ($code -eq 0) { "Green" } else { "Red" }
    Write-Host "    $status -> docs/evidence/dc020/$logName" -ForegroundColor $color
    $script:checks += [ordered]@{
        name      = $name
        command   = $command
        exit_code = $code
        status    = $status
        log       = "docs/evidence/dc020/$logName"
    }
    return $text
}

function Get-TestCount([string]$text, [string]$what) {
    if ($text -match "Tests\s+[^\r\n]*?\b(\d+) $what") { return [int]$Matches[1] }
    return 0
}

# Which other tickets' evidence folders are clean before the run (see the end of this script).
$guarded = @("docs/evidence/dc001", "docs/evidence/dc011")
$cleanBefore = @($guarded | Where-Object { -not (git status --porcelain -- $_) })

# --- the checks --------------------------------------------------------------
$null    = Invoke-Check "Clean install"                      "npm ci --no-fund"                                                                    "install.log"
$null    = Invoke-Check "Build (all workspaces, incl. web)"  "npm run build"                                                                       "build.log"
$null    = Invoke-Check "Typecheck"                          "npm run typecheck"                                                                   "typecheck.log"
$null    = Invoke-Check "Lint"                               "npm run lint"                                                                        "lint.log"
$full    = Invoke-Check "Full unit test suite"               "npm test"                                                                            "tests.log"
$server  = Invoke-Check "DC-020 server tests (verbose)"      "npx vitest run tests/foundation/transcription.test.ts --reporter=verbose"            "transcription-server.log"
$audio   = Invoke-Check "DC-020 audio + key/log guards"     "npx vitest run tests/foundation/voice-audio.test.ts --reporter=verbose"              "voice-audio.log"
$null    = Invoke-Check "Outcome demonstration"              "node --import tsx docs/evidence/dc020/outcome-demo.ts"                               "outcome-demonstration.log"
$env:VOICE_SCREENSHOT_DIR = "docs/evidence/dc020/screenshots"   # the voice page at 390, 768 and 1440 px
$e2e     = Invoke-Check "End-to-end (Playwright, incl. voice)" "npm run test:e2e"                                                                 "e2e.log"
$null    = Invoke-Check "Contracts and migrations unchanged" "git diff --exit-code origin/main -- packages/contracts db/migrations"                 "contracts-unchanged.log"

function Get-E2eCount([string]$text, [string]$what) {
    if ($text -match "(\d+) $what") { return [int]$Matches[1] }
    return 0
}

# --- summary -----------------------------------------------------------------
$uncommitted = git status --porcelain -- apps/api/src apps/web/src apps/web/vite.config.ts tests .env.example docs/architecture/voice-transcription.md
$allPass = -not ($script:checks | Where-Object { $_.status -ne "PASS" })

$summary = [ordered]@{
    ticket                 = "DC-020"
    title                  = "Voice capture and transcription"
    generated_at           = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    branch                 = (git rev-parse --abbrev-ref HEAD).Trim()
    commit                 = (git rev-parse HEAD).Trim()
    dc020_code_uncommitted = [bool]$uncommitted
    node                   = (node -v).Trim()
    npm                    = (npm -v).Trim()
    os                     = [System.Environment]::OSVersion.VersionString
    openai_key_used        = $false
    live_device_results    = "see docs/evidence/dc020/live-device-checklist.md"
    voice_live_spec        = $(if ($e2e -match "(?m)^\s*-\s+\d+\s+\[[^\]]+\][^\r\n]*voice-live") { "SKIPPED here (no DATABASE_URL): not verified on this machine; runs in the CI e2e step with PostgreSQL" } elseif ($e2e -match "voice-live") { "ran here (see e2e.log)" } else { "not found in e2e.log" })
    results                = [ordered]@{
        server_tests_passed  = Get-TestCount $server "passed"
        server_tests_failed  = Get-TestCount $server "failed"
        audio_tests_passed   = Get-TestCount $audio "passed"
        audio_tests_failed   = Get-TestCount $audio "failed"
        full_suite_passed    = Get-TestCount $full "passed"
        full_suite_failed    = Get-TestCount $full "failed"
        e2e_passed           = Get-E2eCount $e2e "passed"
        e2e_failed           = Get-E2eCount $e2e "failed"
        e2e_skipped          = Get-E2eCount $e2e "skipped"
    }
    checks                 = $script:checks
    overall                = $(if ($allPass) { "PASS" } else { "FAIL" })
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $dir "verification.json") -Encoding utf8

# The test suites of earlier tickets rewrite their own evidence logs. Undo that ONLY for folders that
# had no local changes before this run, so nobody's own work in those folders is ever discarded.
foreach ($folder in $guarded) {
    if ($cleanBefore -contains $folder) {
        if (git status --porcelain -- $folder) { git restore -- $folder; Write-Host "Restored $folder (changed by this run's tests; it was clean before)." }
    } else {
        Write-Host "Left $folder untouched: it already had local changes before this run. Do not commit them with this ticket." -ForegroundColor Yellow
    }
}

Write-Host ""
Write-Host "===== DC-020 EVIDENCE SUMMARY =====" -ForegroundColor Cyan
foreach ($c in $script:checks) {
    $color = if ($c.status -eq "PASS") { "Green" } else { "Red" }
    Write-Host ("{0,-5} {1}" -f $c.status, $c.name) -ForegroundColor $color
}
Write-Host ("Server: {0} passed, {1} failed | audio+guards: {2} passed | full suite: {3} passed, {4} failed | e2e: {5} passed, {6} failed, {7} skipped" -f `
    $summary.results.server_tests_passed, $summary.results.server_tests_failed, $summary.results.audio_tests_passed, `
    $summary.results.full_suite_passed, $summary.results.full_suite_failed, $summary.results.e2e_passed, $summary.results.e2e_failed, $summary.results.e2e_skipped)
Write-Host "Commit: $($summary.commit)"
if ($uncommitted) { Write-Host "WARNING: DC-020 code has uncommitted changes. Commit the code first, then re-run this script." -ForegroundColor Yellow }
Write-Host ("OVERALL: " + $summary.overall) -ForegroundColor $(if ($allPass) { "Green" } else { "Red" })
