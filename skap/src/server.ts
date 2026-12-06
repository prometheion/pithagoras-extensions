import type { ServerPortal } from "@pithagoras/extension-api/server";
import { personGate } from "../../shared/person-gate";
import { writesFromHere } from "../../shared/proxy";
import { routes } from "./server/routes";
import { SkapRuntime } from "./server/runtime";
import { SKAP_VERSION } from "./versions";

/**
 * skap's server half. It installs skap's runtime when the person asks (Settings → skap): the skap CLI, Chromium's
 * headless shell and the libraries it needs, in a folder every agent can read and run, with `skap` on PATH
 * (server/runtime.ts). Once it is there, every chat's agent is given the skap skill (pi's `resources_discover`), and
 * uses the CLI in its shell and its own tools on the files; the live viewer is a background job it starts, which the
 * person opens in the Browser. It also gives draum the runtime (`provide`).
 *
 * SKAP_FROM, in the portal's environment, installs another npm spec than the release this version pins: a tarball of an
 * unreleased skap, for a test.
 */
export default function skap(portal: ServerPortal) {
  const runtime = new SkapRuntime({ dataDir: portal.dataDir(), wanted: process.env.SKAP_FROM || `skap@${SKAP_VERSION}`, log: (text) => portal.log(text) });

  // A chat loaded again has the skill, or loses it, at once: when the runtime comes (an install ends) or goes (an
  // install starts, a removal).
  let usable = runtime.usable();
  const offRuntime = runtime.on(() => {
    if (runtime.usable() === usable) return;
    usable = runtime.usable();
    portal.chats.reload().catch((e) => portal.log(`could not load the chats again: ${(e as Error).message}`));
  });
  portal.chats.extend((pi) => {
    if (runtime.usable()) pi.on("resources_discover", () => ({ skillPaths: [runtime.skills] }));
  });
  portal.provide(() => runtime);

  portal.router.use(writesFromHere);
  portal.router.use(personGate({ http: () => portal.http, refused: "Only the portal's primary person installs or removes skap's runtime.", log: (text) => portal.log(text) }));
  routes(portal.router, runtime, () => portal.executor);

  return () => {
    offRuntime();
    runtime.stop();
  };
}
