import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import express from "express";
import type { RunOptions } from "../../shared/agent-files.ts";
import type { InstallState } from "../../shared/installer.ts";
import type { SkapApi } from "../../shared/skap-api.ts";

/**
 * What the unit tests run draum's server half and its install against: a portal that keeps what the half tells it and
 * asks of it, skap's runtime as skap's half gives it (SkapApi), a chat's pi that keeps its handlers, and commands (npm,
 * draum itself) that do what the install needs of them without the network.
 */

/** A temporary folder, removed when the tests end. */
export function scratch(prefix = "draum-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A data folder as the portal lays it out: the package's own folder in `<data>/extension-data`, and `<data>/bin`. */
export function dataLayout(name = "%40pithagoras%2Fdraum") {
  const data = scratch("draum-data-");
  const dataDir = path.join(data, "extension-data", name);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  return { data, dataDir, bin: path.join(data, "bin") };
}

/** skap's runtime as skap's half gives it, installed or not; what draum asked of it is kept. */
export function fakeSkap(options: { installed?: boolean; fail?: boolean } = {}) {
  let phase: InstallState["phase"] = options.installed === false ? "missing" : "ready";
  const listeners = new Set<() => void>();
  const asked: string[] = [];
  const tell = () => listeners.forEach((listener) => listener());
  const api: SkapApi = {
    state: () => ({ phase, wanted: "skap@0.1.0", log: [], folder: "/data/agent-files/%40pithagoras%2Fskap" }),
    usable: () => phase === "ready" || phase === "outdated",
    install: async () => {
      asked.push("install");
      if (options.fail) {
        phase = "failed";
        tell();
        throw new Error("skap's runtime: apt-get exited with 100");
      }
      phase = "ready";
      tell();
    },
    env: () => ({ PLAYWRIGHT_BROWSERS_PATH: "/skap/browsers", LD_LIBRARY_PATH: "/skap/system/root/usr/lib/x86_64-linux-gnu", FONTCONFIG_FILE: "/skap/system/fonts.conf" }),
    browserFor: async (core) => void asked.push(`browserFor ${core}`),
    on: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
  };
  return {
    api,
    asked,
    /** skap's runtime comes or goes, as a removal or an install on its own page does it. */
    set: (next: InstallState["phase"]) => ((phase = next), tell()),
  };
}

/** One command the install ran, as it was asked. */
export interface Ran {
  argv: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

/**
 * Commands as the install runs them, each doing what the real one leaves behind: npm draum with its version, the skap it
 * is built on and its playwright-core; `draum skill --install` the skill. `fail` names a command (its first word, or
 * its first two) that fails instead.
 */
export function fakeCommands(options: { fail?: string; draum?: string } = {}) {
  const ran: Ran[] = [];
  const exec = async (argv: string[], run: RunOptions = {}): Promise<void> => {
    ran.push({ argv, env: run.env, cwd: run.cwd });
    const name = path.basename(argv[0]);
    if (options.fail && (options.fail === name || options.fail === `${name} ${argv[1]}`)) {
      run.line?.(`${options.fail}: something went wrong`);
      throw new Error(`${name} exited with 1:\n${options.fail}: something went wrong`);
    }
    if (name === "npm") {
      const modules = path.join(argv[argv.indexOf("--prefix") + 1], "node_modules");
      const pkg = (dir: string, json: Record<string, unknown>) => {
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "package.json"), JSON.stringify(json));
      };
      pkg(path.join(modules, "draum"), { name: "draum", version: options.draum ?? "0.1.0" });
      mkdirSync(path.join(modules, "draum", "bin"), { recursive: true });
      writeFileSync(path.join(modules, "draum", "bin", "draum.js"), "");
      pkg(path.join(modules, "skap"), { name: "skap", version: "0.1.0" });
      pkg(path.join(modules, "playwright-core"), { name: "playwright-core", version: "1.65.2" });
      run.line?.("added 160 packages in 14s");
    } else if (name === "draum" && argv[1] === "skill") {
      const dir = argv[argv.indexOf("--dir") + 1];
      mkdirSync(path.join(dir, "references"), { recursive: true });
      writeFileSync(path.join(dir, "SKILL.md"), "---\nname: draum\ndescription: Make games with draum.\n---\n\n# draum\n\nGames are folders.\n");
      writeFileSync(path.join(dir, "references", "nodes.md"), "# Nodes\n");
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

/** A portal as far as draum's half uses it, with skap's runtime given by `skap` and the person behind each request by `person`. */
export function fakePortal(dataDir: string, skap: SkapApi, options: { executor?: string } = {}) {
  const router = express.Router();
  const factories: ((pi: any, chat: any) => void)[] = [];
  const logs: string[] = [];
  let reloads = 0;
  let person: { id: string; name: string; role: string } | undefined = { id: "p", name: "Pat", role: "primary" };
  const portal = {
    version: 1,
    extension: "@pithagoras/draum",
    executor: options.executor ?? "host",
    log: (text: string) => void logs.push(text),
    router,
    http: { json: express.json, person: () => person },
    dataDir: () => dataDir,
    extensions: { use: (name: string) => (name === "@pithagoras/skap" ? skap : undefined) },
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
    setPerson: (p: typeof person) => void (person = p),
    /** A chat's pi as `chats.extend` makes it, with what the half's factories registered. */
    loadChat: () => {
      const made = fakePi();
      for (const factory of factories) factory(made.pi, { id: "c1", title: "chat", workspace: "/workspaces/game" });
      return made;
    },
  };
}
