# Claude Bridge

Use Claude CLI from Codex for external code review, adversarial review, and rescue-style investigation.

This plugin is for Codex users who want a convenient way to ask the local Claude CLI for an independent pass without leaving the repository they are already working in.

## What You Get

- `$review` for a normal read-only Claude review.
- `$adversarial-review` for a challenge review that pressure-tests the implementation approach, design choices, assumptions, and failure modes.
- `$rescue` for Claude-assisted investigation, debugging, fix planning, or an explicitly requested constrained fix.

## Requirements

- Claude Code CLI available as `claude`. Use [v2.1.354 or later](https://code.claude.com/docs/en/model-config#model-aliases) for Sonnet and Opus 5.6.
- A working Claude CLI login or API configuration.
- Codex with local plugin support.

When you explicitly want executable validation, run the setup diagnostic:

```powershell
node .\scripts\claude-bridge.mjs setup
```

The review skills do not run this diagnostic automatically. A review or investigation request alone is not explicit user intent to validate executables.

## Install

Clone the plugin into your personal Codex plugin folder:

```powershell
mkdir $HOME\plugins -Force
git clone https://github.com/dydtjr1128/claude-bridge.git $HOME\plugins\claude-bridge
```

Add it to your personal Codex marketplace at `~/.agents/plugins/marketplace.json`. If you already have a personal marketplace file, add this object to its `plugins` array:

```json
{
  "name": "claude-bridge",
  "source": {
    "source": "local",
    "path": "./plugins/claude-bridge"
  },
  "policy": {
    "installation": "AVAILABLE",
    "authentication": "ON_INSTALL"
  },
  "category": "Productivity"
}
```

If you do not have a personal marketplace file yet, create one:

```json
{
  "name": "personal",
  "interface": {
    "displayName": "Personal"
  },
  "plugins": [
    {
      "name": "claude-bridge",
      "source": {
        "source": "local",
        "path": "./plugins/claude-bridge"
      },
      "policy": {
        "installation": "AVAILABLE",
        "authentication": "ON_INSTALL"
      },
      "category": "Productivity"
    }
  ]
}
```

Install the plugin:

```powershell
codex plugin add claude-bridge@personal
```

Then start a new Codex thread so the plugin skills are loaded.

Run the setup check:

```powershell
node $HOME\plugins\claude-bridge\scripts\claude-bridge.mjs setup
```

The setup check verifies that the local Claude CLI is installed, authenticated enough for print mode, and able to answer with `OK`.

After installation, Codex should expose these skills:

```text
$review
$adversarial-review
$rescue
```

One simple first run is:

```text
Use $review to ask Claude to review my local changes.
```

## Usage

Claude Bridge includes a small companion script inspired by the helper-runtime pattern in `openai/codex-plugin-cc`.

```powershell
node .\scripts\claude-bridge.mjs setup
node .\scripts\claude-bridge.mjs review --scope "all current uncommitted changes, including staged, unstaged, and untracked files"
node .\scripts\claude-bridge.mjs adversarial-review --scope "all current uncommitted changes, including staged, unstaged, and untracked files"
node .\scripts\claude-bridge.mjs rescue --scope "the failing parser test"
```

The skills prefer this helper because it normalizes model names, stores prompts/logs/results, and keeps the reviewer prompt consistent. Review-oriented commands accept `--timeout <duration>` using `ms`, `s`, `m`, or combined values such as `15m0s`. The default hard timeout is `15m0s`, `45m0s` for model names containing `opus`, or `60m0s` for model names containing `fable`.

### `$review`

Runs a normal read-only Claude review against the current scope.

Use it when you want:

- a second-pass review of local changes;
- a sanity check before shipping;
- another model's view on Codex review findings;
- a mostly routine review where Sonnet 5.6 is sufficient.

Example prompts:

```text
Use $review to ask Claude to review my local changes.
Use $review to compare Claude's review against the current Codex findings.
Use $review to review this branch against main.
```

This skill is review-only. It tells Claude not to edit files.

### `$adversarial-review`

Runs a challenge review that is meant to question the approach, not just find ordinary implementation defects.

Use it when you want Claude to pressure-test:

- architecture and design choices;
- hidden assumptions and tradeoffs;
- auth, data loss, rollback, race conditions, or reliability risks;
- whether a simpler or safer approach should have been chosen.

Example prompts:

```text
Use $adversarial-review to challenge this caching design.
Use $adversarial-review to look for race conditions and rollback risks.
Use $adversarial-review with xhigh effort to challenge this rollout plan.
```

Adversarial review defaults to Opus 5.6 with `high` effort and a 45-minute limit. An explicit `--model` overrides the default.

### `$rescue`

Asks Claude for a rescue-style pass: investigation, diagnosis, root-cause analysis, or a follow-up fix plan.

Use it when you want Claude to:

- investigate a failing test or bug;
- explain a confusing failure;
- propose the smallest safe fix;
- try a constrained patch only when you explicitly ask for a fix.

Example prompts:

```text
Use $rescue to ask Claude why this test is failing.
Use $rescue to get a fix plan for this regression.
Use $rescue to ask Claude to try a constrained fix for the failing parser test.
```

If you do not explicitly ask for a fix, `$rescue` should keep Claude in investigation and planning mode.

To allow more time for one review, use `node .\scripts\claude-bridge.mjs review --model sonnet --timeout 90m0s`. This duration reaches both the process hard limit and the provider prompt. It changes the time budget for one attempt, without authorizing retries or additional execution.

## Model Selection

| Claude Bridge selection | Model |
| --- | --- |
| `review`, `rescue`, `setup`, `sonnet`, `sonnet5.6` | Sonnet 5.6 (`claude-sonnet-5-6`) |
| `adversarial-review` | Opus 5.6 (`claude-opus-5-6`) with `high` effort |
| Explicit `--deep` on any review or rescue | Opus 5.6 (`claude-opus-5-6`) with `xhigh` effort |
| Explicit `fable`, `fable5.2` | Fable 5.2 (`claude-fable-5-2`) |
| Explicit `haiku5.5` | Haiku 5.5 (`claude-haiku-5-5`) |

Use `--model` with an alias or a full [Anthropic model ID](https://platform.claude.com/docs/en/models/overview). Versioned choices such as `sonnet5.5`, `opus5.5`, `fable5.1`, `sonnet5`, `opus5`, `fable5` and `opus4.8` stay pinned. The bridge passes `haiku` and unknown IDs through to Claude Code.

Claude Code's [model aliases](https://code.claude.com/docs/en/model-config#model-aliases) can resolve to different versions depending on the account and provider. Use `--model cli:sonnet`, `cli:opus`, `cli:fable` or `cli:haiku` to let Claude Code resolve that family for one run. For example, `--model opus` requests Opus 5.6, `--model "Claude Opus 5.5"` pins 5.5 and `--model cli:opus` forwards `opus`. All three keep the 45-minute Opus timeout. The bridge never retries with a different version.

Other explicit version shortcuts include `opus4.7`, `opus4.6`, `haiku4.5`, `mythos5.2` and `mythos5.1`. Check model access for your account before selecting a restricted model.

Use `--effort` with `low`, `medium`, `high`, `xhigh` or `max` to override the [reasoning effort](https://code.claude.com/docs/en/model-config#adjust-effort-level) for one run. The bridge checks `--effort` first, then `--deep`, then the command default. For example, `adversarial-review --deep` uses `xhigh` with the same 45-minute Opus timeout. Ordinary review and rescue leave effort to Claude Code unless you pass `--deep` or `--effort`. Choosing `--model opus` or `--model opus5.6` by itself changes only the model. The `CLAUDE_CODE_EFFORT_LEVEL` environment variable takes precedence in Claude Code, and organizational limits can cap the level.

Standard models use a 15-minute timeout, Opus uses 45 minutes, and Fable uses 60 minutes. An explicit `--timeout` replaces the default and can be shorter or longer.

Default model policy:

- Use `claude-sonnet-5-6` by default for ordinary reviews, investigations and fix planning.
- Use `claude-opus-5-6` for adversarial reviews by default. Other commands require an explicit request for Opus or `--deep`.
- Do not add reviewers, retry, or switch models automatically after a failed or incomplete pass.

Setup uses one two-minute deadline across the version and smoke probes; `--timeout` overrides it. A failed version probe or exhausted budget skips the smoke request. Unknown options and conflicting `--model` / `--deep` are rejected before execution.

For an explicitly requested rescue fix, pass `rescue --allow-edits`. This adds and permits only the built-in `Edit` and `Write` tools; review commands reject the flag. Shell writes and program execution remain outside this option.

## Safety Rules

Claude Bridge treats Claude output as advisory. Codex should verify findings locally before acting on them.

Review and adversarial-review runs are read-only. All three modes use the same bounded execution contract:

The helper runs Claude Code with safe mode, no MCP configuration, slash commands disabled, Chrome disabled, built-in tools limited by default to `Read`, `Glob`, `Grep`, and `Bash`, and `dontAsk` permission mode.

Do not execute project code or validation commands unless the user explicitly and directly requests that execution. This includes tests, builds, package managers, scripts, servers, applications, CI, deployment, release, and workflow automation. A review or investigation request alone is not permission to execute them.
Read-only repository inspection commands required to obtain the requested scope are allowed, including `git diff`, `git status`, `git show`, `git log`, `git blame`, and `git ls-files`. Shell commands must not be used for any other purpose or modify files, the index, refs, configuration, or other repository state.
Complete one bounded pass within the helper-selected timeout, including any explicit `--timeout` override.
Do not retry, add reviewers, expand the scope, or switch to a deeper model automatically.
If the available time or evidence is insufficient, return the supported findings and state the remaining gap.

Local verification is limited to static file and line inspection. Executable validation, `--deep`, effort overrides, retries and fixes each require explicit user intent.

## Output Handling

The helper captures Claude output to files under:

```text
.codex/claude-bridge/
```

Claude JSON output should be read from the `result` field. Logs should be inspected only for failures.

Machine-readable helper results include `timeout` and `timedOut` metadata. A timed-out run preserves any partial provider output, returns failure, and is not retried automatically.

## Relationship To Codex Plugin CC

Claude Bridge is inspired by the workflow shape of `openai/codex-plugin-cc`, but it goes in the opposite direction:

- `codex-plugin-cc` lets Claude Code users delegate work to Codex.
- Claude Bridge lets Codex users ask the local Claude CLI for review, adversarial review, and rescue passes.

## Repository Layout

```text
.codex-plugin/
  plugin.json
skills/
  review/
  adversarial-review/
  rescue/
prompts/
  review.md
  adversarial-review.md
  rescue.md
scripts/
  claude-bridge.mjs
```

## License

Licensed under the Apache License, Version 2.0. See `LICENSE` for the full terms.
