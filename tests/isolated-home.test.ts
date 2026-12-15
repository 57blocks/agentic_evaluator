/**
 * `cli.home: isolated` and a command check's `home: isolated`: the command
 * sees an empty HOME of its own, none of the variables that point into the
 * host's home or workspace, a git identity, and the caches worth keeping.
 * The home is removed afterwards, and the setting is part of the identity.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isolatedHome } from "../src/isolated-home.js";
import { agentCliAdapter, trialAdapterFields } from "../src/adapters/resolve.js";
import { commandCheckVersion, runCommandCheck } from "../src/check.js";

const NODE = process.execPath;
/** Prints what the command can see of its environment, as JSON. */
const PROBE = [
  "const os = require('os');",
  "const { execFileSync } = require('child_process');",
  "const name = execFileSync('git', ['config', '--global', 'user.name'], { encoding: 'utf8' }).trim();",
  "console.log(JSON.stringify({ home: os.homedir(), codex: process.env.CODEX_HOME ?? null, init: process.env.INIT_CWD ?? null, npmScript: process.env.npm_lifecycle_event ?? null, keep: process.env.KEEP_ME ?? null, git: name }));",
].join(" ");

async function withEnv<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const HOST_VARS = { CODEX_HOME: "/host/.codex", INIT_CWD: "/host/workspace", npm_lifecycle_event: "agenteval", KEEP_ME: "yes" };

test("an isolated home drops host pointers, keeps the rest, and writes a git identity", async () => {
  const fakeHost = await fs.mkdtemp(path.join(os.tmpdir(), "host-home-"));
  await fs.mkdir(path.join(fakeHost, ".npm"));
  const { env, home, cleanup } = await isolatedHome({ HOME: fakeHost, PATH: "/bin", CODEX_HOME: "/x", XDG_CONFIG_HOME: "/y", npm_config_user_agent: "pnpm", KEEP_ME: "yes" });

  assert.equal(env.HOME, home);
  assert.notEqual(home, fakeHost);
  assert.equal(env.PATH, "/bin");
  assert.equal(env.KEEP_ME, "yes");
  assert.equal(env.CODEX_HOME, undefined);
  assert.equal(env.XDG_CONFIG_HOME, undefined);
  assert.equal(env.npm_config_user_agent, undefined);
  assert.equal(env.npm_config_cache, path.join(fakeHost, ".npm"), "a cache that exists on the host is kept");
  assert.equal(env.PLAYWRIGHT_BROWSERS_PATH, undefined, "a cache the host does not have is not invented");
  assert.match(await fs.readFile(path.join(home, ".gitconfig"), "utf-8"), /name = agenteval/);

  await cleanup();
  assert.equal(existsSync(home), false);
  await fs.rm(fakeHost, { recursive: true, force: true });
});

test("a candidate with cli.home: isolated runs in its own empty home, removed afterwards", async () => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "iso-cand-"));
  const r = await withEnv(HOST_VARS, () =>
    agentCliAdapter.execute(
      { stepId: "s", candidateId: "c", inputId: "i", inputText: "go", promptTemplate: "", temperature: 0, timeoutMs: 20_000, cli: { argv: [NODE, "-e", PROBE], home: "isolated" } },
      { workDir, taskRoot: workDir },
    ),
  );
  const seen = JSON.parse(r.text.trim().split("\n").pop() ?? "{}");

  assert.notEqual(seen.home, os.homedir());
  assert.match(path.basename(seen.home), /^agenteval-home-/);
  assert.equal(seen.codex, null);
  assert.equal(seen.init, null);
  assert.equal(seen.npmScript, null);
  assert.equal(seen.keep, "yes");
  assert.equal(seen.git, "agenteval");
  assert.equal(existsSync(seen.home), false, "the home is removed when the command ends");
  await fs.rm(workDir, { recursive: true, force: true });
});

test("without cli.home the candidate keeps the host's home", async () => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "host-cand-"));
  const r = await agentCliAdapter.execute(
    { stepId: "s", candidateId: "c", inputId: "i", inputText: "go", promptTemplate: "", temperature: 0, timeoutMs: 20_000, cli: { argv: [NODE, "-e", "console.log(require('os').homedir())"] } },
    { workDir, taskRoot: workDir },
  );
  assert.equal(r.text.trim(), os.homedir());
  await fs.rm(workDir, { recursive: true, force: true });
});

test("cli.home is part of the trial's identity", () => {
  const def = { id: "c", adapter: "agent-cli" as const, cli: { argv: ["x"] } };
  const host = trialAdapterFields(def, "codegen").adapterConfigSha;
  const isolated = trialAdapterFields({ ...def, cli: { argv: ["x"], home: "isolated" as const } }, "codegen").adapterConfigSha;
  assert.notEqual(host, isolated);
});

test("a command check with home: isolated runs in an empty home, and its version says so", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "iso-check-"));
  const result = await withEnv(HOST_VARS, () =>
    runCommandCheck({
      argv: [NODE, "-e", PROBE],
      versionFiles: [],
      timeoutMs: 20_000,
      files: [],
      output: "",
      input: "",
      meta: { step: "s", candidate: "c", input: "i", trial: 0 },
      workDir: dir,
      taskRoot: process.cwd(),
      home: "isolated",
    }),
  );
  const seen = JSON.parse(result.output.trim().split("\n").pop() ?? "{}");

  assert.equal(result.state, "pass");
  assert.notEqual(seen.home, os.homedir());
  assert.equal(seen.codex, null);
  assert.equal(seen.init, null);
  assert.match(result.version, /\+home-isolated$/);
  assert.notEqual(result.version, await commandCheckVersion([NODE, "-e", PROBE], [], process.cwd()));
  await fs.rm(dir, { recursive: true, force: true });
});
