import { Suspense } from "react";
import { LuBox } from "react-icons/lu";
import type { Portal } from "@pithagoras/extension-api";
import { de } from "./de";
import { msg, portal, setPortal, t } from "./portal";
import "./client.css";

/**
 * skap's browser half: its page in Settings, where its runtime is installed and removed. The agent uses skap through
 * the skill and the command the server half gives every chat, and the person watches the viewer in the Browser, so
 * there is no panel. Its texts in German are in de.ts.
 */
export default function skap(given: Portal) {
  setPortal(given);
  portal.locale.add("de", de);
  // Only fetched once it is opened.
  const Settings = portal.ui.lazy(() => import("./web/Settings"), "SkapSettings");
  portal.slots.register("settings.page", {
    id: "skap",
    title: msg("skap"),
    icon: LuBox,
    search: [{ title: msg("skap"), words: "skap 3d asset assets model modell three.js glb stl viewer betrachter chromium install installieren remove entfernen" }],
    component: () => (
      <Suspense fallback={<p className="text-sm text-fg-subtle">{t("Loading…")}</p>}>
        <Settings />
      </Suspense>
    ),
  });
}
