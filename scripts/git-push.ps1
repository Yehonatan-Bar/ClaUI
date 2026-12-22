# git-push.ps1 - Add all, commit with session name, and push to remote
# Usage: npm run git:push
#   or:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/git-push.ps1 -Message "your message"

param(
    [string]$Message
)

# NOTE: Do NOT set $ErrorActionPreference = "Stop" here. git writes progress and
# warnings (e.g. "LF will be replaced by CRLF") to stderr even on success; under
# "Stop" that stderr can abort the script on an otherwise-successful (exit 0)
# call. We drive control flow off $LASTEXITCODE instead, and surface real
# failures on STDERR so the VS Code extension can display them (the extension
# reads stderr; anything written to stdout via Write-Host is not shown to the
# user on failure).
$ErrorActionPreference = "Continue"

# Colors for output (stdout - informational only)
function Write-Step($text)  { Write-Host "  -> $text" -ForegroundColor Cyan }
function Write-Ok($text)    { Write-Host "  OK $text" -ForegroundColor Green }

# Failures go to STDERR so the caller surfaces the real reason, then exit non-zero.
function Fail($text) {
    [Console]::Error.WriteLine("git-push failed: $text")
    exit 1
}

# Run git and return its stdout + stderr as plain text ($LASTEXITCODE keeps git's
# exit code). Windows PowerShell 5.1 wraps every stderr line of a native command
# in an ErrorRecord, and Out-String renders those with "NativeCommandError" /
# "At line:..." noise - so each line is converted to its plain text first.
function Invoke-GitCaptured {
    $gitOutputLines = & git @args 2>&1 | ForEach-Object { "$_" }
    return ($gitOutputLines | Out-String).Trim()
}

# 1. Commit local changes, if there are any
$status = git status --porcelain
if ($LASTEXITCODE -ne 0) {
    Fail "git status failed (exit $LASTEXITCODE). Is this a git repository with git on PATH?"
}

$committedNow = $false
if ($status) {
    # Show what will be committed
    Write-Host ""
    Write-Host "Changes to commit:" -ForegroundColor Yellow
    git status --short
    Write-Host ""

    # Get commit message
    if ($Message) {
        $commitMessage = $Message
    } else {
        # Prompt user for session/task name (interactive use only)
        $commitMessage = Read-Host "Enter session/task name for commit message"
        if (-not $commitMessage -or -not $commitMessage.Trim()) {
            Fail "Commit message cannot be empty."
        }
    }

    # Stage all changes (capture output so a real failure is reported, not swallowed)
    Write-Step "Staging all changes..."
    $addOutput = Invoke-GitCaptured add -A
    if ($LASTEXITCODE -ne 0) {
        Fail "git add failed (exit $LASTEXITCODE): $addOutput"
    }
    Write-Ok "All changes staged."

    Write-Step "Committing: $commitMessage"
    $commitOutput = Invoke-GitCaptured commit -m $commitMessage
    if ($LASTEXITCODE -ne 0) {
        Fail "git commit failed (exit $LASTEXITCODE): $commitOutput"
    }
    Write-Ok "Committed. $commitOutput"
    $committedNow = $true
} else {
    Write-Ok "Nothing to commit - working tree clean."
}

# 2. Push - ALWAYS, also when nothing was committed just now. Commits made
# outside this script (the version commit of `vsce publish patch`, or a commit
# whose earlier push failed) must reach the remote too; when there is nothing
# to send, git answers "Everything up-to-date".
# --follow-tags also sends annotated tags (e.g. the v0.1.x release tags of
# `vsce publish`) that point into the pushed history.
$upstreamBranch = git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>$null
if ($LASTEXITCODE -ne 0 -or -not $upstreamBranch) {
    # A branch that was never pushed: publish it to origin and track it.
    $currentBranch = git branch --show-current
    if (-not $currentBranch) {
        Fail "Cannot push: HEAD is detached (not on a branch)."
    }
    Write-Step "Pushing new branch '$currentBranch' to origin..."
    $pushOutput = Invoke-GitCaptured push --follow-tags --set-upstream origin $currentBranch
} else {
    Write-Step "Pushing to remote..."
    $pushOutput = Invoke-GitCaptured push --follow-tags
}
if ($LASTEXITCODE -ne 0) {
    Fail "git push failed (exit $LASTEXITCODE): $pushOutput`nYou may need to pull first or check your git credentials."
}

Write-Host ""
if ($committedNow) {
    Write-Ok "Done! All changes committed and pushed."
} elseif ($pushOutput -match 'Everything up-to-date') {
    Write-Ok "Nothing to push - the remote already has everything."
} else {
    Write-Ok "Done! Pushed commits that were not on the remote yet."
}
if ($pushOutput) { Write-Host $pushOutput }
Write-Host ""
