/**
 * An empty home directory for one command: `cli.home: isolated` on a
 * candidate, `home: isolated` on a command check.
 *
 * A command run on the host inherits the host's HOME, and with it every
 * personal setting a tool finds there: `~/.agents/skills`, `~/.codex`, the
 * git identity, shell rc files. An agent harness that lists "installed
 * skills" then offers the person's own skills to the candidate, writes them
 * into its project file, and nobody else can reproduce the trial
 * (agb-synth smoke, 2026-12-14).
 *
 * Isolated, the command gets a fresh HOME and none of the variables that
 * point back into the host's (tool config overrides, the XDG dirs, what
 * pnpm/npm export about the script that started agenteval, which names the
 * workspace). Three things are kept, because they hold no personal setting
 * and rebuilding them per trial would cost a download each time: the
 * Playwright browsers, the pnpm store and npm's cache. Docker's client
 * config is kept too, or `docker compose` cannot find the daemon on a
 * Docker Desktop host. A git identity is written so an agent's own commits
 * work.
 *
 * This keeps the person's setup out of the trial; it is not a sandbox. The
 * command can still read any path it names. A container (`cli.image`) is
 * the boundary for that.
 */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type HomeMode = "host" | "isolated";

/** Variables that name a place in the host's home or workspace. */
const HOST_POINTERS = [
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "ZDOTDIR",
  "GIT_CONFIG_GLOBAL",
  "INIT_CWD",
  "OLDPWD",
  "PNPM_SCRIPT_SRC_DIR",
];

const dropped = (key: string): boolean => HOST_POINTERS.includes(key) || /^npm_/i.test(key);

/** Caches worth keeping, by the variable that points a tool at them. */
function keptCaches(hostHome: string): Record<string, string> {
  const darwin = process.platform === "darwin";
  const candidates: Record<string, string> = {
    PLAYWRIGHT_BROWSERS_PATH: darwin
      ? path.join(hostHome, "Library", "Caches", "ms-playwright")
      : path.join(hostHome, ".cache", "ms-playwright"),
    npm_config_store_dir: darwin
      ? path.join(hostHome, "Library", "pnpm", "store")
      : path.join(hostHome, ".local", "share", "pnpm", "store"),
    npm_config_cache: path.join(hostHome, ".npm"),
    DOCKER_CONFIG: path.join(hostHome, ".docker"),
  };
  return Object.fromEntries(Object.entries(candidates).filter(([, dir]) => existsSync(dir)));
}

/**
 * The environment for one command with its own empty HOME, and how to
 * remove that HOME afterwards. A cache the caller's environment already
 * points somewhere is left where it points.
 */
export async function isolatedHome(
  base: NodeJS.ProcessEnv,
): Promise<{ env: NodeJS.ProcessEnv; home: string; cleanup: () => Promise<void> }> {
  const hostHome = base.HOME ?? os.homedir();
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "agenteval-home-"));
  await fs.writeFile(path.join(home, ".gitconfig"), "[user]\n\tname = agenteval\n\temail = eval@localhost\n", "utf-8");
  const caches = keptCaches(hostHome);
  const kept = Object.fromEntries(
    Object.entries(caches).map(([key, dir]) => [key, base[key] ?? dir]),
  );
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(base).filter(([key]) => !dropped(key))),
    ...kept,
    HOME: home,
  };
  return { env, home, cleanup: () => fs.rm(home, { recursive: true, force: true }) };
}

/** Run `fn` with an isolated home when asked, removing it afterwards. */
export async function withHome<T>(
  mode: HomeMode | undefined,
  base: NodeJS.ProcessEnv,
  fn: (env: NodeJS.ProcessEnv) => Promise<T>,
): Promise<T> {
  if (mode !== "isolated") return fn(base);
  const { env, cleanup } = await isolatedHome(base);
  try {
    return await fn(env);
  } finally {
    await cleanup();
  }
}
