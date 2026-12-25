---
name: rescue
description: Use when Codex should ask Claude CLI for a rescue-style investigation, second opinion, debugging pass, or explicitly requested follow-up fix. Trigger on requests such as ask Claude to rescue this, have Claude investigate, use Claude to debug, ask Claude for a fix plan, or let Claude try a constrained fix.
---

# Claude Rescue

Use Claude CLI for investigation or follow-up rescue work from Codex. Unlike `review` and `adversarial-review`, this skill can support implementation only when the user explicitly asks for a fix or patch. Otherwise keep Claude in investigation and plan mode.

## Preflight

Do not run automatic executable validation or print-mode smoke tests. Limit local verification to static file and line inspection.

If the user explicitly requests executable validation, `setup` remains available as an explicit diagnostic command:

```powershell
node .\scripts\claude-bridge.mjs setup
```

For an explicitly requested fix, add `--allow-edits` to the helper invocation. This enables and permits built-in `Edit` and `Write`; without it, return investigation findings and a fix plan. The option does not authorize shell writes or program execution.

## Runtime Isolation

The helper runs Claude Code with safe mode, no MCP configuration, slash commands disabled, Chrome disabled, and built-in tools limited by default to `Read`, `Glob`, `Grep`, and `Bash`. It uses `dontAsk` permission mode so unavailable actions fail instead of pausing for approval. Organization-managed policy may still apply.

## Bounded Execution Policy

Do not execute project code or validation commands unless the user explicitly and directly requests that execution. This includes tests, builds, package managers, scripts, servers, applications, CI, deployment, release, and workflow automation. A review or investigation request alone is not permission to execute them.
Read-only repository inspection commands required to obtain the requested scope are allowed, including `git diff`, `git status`, `git show`, `git log`, `git blame`, and `git ls-files`.
When the scope is current uncommitted work, include staged, unstaged, and untracked files; enumerate them with read-only Git inspection before reviewing only those changes.
Do not use shell commands for any other purpose, and do not run commands that modify files, the index, refs, configuration, or other repository state.
Complete one bounded pass within the helper-selected timeout, including any explicit `--timeout` override.
Do not retry, add reviewers, expand the scope, or switch to a deeper model automatically.
If the available time or evidence is insufficient, return the supported findings and state the remaining gap.
Start with the exact diff or named files in scope and inspect only directly relevant dependencies needed to support a concrete finding.
Do not perform repository-wide discovery, recursively follow references, or pursue speculative context.
Once a finding has enough static evidence, report it; if evidence remains insufficient, state the uncertainty and remaining gap instead of continuing to investigate.

Executable validation, Opus, `--deep`, retries, and fixes each require explicit user intent. Do not infer that intent from risk, difficulty, a failed attempt, or a rescue request.

Honor the user's model selection. Use Fable only when explicitly requested. If the user requests `low`, `medium`, `high`, `xhigh` or `max`, pass `--effort <level>` to override the default for this run.

- `sonnet` and `sonnet5.6` select `claude-sonnet-5-6`.
- `opus` and `opus5.6` select `claude-opus-5-6`. `fable` and `fable5.2` select `claude-fable-5-2`.
- `haiku5.5` selects `claude-haiku-5-5`. Pass `haiku` through to Claude Code.
- Preserve explicit versions such as `sonnet5.5`, `opus5.5`, `fable5.1`, `sonnet5`, `opus5`, `fable5` and `opus4.8`. The bridge also recognizes `opus 4.8` and `opsu4.8`.

Only when the user asks Claude Code to choose the version, pass `--model cli:sonnet`, `cli:opus`, `cli:fable` or `cli:haiku` for the requested family. The CLI may resolve a different version from the bridge default. Preserve an explicit version even when it is absent from the CLI list. Never switch models automatically.

## Mode Selection

- Use `claude-sonnet-5-6` by default for investigation, log interpretation, and fix planning.
- For an explicit Opus request, use `--model opus`. Use `--deep` for an explicit deep pass with Opus 5.6 and `xhigh` effort. Without `--deep` or an explicit effort request, leave effort to Claude Code.
- Do not retry, add reviewers, or change models after a failed attempt unless the user directly requests another pass.
- If the user asks only for investigation, return findings and a plan; make a constrained fix only when explicitly requested.

## Investigation Prompt

```text
You are a rescue engineer giving Codex an external second opinion.
Scope: <exact user request and relevant files, logs, or diff>
Do not edit files unless the user explicitly requested a fix.
Do not execute project code or validation commands unless the user explicitly and directly requests that execution. This includes tests, builds, package managers, scripts, servers, applications, CI, deployment, release, and workflow automation. A review or investigation request alone is not permission to execute them.
Read-only repository inspection commands required to obtain the requested scope are allowed, including `git diff`, `git status`, `git show`, `git log`, `git blame`, and `git ls-files`.
Do not use shell commands for any other purpose, and do not run commands that modify files, the index, refs, configuration, or other repository state.
Complete one bounded pass within the helper-selected timeout, including any explicit `--timeout` override.
Do not retry, add reviewers, expand the scope, or switch to a deeper model automatically.
If the available time or evidence is insufficient, return the supported findings and state the remaining gap.
Start with the exact diff or named files in scope and inspect only directly relevant dependencies needed to support a concrete finding.
Do not perform repository-wide discovery, recursively follow references, or pursue speculative context.
Once a finding has enough static evidence, report it; if evidence remains insufficient, state the uncertainty and remaining gap instead of continuing to investigate.
Limit verification to static file and line inspection.
Return actionable findings, likely root cause, and the smallest safe next step.
If proposing a fix, include files and line references.
```

## Preferred Helper

```powershell
node .\scripts\claude-bridge.mjs rescue --scope "<user request and relevant context>"
# Only after an explicit request for a fix:
node .\scripts\claude-bridge.mjs rescue --allow-edits --scope "<authorized fix scope>"
```

If using this skill from its installed plugin cache, resolve the helper relative to this `SKILL.md` as `../../scripts/claude-bridge.mjs`.

The maximum wait is `25m0s` for `review` and `rescue`, or `45m0s` for `adversarial-review` and any run with `--deep`. Use `--timeout <duration>` for an explicit override. Model selection alone keeps the limit for the selected command.

Treat Claude output as advisory. Preserve observed facts, inferences, open questions, and next steps. Verify code claims, command claims, and proposed fixes locally. If Claude was not successfully invoked, report the failure and do not invent a substitute rescue answer.
