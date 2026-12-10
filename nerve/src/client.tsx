import "./client.css";
import { Suspense, useCallback, useEffect, useState } from "react";
import type { ComponentType } from "react";
import type { PanelProps, Portal } from "@pithagoras/extension-api";
import { LuCable, LuExternalLink, LuPlus, LuRefreshCw } from "react-icons/lu";
import { msg, portal, setPortal, t } from "./portal";
import { de } from "./de";
import { api, sayError, type AuditEntry, type NerveNode, type NerveStatus, type Pairing } from "./web/api";

/**
 * @pithagoras/nerve: its browser half. One panel beside every chat -- the Nerve center of this portal: the nodes
 * paired with it, online or not, the sessions they serve, what ran on them (the center's audit), and the way to the
 * center's own dashboard. Where no center stands yet, the panel says that, with the one button that makes it stand.
 * All of it through its own server half (the /api/x routes), which keeps the center's container and knows where
 * things stand; nothing of the Nerve talks to the browser itself. Plus its page in Settings: the name, the addresses,
 * the setup's buttons, and how all stands.
 */

/** The panel beside a chat: the nodes, the sessions, the audit, the dashboard -- or the one button that sets it up. */
function NervePanel({ panel }: PanelProps) {
  portal.locale.use();
  const [status, setStatus] = useState<NerveStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [pairError, setPairError] = useState<string | null>(null);

  /** How things stand, read again. A failure is kept and drawn (the server half may not be up yet), with a way to try again. */
  const loadStatus = useCallback(() => {
    void api.status().then(
      (s) => {
        setStatus(s);
        setStatusError(null);
      },
      (error) => setStatusError(sayError(error)),
    );
  }, []);

  // At the start, and again whenever the panel is looked at again: a Save in Settings while it stood open changed
  // what the panel shows.
  useEffect(() => {
    loadStatus();
    const again = () => {
      if (document.visibilityState === "visible") loadStatus();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [loadStatus]);

  // While the panel stands: a node that goes offline or comes back is noticed without a focus or a press -- the
  // status is read again every twenty seconds while the page is visible. Each read is a few calls at the center, so
  // the interval is slow.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") loadStatus();
    }, 20_000);
    return () => clearInterval(timer);
  }, [loadStatus]);

  // While the setup runs: it takes seconds to minutes, and the panel follows its task line every two seconds.
  useEffect(() => {
    if (!status?.task) return;
    const timer = setInterval(loadStatus, 2_000);
    return () => clearInterval(timer);
  }, [status?.task, loadStatus]);

  // While a pairing code stands: whether its machine has taken it, read again every two seconds until it has.
  useEffect(() => {
    if (!pairing) return;
    let gone = false;
    const again = async () => {
      try {
        const s = await api.pairStatus(pairing.code);
        if (gone) return;
        if (!s.open) {
          setPairing(null);
          loadStatus();
        }
      } catch {
        /* the code may have ended: the panel reads the status again on its own */
      }
    };
    const timer = setInterval(again, 2_000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [pairing, loadStatus]);

  const setup = () => {
    void api.setup().then(loadStatus, (error) => setStatusError(sayError(error)));
  };
  const pair = () => {
    setPairError(null);
    void api.pair().then(setPairing, (error) => setPairError(sayError(error)));
  };

  if (statusError && !status) {
    return (
      <div className="p-3 text-sm">
        <p className="text-fg-subtle">{statusError}</p>
        <button type="button" className={portal.ui.classes.ghost} onClick={loadStatus}>
          <LuRefreshCw /> {t("Try again")}
        </button>
      </div>
    );
  }
  if (!status) {
    return <div className="p-3 text-sm text-fg-subtle">{t("Loading…")}</div>;
  }

  // Where no center stands yet: the one button that makes it stand.
  if (!status.setup) {
    return (
      <div className="p-3 text-sm space-y-2">
        <p className="text-fg-subtle">{t("No Nerve center stands yet: set it up and pair your machines with it.")}</p>
        {status.task ? <p className="text-fg-subtle">{status.task}…</p> : null}
        {status.error ? <p className="text-danger">{status.error}</p> : null}
        <button type="button" className={portal.ui.classes.primary} onClick={setup} disabled={Boolean(status.task)}>
          <LuCable /> {t("Set up the Nerve center")}
        </button>
      </div>
    );
  }

  const nodes = status.nodes ?? [];
  const online = nodes.filter((n) => n.online).length;

  return (
    <div className="p-3 text-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">
          {status.center?.name ?? t("Nerve center")}
          <span className="text-fg-subtle"> · {online}/{nodes.length} {t("online")}</span>
        </p>
        <div className="flex items-center gap-1">
          <a className={portal.ui.classes.ghost} href={status.dashboardUrl} target="_blank" rel="noreferrer" title={t("Open the center's dashboard")}>
            <LuExternalLink /> {t("Dashboard")}
          </a>
          <button type="button" className={portal.ui.classes.ghost} onClick={loadStatus} title={t("Read again")}>
            <LuRefreshCw />
          </button>
        </div>
      </div>

      {status.task ? <p className="text-fg-subtle">{status.task}…</p> : null}
      {status.error ? <p className="text-danger">{status.error}</p> : null}
      {status.centerError ? <p className="text-danger">{status.centerError}</p> : null}

      {/* The nodes, online or not: what is paired, and what of it answers. */}
      {nodes.length === 0 ? (
        <p className="text-fg-subtle">{t("No machine is paired with this center yet.")}</p>
      ) : (
        <ul className="space-y-1">
          {nodes.map((n) => (
            <NodeRow key={n.id} node={n} />
          ))}
        </ul>
      )}

      {/* The sessions: what the paired nodes serve, with the nodes they serve. */}
      {(status.sessions ?? []).length > 0 ? (
        <div>
          <p className="text-fg-subtle mb-1">{t("Sessions")}</p>
          <ul className="space-y-1">
            {(status.sessions ?? []).map((s) => (
              <li key={s.id} className="text-fg-subtle">
                {s.nodes?.length
                  ? s.nodes.map((id) => nodes.find((n) => n.id === id)?.name ?? id).join(", ")
                  : t("No node")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* The pairing: a code for one more machine, with the link its Nerve app opens. */}
      {pairing ? (
        <div className="rounded border p-2 space-y-1">
          <p>
            {t("Pair a machine:")} <span className="font-mono">{pairing.code}</span>
          </p>
          <p className="text-fg-subtle break-all">{pairing.link}</p>
          <p className="text-fg-subtle">
            {t("PIN:")} <span className="font-mono">{pairing.pin}</span>
          </p>
        </div>
      ) : (
        <button type="button" className={portal.ui.classes.ghost} onClick={pair}>
          <LuPlus /> {t("Pair a machine")}
        </button>
      )}
      {pairError ? <p className="text-danger">{pairError}</p> : null}

      {/* What ran on them: the center's audit, newest first. */}
      {(status.audit ?? []).length > 0 ? (
        <div>
          <p className="text-fg-subtle mb-1">{t("What ran on them")}</p>
          <ul className="space-y-1">
            {(status.audit ?? []).slice(0, 8).map((entry, i) => (
              <AuditRow key={i} entry={entry} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** One node: its name, its platform, and whether it answers. */
function NodeRow({ node }: { node: NerveNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className={node.online ? "inline-block h-2 w-2 rounded-full bg-ok" : "inline-block h-2 w-2 rounded-full bg-fg-subtle"} aria-hidden />
      <span className="font-medium">{node.name}</span>
      <span className="text-fg-subtle">{node.platform} {node.arch}</span>
      {!node.online ? <span className="text-fg-subtle">· {t("offline")}</span> : null}
    </li>
  );
}

/** One decision of the audit: what ran where, and whether it was allowed. */
function AuditRow({ entry }: { entry: AuditEntry }) {
  const what = [entry.cap, entry.action].filter(Boolean).join(".");
  const when = entry.ts ? new Date(entry.ts).toLocaleString() : "";
  return (
    <li className="text-fg-subtle">
      <span className={entry.decision === "forbidden" ? "text-danger" : undefined}>
        {entry.node ?? entry.node_id ?? "?"}: {what} {entry.target ?? ""}
      </span>
      {when ? <span> · {when}</span> : null}
    </li>
  );
}

function SettingsFallback() {
  portal.locale.use();
  return <p className="text-sm text-fg-subtle">{t("Loading…")}</p>;
}

/** The settings page, fetched only when it is opened (the Understory idiom). */
let SettingsPage: ComponentType;

export default function nerve(given: Portal): void {
  setPortal(given);
  portal.locale.add("de", de);
  SettingsPage = portal.ui.lazy(() => import("./web/settings-page"), "default");

  // Beside every chat -- shown for all: the Nerve center of this portal, its nodes and what runs on them.
  portal.slots.register("chat.panel", {
    id: "nerve",
    name: "nerve",
    title: msg("Nerve"),
    icon: LuCable,
    component: NervePanel,
    useButton: () => {
      portal.locale.use();
      return { title: t("The Nerve center of this portal: its nodes, online or not, and what runs on them") };
    },
  });

  // Its page in Settings: the name, the addresses, the setup's buttons, and how all stands.
  portal.slots.register("settings.page", {
    id: "nerve",
    title: msg("Nerve"),
    icon: LuCable,
    search: [{ title: msg("Nerve"), words: "nerve nerve-protocol center node nodes pairing pair container docker mcp dashboard" }],
    component: () => (
      <Suspense fallback={<SettingsFallback />}>
        <SettingsPage />
      </Suspense>
    ),
  });
}
