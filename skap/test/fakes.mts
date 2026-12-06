import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import express from "express";
import type { RunOptions } from "../../shared/agent-files.ts";

/**
 * What the unit tests run skap's server half and its runtime against: a portal that keeps what the half tells it and
 * asks of it, a chat's pi that keeps its handlers, and commands (npm, Playwright, apt, dpkg-deb, skap itself) that
 * do what the install needs of them without the network.
 */

/** A temporary folder, removed when the tests end. */
export function scratch(prefix = "skap-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A data folder as the portal lays it out: the package's own folder in `<data>/extension-data`, and `<data>/bin`. */
export function dataLayout(name = "%40pithagoras%2Fskap") {
  const data = scratch("skap-data-");
  const dataDir = path.join(data, "extension-data", name);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  return { data, dataDir, bin: path.join(data, "bin") };
}

/** Playwright's table as its bundle has it, for the systems the tests name. */
export const BUNDLE = `
  const deps = {
    "debian12-x64": {
      tools: [
        "xvfb"
      ],
      chromium: [
        "libasound2",
        "libnss3",
        "libgbm1"
      ],
      firefox: [
        "libgtk-3-0"
      ]
    },
    "ubuntu24.04-x64": {
      chromium: [
        "libasound2t64"
      ]
    }
  };
`;

export const OS_RELEASE = 'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"\nID=debian\n';

/** One command the install ran, as it was asked. */
export interface Ran {
  argv: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

/**
 * Commands as the install runs them, each doing what the real one leaves behind: npm a package with its version, its
 * guide and its playwright-core; Playwright's install a browser folder; apt the .deb files; dpkg-deb a library.
 * `fail` names a command (its first word, or its first two) that fails instead.
 */
export function fakeCommands(options: { fail?: string; skap?: string; playwright?: string } = {}) {
  const ran: Ran[] = [];
  const exec = async (argv: string[], run: RunOptions = {}): Promise<void> => {
    ran.push({ argv, env: run.env, cwd: run.cwd });
    const name = path.basename(argv[0]);
    if (options.fail && (options.fail === name || options.fail === `${name} ${argv[1]}`)) {
      run.line?.(`${options.fail}: something went wrong`);
      throw new Error(`${name} exited with 1:\n${options.fail}: something went wrong`);
    }
    if (name === "npm") {
      const prefix = argv[argv.indexOf("--prefix") + 1];
      const modules = path.join(prefix, "node_modules");
      const pkg = (dir: string, json: Record<string, unknown>) => {
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "package.json"), JSON.stringify(json));
      };
      pkg(path.join(modules, "skap"), { name: "skap", version: options.skap ?? "0.1.0" });
      mkdirSync(path.join(modules, "skap", "bin"), { recursive: true });
      writeFileSync(path.join(modules, "skap", "bin", "skap.js"), "");
      mkdirSync(path.join(modules, "skap", "templates"), { recursive: true });
      writeFileSync(path.join(modules, "skap", "templates", "AGENTS.md"), "## 3D assets (skap)\n\nAssets are `<name>.asset.js` files.\n");
      const core = path.join(modules, "playwright-core");
      pkg(core, { name: "playwright-core", version: options.playwright ?? "1.65.2" });
      writeFileSync(path.join(core, "browsers.json"), JSON.stringify({ browsers: [{ name: "chromium", revision: "1255" }, { name: "chromium-headless-shell", revision: "1255" }] }));
      mkdirSync(path.join(core, "lib"), { recursive: true });
      writeFileSync(path.join(core, "lib", "coreBundle.js"), BUNDLE);
      run.line?.("added 140 packages in 12s");
    } else if (name === "node" && argv[2] === "install") {
      const browsers = run.env?.PLAYWRIGHT_BROWSERS_PATH;
      if (!browsers) throw new Error("no PLAYWRIGHT_BROWSERS_PATH");
      mkdirSync(path.join(browsers, "chromium_headless_shell-1255"), { recursive: true });
    } else if (name === "apt-get" && argv[1] === "install") {
      const cache = argv.find((a) => a.startsWith("Dir::Cache="))!.slice("Dir::Cache=".length);
      for (const deb of ["libnss3_3.87_amd64.deb", "fonts-liberation_1.07_all.deb"]) writeFileSync(path.join(cache, "archives", deb), "");
    } else if (name === "dpkg-deb") {
      const into = argv[3];
      mkdirSync(path.join(into, "usr", "lib", "x86_64-linux-gnu"), { recursive: true });
      writeFileSync(path.join(into, "usr", "lib", "x86_64-linux-gnu", `${path.basename(argv[2])}.so`), "");
    }
  };
  return { exec, ran, names: () => ran.map((r) => [path.basename(r.argv[0]), r.argv[1]].join(" ")) };
}

/** A chat's pi, as far as the half uses it: its handlers, which pi asks for what it discovers. */
export function fakePi() {
  const handlers = new Map<string, ((...args: any[]) => any)[]>();
  const pi = { on: (event: string, handler: (...args: any[]) => any) => void handlers.set(event, [...(handlers.get(event) ?? []), handler]) };
  return { pi, fire: async (event: string) => Promise.all((handlers.get(event) ?? []).map((h) => h({}, {}))) };
}

/** A portal as far as skap's half uses it, with the person behind each request given by `person`. */
export function fakePortal(dataDir: string, options: { executor?: string } = {}) {
  const router = express.Router();
  const factories: ((pi: any, chat: any) => void)[] = [];
  const logs: string[] = [];
  let provided: ((consumer: { name: string }) => unknown) | undefined;
  let reloads = 0;
  let person: { id: string; name: string; role: string } | undefined = { id: "p", name: "Pat", role: "primary" };
  const portal = {
    version: 1,
    extension: "@pithagoras/skap",
    executor: options.executor ?? "host",
    log: (text: string) => void logs.push(text),
    router,
    http: { json: express.json, person: () => person },
    dataDir: () => dataDir,
    provide: (factory: (consumer: { name: string }) => unknown) => void (provided = factory),
    chats: {
      extend: (factory: (pi: any, chat: any) => void) => void factories.push(factory),
      reload: async () => {
        reloads++;
        return { reloaded: 0, waiting: 0 };
      },
    },
  };
  return {
    portal,
    logs,
    reloads: () => reloads,
    provided: (name: string) => provided?.({ name }),
    setPerson: (p: typeof person) => void (person = p),
    /** A chat's pi as `chats.extend` makes it, with what the half's factories registered. */
    loadChat: () => {
      const made = fakePi();
      for (const factory of factories) factory(made.pi, { id: "c1", title: "chat", workspace: "/workspaces/game" });
      return made;
    },
  };
}
