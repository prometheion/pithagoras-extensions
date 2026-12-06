import type { ServerPortal } from "@pithagoras/extension-api/server";
import { personGate } from "../../shared/person-gate";
import { writesFromHere } from "../../shared/proxy";
import type { SkapApi } from "../../shared/skap-api";
import { routes } from "./server/routes";
import { DraumTools } from "./server/tools";
import { DRAUM_VERSION } from "./versions";

/**
 * draum's server half. It builds on skap's (`pithagoras.requires`), whose runtime it runs with: it installs draum when
 * the person asks (Settings → draum), and skap's runtime first where that is not there yet, with `draum` on PATH
 * (server/tools.ts). Once both are there, every chat's agent is given the draum skill (pi's `resources_discover`), and
 * uses the CLI in its shell and its own tools on the game's files; the studio is a background job it starts, which the
 * person opens in the Browser.
 *
 * DRAUM_FROM, in the portal's environment, installs another npm spec than the release this version pins: a tarball of
 * an unreleased draum, for a test.
 */
export default function draum(portal: ServerPortal) {
  // Always there: an extension it requires that is not running keeps it from starting.
  const skap = portal.extensions.use<SkapApi>("@pithagoras/skap")!;
  const tools = new DraumTools({ dataDir: portal.dataDir(), wanted: process.env.DRAUM_FROM || `draum@${DRAUM_VERSION}`, skap, log: (text) => portal.log(text) });

  // A chat loaded again has the skill, or loses it, at once: when draum or skap's runtime comes or goes.
  let usable = tools.usable();
  const offSkap = skap.on(() => tools.told());
  const offTools = tools.on(() => {
    if (tools.usable() === usable) return;
    usable = tools.usable();
    portal.chats.reload().catch((e) => portal.log(`could not load the chats again: ${(e as Error).message}`));
  });
  portal.chats.extend((pi) => {
    if (tools.usable()) pi.on("resources_discover", () => ({ skillPaths: [tools.skills] }));
  });

  portal.router.use(writesFromHere);
  portal.router.use(personGate({ http: () => portal.http, refused: "Only the portal's primary person installs or removes draum.", log: (text) => portal.log(text) }));
  routes(portal.router, tools, skap, () => portal.executor);

  return () => {
    offSkap();
    offTools();
    tools.stop();
  };
}
