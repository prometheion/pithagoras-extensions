import { useCallback, useEffect, useState } from "react";
import { LuRefreshCw, LuTrash2 } from "react-icons/lu";
import { msg, portal, t } from "../portal";
import { api, type SkapState } from "./api";

/** What the status pill says for each phase. */
const PILL: Record<SkapState["phase"], string> = {
  missing: msg("Not installed"),
  installing: msg("Installing"),
  removing: msg("Removing"),
  ready: msg("Ready"),
  outdated: msg("Update available"),
  failed: msg("Failed"),
};

/** The versions an install keeps, by their names in installed.json, as the page names them. */
const VERSIONS: [string, string][] = [
  ["skap", msg("skap")],
  ["playwright", msg("Playwright")],
  ["chromium", msg("Headless shell (revision)")],
  ["system", msg("System")],
  ["packages", msg("Packages unpacked")],
];

/** While these last, the page asks again every second and a half. */
const UNDER_WAY = new Set<SkapState["phase"]>(["installing", "removing"]);

/**
 * skap's page in Settings: whether its runtime is installed and from what, installing, updating and removing it, the
 * install's log, and how the agent and the person use it.
 */
export function SkapSettings() {
  portal.locale.use();
  const { ui } = portal;
  const [state, setState] = useState<SkapState | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(
    () =>
      api.state().then(
        (s) => (setState(s), setFailed(false)),
        () => setFailed(true),
      ),
    [],
  );
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (!state || !UNDER_WAY.has(state.phase)) return;
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [state?.phase, refresh]);

  const act = async (fn: () => Promise<SkapState>) => {
    setBusy(true);
    setError("");
    try {
      setState(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await ui.confirm({ title: t("Remove skap's runtime?"), message: t("The skap command, its browser and the skill go from every chat. Files the agents made stay where they are."), confirmLabel: t("Remove"), danger: true, deletes: true }))) return;
    await act(api.remove);
  };

  if (!state) return failed ? <ui.LoadFailed error={t("Could not reach the skap extension.")} onRetry={refresh} /> : <ui.RowsSkeleton rows={4} label={t("Loading…")} />;

  const working = busy || UNDER_WAY.has(state.phase);
  const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition disabled:opacity-40";
  const primary = `${btn} bg-accent/12 text-accent ring-1 ring-inset ring-accent/25 hover:bg-accent/20`;
  const quiet = `${btn} bg-fg/5 text-fg-muted hover:bg-fg/10`;
  const there = state.phase === "ready" || state.phase === "outdated" || state.phase === "failed";
  const versions = state.installed?.versions ?? {};

  return (
    <div className="space-y-5">
      {error && <ui.ErrorBanner onClose={() => setError("")}>{t(error)}</ui.ErrorBanner>}
      {state.executor !== "host" && <ui.WarnBanner>{t("This portal runs pi in containers (EXECUTOR={executor}): chats get the skill and the skap command only where pi runs on the host.", { executor: state.executor })}</ui.WarnBanner>}

      <ui.Section title={t("Status")}>
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-xs text-fg-muted">
            {t("skap makes 3D game assets as plain three.js files. Once its runtime is installed, every chat's agent has the skap skill and the skap command, renders and checks what it makes, and starts the live viewer for you.")}
          </p>
          <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-xs text-accent">{t(PILL[state.phase])}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {(state.phase === "missing" || state.phase === "failed") && (
            <button type="button" disabled={working} onClick={() => void act(api.install)} className={primary}>
              {t("Install (about 0.4 GB on disk)")}
            </button>
          )}
          {state.phase === "outdated" && (
            <button type="button" disabled={working} onClick={() => void act(api.install)} className={primary}>
              {t("Update to {wanted}", { wanted: state.wanted })}
            </button>
          )}
          {state.phase === "ready" && (
            <button type="button" disabled={working} onClick={() => void act(api.install)} className={quiet}>
              {t("Install again")}
            </button>
          )}
          {there && (
            <button type="button" disabled={working} onClick={() => void remove()} className={`${quiet} hover:bg-danger/10 hover:text-danger`}>
              <LuTrash2 aria-hidden className="h-3.5 w-3.5" /> {t("Remove")}
            </button>
          )}
          {working && <LuRefreshCw aria-hidden className="h-3.5 w-3.5 animate-spin self-center text-fg-faint" />}
        </div>
        {state.phase === "installing" && state.log.length > 0 && <p className="mt-2 truncate font-mono text-[11px] text-fg-faint">{state.log[state.log.length - 1]}</p>}
        {state.error && (
          <p role="alert" className="mt-2 whitespace-pre-wrap text-xs text-danger">
            {state.error}
          </p>
        )}
      </ui.Section>

      {state.installed && (
        <ui.Section title={t("Installed")}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            {VERSIONS.filter(([key]) => versions[key]).map(([key, label]) => (
              <div key={key} className="contents">
                <dt className="text-fg-muted">{t(label)}</dt>
                <dd className="font-mono text-fg">{versions[key]}</dd>
              </div>
            ))}
            <dt className="text-fg-muted">{t("From")}</dt>
            <dd className="break-all font-mono text-fg">{state.installed.from}</dd>
            <dt className="text-fg-muted">{t("Installed on")}</dt>
            <dd className="text-fg">{portal.format.date(new Date(state.installed.at), { dateStyle: "medium", timeStyle: "short" })}</dd>
            <dt className="text-fg-muted">{t("Command")}</dt>
            <dd className="break-all font-mono text-fg">{state.command}</dd>
            <dt className="text-fg-muted">{t("Files")}</dt>
            <dd className="break-all font-mono text-fg">{state.folder}</dd>
          </dl>
        </ui.Section>
      )}

      {state.log.length > 0 && (
        <ui.Section
          title={t("Log")}
          action={
            <button type="button" onClick={() => void refresh()} className="text-xs text-fg-muted hover:text-fg">
              {t("Refresh")}
            </button>
          }
        >
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-fg/5 p-2 font-mono text-[10px] text-fg-faint" aria-label={t("Install log")}>
            {state.log.join("\n")}
          </pre>
        </ui.Section>
      )}

      <ui.Section title={t("Good to know")}>
        <ul className="list-disc space-y-1.5 pl-4 text-xs text-fg-muted">
          <li>{t("Ask the agent for an asset (a chest with a lid that opens, say): it writes the file, renders it, looks at the pictures and checks it.")}</li>
          <li>{t("To watch it live, ask the agent to start the viewer. It runs as a background job (the Terminal's Background tab), and the agent opens it in the Browser, or tells you its address there: http://127.0.0.1:3080, or the next free port.")}</li>
          <li>{t("Renders run on the CPU, in a headless Chromium as the agent's own user: a first command takes a few seconds.")}</li>
          <li>{t("A running viewer has no password and listens on this machine only: anything on this machine can reach it while it runs.")}</li>
          <li>{t("Remove the runtime here before you uninstall the extension: its files outlive the extension.")}</li>
        </ul>
      </ui.Section>
    </div>
  );
}
