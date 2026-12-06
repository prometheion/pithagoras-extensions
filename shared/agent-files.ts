import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Files an extension installs for the agents to read and run (a command line tool, its browser, the skill that teaches
 * it), and the commands it puts on their PATH. Shared by skap and draum.
 *
 * The portal gives an extension no such place yet: its packages are under the portal's HOME, which the sandbox closes to
 * agents, and its own folder (`dataDir()`) is the portal's alone. So the files go in `<data>/agent-files/<package>`,
 * beside `<data>/extension-data`, named as the portal names the package's own folder. No sandbox rule names that
 * folder, so it keeps the permissions it is given (0755, files 0644 and 0755), and the agents read it as the system's
 * own files. Only the portal's own processes write it.
 *
 * A command goes in the portal's BIN_DIR (`/data/bin` in the image), which is on PATH for pi and every agent and which
 * the sandbox lets them run and not change. Nothing of the portal's manages what is there, so each command carries the
 * package's mark and is only ever replaced or removed by that package.
 */

/** Where the portal keeps its data: two folders above the package's own (`<data>/extension-data/<package>`). */
const dataRoot = (dataDir: string) => path.dirname(path.dirname(dataDir));

/** The package's folder for the agents' files, as `dataDir()` names its own one: `<data>/agent-files/<package>`. */
export function agentFolder(dataDir: string): string {
  return path.join(dataRoot(dataDir), "agent-files", path.basename(dataDir));
}

/** The portal's folder of commands on PATH, as the portal finds it: BIN_DIR, else `<data>/bin`. */
export function binDir(dataDir: string, env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.BIN_DIR || path.join(dataRoot(dataDir), "bin"));
}

/** Makes `dir` and every folder above it up to `top`, each readable and passable by everyone, whatever the umask. */
export function openFolder(dir: string, top: string): void {
  mkdirSync(dir, { recursive: true });
  for (let at = dir; at.startsWith(top); at = path.dirname(at)) chmodSync(at, 0o755);
}

/** A text as one word of a POSIX shell, in single quotes. */
export const shellWord = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** Writes `file` whole, through a file beside it, with `mode` whatever the umask. */
export function writeWhole(file: string, text: string, mode: number): void {
  writeFileSync(`${file}.tmp`, text, { mode });
  chmodSync(`${file}.tmp`, mode);
  renameSync(`${file}.tmp`, file);
}

/** The first line of a command a package put in BIN_DIR: the only ones it replaces or removes. */
export const commandMark = (pkg: string) => `# pithagoras extension command: ${pkg}`;

/** Whose command `file` is, by its mark; nothing for a file that has none, or is not there. */
export function commandOwner(file: string): string | undefined {
  try {
    return /^# pithagoras extension command: (\S+)$/m.exec(readFileSync(file, "utf8").split("\n").slice(0, 3).join("\n"))?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Puts `name` on PATH (in `bin`): a script that runs `target` with its arguments, and says what to do while `target` is
 * not there (an install under way, or removed). Refuses a name another package or the person has there already.
 */
export function putCommand(options: { bin: string; name: string; target: string; pkg: string; notReady: string }): string {
  const file = path.join(options.bin, options.name);
  const owner = commandOwner(file);
  if (existsSync(file) && owner !== options.pkg) {
    throw new Error(owner ? `${file} is a command of ${owner}: remove that extension's first.` : `${file} is there already and is not this extension's: move it away first.`);
  }
  mkdirSync(options.bin, { recursive: true });
  const target = shellWord(options.target);
  writeWhole(
    file,
    `#!/bin/sh\n${commandMark(options.pkg)}\nif [ ! -x ${target} ]; then\n  echo ${shellWord(options.notReady)} >&2\n  exit 127\nfi\nexec ${target} "$@"\n`,
    0o755,
  );
  return file;
}

/** Takes `name` off PATH, if it is this package's. */
export function removeCommand(options: { bin: string; name: string; pkg: string }): void {
  const file = path.join(options.bin, options.name);
  if (commandOwner(file) === options.pkg) rmSync(file, { force: true });
}

/**
 * A script in the agents' folder that runs a tool with what it needs in its environment (the headless shell's
 * libraries, its fonts, where its browser is), so that it runs the same for an agent, the person in a terminal and the
 * portal.
 */
export function writeLauncher(file: string, env: Record<string, string>, argv: string[]): void {
  const lines = Object.entries(env).map(([key, value]) =>
    // A library path keeps what the caller had after it: a tool it runs may need it.
    key === "LD_LIBRARY_PATH" ? `export ${key}=${shellWord(value)}"\${${key}:+:\$${key}}"` : `export ${key}=${shellWord(value)}`,
  );
  mkdirSync(path.dirname(file), { recursive: true });
  writeWhole(file, `#!/bin/sh\n${lines.join("\n")}\nexec ${argv.map(shellWord).join(" ")} "$@"\n`, 0o755);
}

/** What `run` is given: where, with what, and where each line it prints goes. */
export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** Each line it prints, its output and its errors alike. */
  line?: (text: string) => void;
  signal?: AbortSignal;
}

/** How many of the last lines a failure is said with. */
const TAIL = 15;

/**
 * Runs `argv` with umask 022, so what it writes is readable by everyone (the agents), and settles once it has ended:
 * rejected with its last lines when it fails, or when `signal` aborts it (it is ended then, with what it started in
 * its group).
 */
export function run(argv: string[], options: RunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new Error("Stopped"));
    const child = spawn("sh", ["-c", 'umask 022 && exec "$@"', "sh", ...argv], { cwd: options.cwd, env: options.env ?? process.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const last: string[] = [];
    const heard = (chunk: Buffer, rest: { text: string }) => {
      rest.text += chunk.toString("utf8");
      const lines = rest.text.split(/\r?\n|\r/);
      rest.text = lines.pop() ?? "";
      for (const line of lines) said(line);
    };
    const said = (line: string) => {
      if (!line.trim()) return;
      last.push(line);
      if (last.length > TAIL) last.shift();
      options.line?.(line);
    };
    const out = { text: "" };
    const err = { text: "" };
    child.stdout.on("data", (chunk: Buffer) => heard(chunk, out));
    child.stderr.on("data", (chunk: Buffer) => heard(chunk, err));
    const abort = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // Gone already.
      }
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    child.on("error", (e) => {
      options.signal?.removeEventListener("abort", abort);
      reject(e);
    });
    child.on("close", (code, signal) => {
      options.signal?.removeEventListener("abort", abort);
      said(out.text);
      said(err.text);
      if (options.signal?.aborted) return reject(new Error("Stopped"));
      if (code === 0) return resolve();
      const how = signal ? `ended by ${signal}` : `exited with ${code}`;
      reject(new Error(`${path.basename(argv[0])} ${how}${last.length ? `:\n${last.join("\n")}` : ""}`));
    });
  });
}

/**
 * Installs npm packages (`specs`: names with exact versions, or tarballs) into `prefix`, as they are published: no
 * devDependencies and no install scripts. npm's cache and logs go in `cache`, a folder of the portal's own.
 */
export function npmInstall(specs: string[], prefix: string, cache: string, options: RunOptions = {}, exec: typeof run = run): Promise<void> {
  const env = { ...(options.env ?? process.env), npm_config_update_notifier: "false", npm_config_fund: "false", npm_config_audit: "false" };
  return exec(["npm", "install", "--prefix", prefix, "--omit=dev", "--ignore-scripts", "--no-package-lock", "--cache", cache, ...specs], { ...options, env });
}

/** The version in a package.json, or nothing where there is none to read. */
export function versionAt(packageDir: string): string | undefined {
  try {
    return JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8")).version;
  } catch {
    return undefined;
  }
}
