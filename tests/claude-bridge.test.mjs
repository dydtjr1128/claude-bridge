import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT_DIR = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const BRIDGE_SCRIPT = path.join(ROOT_DIR, "scripts", "claude-bridge.mjs");

async function loadBridge() {
  return import(`${pathToFileURL(BRIDGE_SCRIPT).href}?test=unit`);
}

test("parseDuration accepts bounded duration syntax and rejects invalid values", async () => {
  const bridge = await loadBridge();

  assert.equal(bridge.parseDuration("50ms"), 50);
  assert.equal(bridge.parseDuration("2s"), 2_000);
  assert.equal(bridge.parseDuration("3m"), 180_000);
  assert.equal(bridge.parseDuration("5m0s"), 300_000);
  assert.equal(bridge.parseDuration("30m0s"), 1_800_000);
  assert.equal(bridge.parseDuration("45m0s"), 2_700_000);
  assert.equal(bridge.parseDuration("60m0s"), 3_600_000);

  for (const value of ["0ms", "-1s", "1", "5mwat", "1s1s", "1s1m", "", "  "]) {
    assert.throws(() => bridge.parseDuration(value), /duration|timeout/i);
  }
});

test("default timeout scales with the selected Claude model", async () => {
  const bridge = await loadBridge();

  assert.equal(bridge.defaultTimeoutForModel("claude-sonnet-5-6"), "15m0s");
  assert.equal(bridge.defaultTimeoutForModel("claude-opus-5"), "45m0s");
  assert.equal(bridge.defaultTimeoutForModel("claude-opus-4-8"), "45m0s");
  assert.equal(bridge.defaultTimeoutForModel("team-fable-reviewer"), "60m0s");
});

test("explicit legacy Opus aliases stay pinned while deep selects Opus 5.6", async () => {
  const bridge = await loadBridge();

  for (const model of ["opus5", "opus-5", "opus 5", "claude-opus-5"]) {
    assert.equal(bridge.normalizeModel(model, "review", false), "claude-opus-5", model);
  }
  assert.equal(bridge.normalizeModel(undefined, "review", true), "claude-opus-5-6");
  for (const model of ["opus4.8", "opus 4.8", "claude-opus-4-8", "CLAUDE-OPUS-4-8"]) {
    assert.equal(bridge.normalizeModel(model, "review", false), "claude-opus-4-8", model);
  }
});

test("Claude defaults to Opus 5.6 for adversarial review and Sonnet 5.6 for review and rescue", async () => {
  const bridge = await loadBridge();

  assert.equal(bridge.normalizeModel(undefined, "review", false), "claude-sonnet-5-6");
  assert.equal(bridge.normalizeModel(undefined, "adversarial-review", false), "claude-opus-5-6");
  assert.equal(bridge.normalizeModel("sonnet", "adversarial-review", false), "claude-sonnet-5-6");
  assert.equal(bridge.normalizeModel(undefined, "rescue", false), "claude-sonnet-5-6");
});

test("default review scope covers all uncommitted work", async () => {
  const bridge = await loadBridge();

  assert.equal(
    bridge.DEFAULT_REVIEW_SCOPE,
    "all current uncommitted changes in this repository, including staged, unstaged, and untracked files"
  );
});

test("run passes a hard timeout to an injected provider", async () => {
  const bridge = await loadBridge();
  let invocation;
  const fakeSpawn = (command, args, options) => {
    invocation = { command, args, options };
    return { status: 0, stdout: '{"result":"review complete"}', stderr: "" };
  };

  const result = bridge.run("claude", ["-p", "review"], {
    cwd: ROOT_DIR,
    timeoutMs: 50,
    spawn: fakeSpawn
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /review complete/);
  assert.equal(invocation.command, "claude");
  assert.equal(invocation.options.timeout, 50);
});

test("commandReport preserves provider failure and timeout metadata", async () => {
  const bridge = await loadBridge();
  const failure = bridge.run("claude", [], {
    spawn: () => ({ status: 7, stdout: "", stderr: "provider failed" })
  });
  const failureReport = bridge.commandReport(failure);

  assert.equal(failureReport.status, 7);
  assert.match(failureReport.stderr + failureReport.stdout, /failed|7/i);
  assert.equal(failureReport.timedOut, false);

  const timeoutError = Object.assign(new Error("provider timed out"), { code: "ETIMEDOUT" });
  const timedOut = bridge.run("claude", [], {
    timeoutMs: 50,
    spawn: () => ({
      status: null,
      stdout: "partial review",
      stderr: "",
      error: timeoutError
    })
  });
  const timeoutReport = bridge.commandReport(timedOut);

  assert.equal(timeoutReport.status, null);
  assert.equal(timeoutReport.stdout, "partial review");
  assert.equal(timeoutReport.timedOut, true);
});

test("resolveClaudeOutput preserves truncated raw JSON from a timed-out run", async () => {
  const bridge = await loadBridge();
  const raw = '{"result":"partial review';

  const output = bridge.resolveClaudeOutput(raw, { timedOut: true });

  assert.equal(output.result, raw);
  assert.equal(output.partialOutput, raw);
  assert.equal(output.hasResult, false);
  assert.match(output.parseError, /JSON|position|unterminated|end/i);
});

test("resolveClaudeOutput preserves a timed-out JSON envelope without a result", async () => {
  const bridge = await loadBridge();
  const raw = '{"type":"result","is_error":false}';

  const output = bridge.resolveClaudeOutput(raw, { timedOut: true });

  assert.equal(output.result, "");
  assert.equal(output.partialOutput, raw);
  assert.equal(output.hasResult, false);
  assert.equal(output.parseError, null);
});

test("resolveClaudeOutput requires a nonempty JSON result for completion", async () => {
  const bridge = await loadBridge();

  for (const raw of ["", "not JSON", "{}", '{"result":""}']) {
    const output = bridge.resolveClaudeOutput(raw);
    assert.equal(output.hasResult, false, raw);
  }
});

test("Claude reviews use isolated read-only-oriented arguments", async () => {
  const bridge = await loadBridge();

  assert.equal(bridge.CLAUDE_REVIEW_TOOLS, "Read,Glob,Grep,Bash");
  assert.deepEqual(bridge.buildClaudeArgs("review this diff", {
    model: "claude-sonnet-5-6",
    outputFormat: "json"
  }), [
    "--safe-mode",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-chrome",
    "--tools",
    "Read,Glob,Grep,Bash",
    "--permission-mode",
    "dontAsk",
    "-p",
    "review this diff",
    "--model",
    "claude-sonnet-5-6",
    "--output-format",
    "json",
    "--no-session-persistence"
  ]);
});

const boundedPolicy = [
  "Do not execute project code or validation commands unless the user explicitly and directly requests that execution.",
  "Read-only repository inspection commands required to obtain the requested scope are allowed, including `git diff`, `git status`, `git show`, `git log`, `git blame`, and `git ls-files`.",
  "When the scope is current uncommitted work, include staged, unstaged, and untracked files; enumerate them with read-only Git inspection before reviewing only those changes.",
  "Do not use shell commands for any other purpose, and do not run commands that modify files, the index, refs, configuration, or other repository state.",
  "Do not retry, add reviewers, expand the scope, or switch to a deeper model automatically.",
  "If the available time or evidence is insufficient, return the supported findings and state the remaining gap.",
  "Start with the exact diff or named files in scope and inspect only directly relevant dependencies needed to support a concrete finding.",
  "Do not perform repository-wide discovery, recursively follow references, or pursue speculative context.",
  "Once a finding has enough static evidence, report it; if evidence remains insufficient, state the uncertainty and remaining gap instead of continuing to investigate."
];

function exactSentence(sentence) {
  return new RegExp(sentence.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
}

test("review prompts enforce one bounded non-executing pass", () => {
  for (const name of ["review", "adversarial-review", "rescue"]) {
    const text = readFileSync(path.join(ROOT_DIR, "prompts", `${name}.md`), "utf8");
    for (const sentence of boundedPolicy) {
      assert.match(text, exactSentence(sentence));
    }
    assert.match(text, /selected hard timeout \(\{\{TIMEOUT\}\}\)/i);
    assert.doesNotMatch(text, /lightweight local commands/i);
  }
});

test("skills limit preflight and verification to explicit, static actions", () => {
  for (const name of ["review", "adversarial-review", "rescue"]) {
    const text = readFileSync(path.join(ROOT_DIR, "skills", name, "SKILL.md"), "utf8");
    for (const sentence of boundedPolicy) {
      assert.match(text, exactSentence(sentence));
    }
    assert.match(text, /helper-selected timeout/i);
    assert.match(text, /including any explicit `--timeout` override/);
    assert.match(text, /static file and line inspection/i);
    assert.match(text, /setup/i);
    assert.doesNotMatch(text, /claude -p "Respond with exactly: OK"/);
    assert.doesNotMatch(text, /lightweight local commands/i);
  }

  const readme = readFileSync(path.join(ROOT_DIR, "README.md"), "utf8");
  assert.match(readme, /--timeout <duration>/);
  assert.match(readme, /15m0s/);
  assert.match(readme, /45m0s/);
  assert.match(readme, /60m0s/);
  assert.match(readme, /explicit user intent/i);
});

test("repository declares Apache-2.0 licensing", () => {
  assert.ok(existsSync(path.join(ROOT_DIR, "LICENSE")));
  assert.match(readFileSync(path.join(ROOT_DIR, "LICENSE"), "utf8"), /Apache License[\s\S]*Version 2\.0/);
});


test("previous Claude pins and provider-specific Haiku aliases remain available", async () => {
  const bridge = await loadBridge();
  for (const [alias, expected] of [
    ["sonnet5.5", "claude-sonnet-5-5"], ["claude-sonnet-5-5", "claude-sonnet-5-5"],
    ["opus5.5", "claude-opus-5-5"], ["claude-opus-5-5", "claude-opus-5-5"],
    ["fable5.1", "claude-fable-5-1"], ["claude-fable-5-1", "claude-fable-5-1"],
    ["haiku5.5", "claude-haiku-5-5"], ["haiku", "haiku"], ["haiku9", "haiku9"],
    ["Claude Sonnet 5.6", "claude-sonnet-5-6"], ["Claude Opus 5.5", "claude-opus-5-5"],
    ["Haiku 4.5", "claude-haiku-4-5-20251001"], ["claude-haiku-4-5", "claude-haiku-4-5"],
    ["Opus 4.7", "claude-opus-4-7"], ["Opus 4.6", "claude-opus-4-6"],
    ["Mythos 5.2", "claude-mythos-5-2"], ["Mythos 5.1", "claude-mythos-5-1"],
    ["mythos", "mythos"], ["Claude Opus 5.9", "Claude Opus 5.9"],
    ["cli:haiku", "haiku"], ["cli:custom", "cli:custom"], ["cli:opus5.5", "cli:opus5.5"],
  ]) {
    assert.equal(bridge.normalizeModel(alias, "review", false), expected, alias);
  }
});

test("current aliases select Opus 5.6 and Fable 5.2 without changing legacy or custom IDs", async () => {
  const bridge = await loadBridge();
  for (const value of ["opus", "claude-opus", "opus5.6", "opus-5.6", "opus 5.6", "opus-5-6", "claude-opus-5-6", " OPUS5.6 "]) {
    assert.equal(bridge.normalizeModel(value, "review", false), "claude-opus-5-6", value);
  }
  for (const value of ["fable", "claude-fable", "fable5.2", "fable-5.2", "fable 5.2", "fable-5-2", "claude-fable-5-2", " FABLE5.2 "]) {
    assert.equal(bridge.normalizeModel(value, "rescue", false), "claude-fable-5-2", value);
  }
  for (const [value, expected] of [["opus5.0", "claude-opus-5"], ["fable5", "claude-fable-5"], ["fable5.0", "claude-fable-5"], ["claude-fable-5", "claude-fable-5"], ["team-Fable-reviewer", "team-Fable-reviewer"], ["opus9", "opus9"]]) {
    assert.equal(bridge.normalizeModel(value, "review", false), expected);
  }
  assert.equal(bridge.defaultTimeoutForModel(bridge.normalizeModel("opus", "review", false)), "45m0s");
  assert.equal(bridge.defaultTimeoutForModel(bridge.normalizeModel("fable", "review", false)), "60m0s");
});

test("CLI rejects unknown and conflicting flags and limits edit opt-in to rescue", async () => {
  const bridge = await loadBridge();
  assert.throws(() => bridge.parseArgs(["--timout", "1s"]), /Unknown option/);
  assert.throws(() => bridge.validateCommandOptions("review", { model: "opus", deep: true }), /either/);
  for (const command of ["review", "adversarial-review", "setup"]) {
    assert.throws(() => bridge.validateCommandOptions(command, { "allow-edits": true }), /only valid|not valid/);
  }
  bridge.validateCommandOptions("rescue", { "allow-edits": true });
  assert.throws(() => bridge.validateCommandOptions("setup", { model: "opus" }), /not valid/);
  assert.throws(() => bridge.validateCommandOptions("setup", {}, ["unexpected"]), /positional/);
  assert.deepEqual(bridge.parseArgs(["--", "--literal"]), { options: {}, positionals: ["--literal"] });
  const normal = bridge.buildClaudeArgs("investigate");
  assert.equal(normal[normal.indexOf("--tools") + 1], "Read,Glob,Grep,Bash");
  assert.equal(normal.includes("--allowedTools"), false);
  const edit = bridge.buildClaudeArgs("fix", { allowEdits: true });
  assert.equal(edit[edit.indexOf("--tools") + 1], "Read,Glob,Grep,Bash,Edit,Write");
  assert.equal(edit[edit.indexOf("--allowedTools") + 1], "Edit,Write");
  assert.equal(edit[edit.indexOf("--permission-mode") + 1], "dontAsk");
});

test("setup gives version and smoke one shared deadline", async () => {
  const bridge = await loadBridge();
  let time = 1000;
  const budgets = [];
  const result = bridge.runSetupCheck({ timeout: "100ms" }, {
    now: () => time,
    run: (_command, args, options) => {
      if (args[0] !== "--version") assert.equal(args[args.indexOf("--model") + 1], "claude-sonnet-5-6");
      budgets.push(options.timeoutMs);
      time += 30;
      return { status: 0, stdout: args[0] === "--version" ? "version" : "OK", stderr: "" };
    }
  });
  assert.equal(result.ready, true);
  assert.equal(result.model, "claude-sonnet-5-6");
  assert.deepEqual(budgets, [100, 70]);
});

test("setup skips smoke after failed version or exhausted budget", async () => {
  const bridge = await loadBridge();
  for (const mode of ["failure", "deadline", "spawn-error"]) {
    let time = 1000;
    let calls = 0;
    const result = bridge.runSetupCheck({ timeout: "100ms" }, {
      now: () => time,
      run: () => {
        calls += 1;
        if (mode === "deadline") time += 100;
        return { status: mode === "failure" ? 1 : 0, stdout: "", stderr: "", error: mode === "spawn-error" ? new Error("missing") : undefined };
      }
    });
    assert.equal(result.ready, false, mode);
    assert.equal(result.smoke.skipped, true, mode);
    assert.equal(calls, 1, mode);
  }
});


test("rescue CLI renders edit policy only for explicit opt-in", () => {
  for (const allowEdits of [false, true]) {
    const args = [BRIDGE_SCRIPT, "rescue", "--dry-run", "--json", "--model", "fable"];
    if (allowEdits) args.push("--allow-edits");
    const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.model, "claude-fable-5-2");
    assert.equal(payload.timeout, "60m0s");
    assert.doesNotMatch(payload.prompt, /\{\{[A-Z_]+\}\}/);
    assert.match(payload.prompt, allowEdits ? /Use Edit and Write only within/ : /Do not edit files\. This run is investigation/);
  }
  const denied = spawnSync(process.execPath, [BRIDGE_SCRIPT, "review", "--dry-run", "--allow-edits"], { encoding: "utf8", timeout: 10000 });
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /only valid for rescue/);
});


test("Sonnet 5.6 aliases do not change explicitly pinned Sonnet 5 requests", async () => {
  const bridge = await loadBridge();
  for (const value of ["sonnet", "claude-sonnet", "sonnet5.6", "sonnet-5.6", "sonnet 5.6", "sonnet-5-6", "claude-sonnet-5-6", " SONNET5.6 "]) {
    assert.equal(bridge.normalizeModel(value, "review", false), "claude-sonnet-5-6", value);
  }
  for (const value of ["sonnet5", "sonnet-5", "sonnet 5", "sonnet5.0", "claude-sonnet-5"]) {
    assert.equal(bridge.normalizeModel(value, "review", false), "claude-sonnet-5", value);
  }
});

test("Claude arguments forward only the selected effort level", async () => {
  const bridge = await loadBridge();
  for (const effort of ["low", "medium", "high", "xhigh", "max"]) {
    const { options } = bridge.parseArgs(["--effort", effort]);
    bridge.validateCommandOptions("adversarial-review", options);
    const args = bridge.buildClaudeArgs("check", options);
    assert.equal(args[args.indexOf("--effort") + 1], effort);
  }
  assert.equal(bridge.buildClaudeArgs("check").includes("--effort"), false);
  assert.throws(() => bridge.parseArgs(["--effort"]), /Missing value/);
  assert.throws(() => bridge.validateCommandOptions("setup", { effort: "low" }), /not valid/);
  assert.throws(() => bridge.validateCommandOptions("review", { effort: "ultracode" }), /Invalid --effort/);
});

test("Claude effort overrides take precedence over deep and adversarial defaults", () => {
  const dryRun = (command, ...flags) => spawnSync(process.execPath, [
    BRIDGE_SCRIPT, command, "--dry-run", "--json", ...flags,
  ], { encoding: "utf8", timeout: 10000 });
  for (const [command, flags, model, timeout, effort] of [
    ["review", [], "claude-sonnet-5-6", "15m0s", undefined],
    ["rescue", [], "claude-sonnet-5-6", "15m0s", undefined],
    ["review", ["--model", "opus"], "claude-opus-5-6", "45m0s", undefined],
    ["review", ["--model", "cli:opus"], "opus", "45m0s", undefined],
    ["rescue", ["--model", "cli:fable"], "fable", "60m0s", undefined],
    ["adversarial-review", ["--model", "cli:sonnet"], "sonnet", "15m0s", "high"],
    ["review", ["--deep"], "claude-opus-5-6", "45m0s", "xhigh"],
    ["rescue", ["--deep"], "claude-opus-5-6", "45m0s", "xhigh"],
    ["adversarial-review", [], "claude-opus-5-6", "45m0s", "high"],
    ["adversarial-review", ["--deep"], "claude-opus-5-6", "45m0s", "xhigh"],
    ["adversarial-review", ["--model", "sonnet"], "claude-sonnet-5-6", "15m0s", "high"],
    ["adversarial-review", ["--effort", "low"], "claude-opus-5-6", "45m0s", "low"],
    ["adversarial-review", ["--deep", "--effort", "max", "--timeout", "8m"], "claude-opus-5-6", "8m", "max"],
  ]) {
    const result = dryRun(command, ...flags);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.model, model);
    assert.equal(payload.effort, effort);
    assert.equal(payload.timeout, timeout);
    assert.ok(payload.prompt.includes(`selected hard timeout (${timeout})`));
  }
  const invalid = dryRun("adversarial-review", "--effort", "typo");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid --effort/);
});

test("selected Claude defaults and shorter or longer overrides reach every mode prompt", () => {
  for (const [command, model, defaultTimeout] of [
    ["review", "sonnet", "15m0s"],
    ["adversarial-review", "opus", "45m0s"],
    ["rescue", "fable", "60m0s"],
  ]) {
    for (const timeout of [undefined, "7m30s", "90m0s"]) {
      const args = [BRIDGE_SCRIPT, command, "--dry-run", "--json", "--model", model];
      if (timeout) args.push("--timeout", timeout);
      const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10000 });
      assert.equal(result.status, 0, result.stderr);
      const payload = JSON.parse(result.stdout);
      assert.equal(payload.timeout, timeout ?? defaultTimeout);
      assert.ok(payload.prompt.includes(`selected hard timeout (${timeout ?? defaultTimeout})`));
      assert.doesNotMatch(payload.prompt, /\{\{TIMEOUT\}\}/);
    }
  }
});
