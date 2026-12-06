import type { Router } from "express";
import type { InstallState } from "../../../shared/installer";
import type { SkapApi } from "../../../shared/skap-api";
import type { DraumTools } from "./tools";

/** What the Settings page is told: draum's state, skap's runtime's phase, where `draum` is on PATH, and the executor. */
export interface DraumView extends InstallState {
  command: string;
  executor: string;
  skap: InstallState["phase"];
}

/**
 * draum's routes, under /api/x/@pithagoras/draum: how draum stands, and installing and removing it. Changes come only
 * from the portal's own pages and the primary person (server.ts puts the gates in front).
 */
export function routes(router: Router, tools: DraumTools, skap: SkapApi, executor: () => string): void {
  const view = (): DraumView => ({ ...tools.state(), command: tools.command, executor: executor(), skap: skap.state().phase });
  router.get("/state", (_req, res) => void res.json(view()));
  // Answered at once; the page follows the install through /state. A failure is in the state, not in this answer.
  router.post("/install", (_req, res) => {
    tools.install().catch(() => {});
    res.status(202).json(view());
  });
  router.post("/remove", async (_req, res) => {
    await tools.remove();
    res.json(view());
  });
}
