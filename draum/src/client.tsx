import { Suspense } from "react";
import { LuGamepad2 } from "react-icons/lu";
import type { Portal } from "@pithagoras/extension-api";
import { de } from "./de";
import { msg, portal, setPortal, t } from "./portal";
import "./client.css";

/**
 * draum's browser half: its page in Settings, where draum is installed and removed. The agent uses draum through the
 * skill and the command the server half gives every chat, and the person plays the game in the studio in the Browser,
 * so there is no panel. Its texts in German are in de.ts.
 */
export default function draum(given: Portal) {
  setPortal(given);
  portal.locale.add("de", de);
  // Only fetched once it is opened.
  const Settings = portal.ui.lazy(() => import("./web/Settings"), "DraumSettings");
  portal.slots.register("settings.page", {
    id: "draum",
    title: msg("draum"),
    icon: LuGamepad2,
    search: [{ title: msg("draum"), words: "draum game spiel engine three.js godot studio playtest install installieren remove entfernen" }],
    component: () => (
      <Suspense fallback={<p className="text-sm text-fg-subtle">{t("Loading…")}</p>}>
        <Settings />
      </Suspense>
    ),
  });
}
