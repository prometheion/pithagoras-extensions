import type { Router } from "express";
import type { InstallState } from "../../../shared/installer";
import type { SkapRuntime } from "./runtime";

/** What the Settings page is told: the runtime's state, where `skap` is on PATH, and whether pi runs where it helps. */
export interface SkapView extends InstallState {
  command: string;
  executor: string;
}

/**
 * skap's routes, under /api/x/@pithagoras/skap: how the runtime stands, and installing and removing it. Changes come
 * only from the portal's own pages and the primary person (server.ts puts the gates in front).
 */
export function routes(router: Router, runtime: SkapRuntime, executor: () => string): void {
  const view = (): SkapView => ({ ...runtime.state(), command: runtime.command, executor: executor() });
  router.get("/state", (_req, res) => void res.json(view()));
  // Answered at once; the page follows the install through /state. A failure is in the state, not in this answer.
  router.post("/install", (_req, res) => {
    runtime.install().catch(() => {});
    res.status(202).json(view());
  });
  router.post("/remove", async (_req, res) => {
    await runtime.remove();
    res.json(view());
  });
}
