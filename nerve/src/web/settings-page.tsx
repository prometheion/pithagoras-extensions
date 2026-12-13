/**
 * The Nerve page in Settings: where the center stands, the one button that makes it stand, its name and its
 * addresses, and the way to its dashboard. The tokens are the setup's alone: whether they are set, and nothing of
 * them, is all this page says.
 */
import { useCallback, useEffect, useState } from "react";
import { LuExternalLink, LuPlay, LuRefreshCw, LuSquare, LuTrash } from "react-icons/lu";
import { portal, t } from "../portal";
import { api, sayError, type NerveStatus, type ReleaseInfo } from "./api";

export default function SettingsPage() {
  portal.locale.use();
  const [status, setStatus] = useState<NerveStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [arch, setArch] = useState("x86_64");
  const [publicUrl, setPublicUrl] = useState("");
  const [dashboardUrl, setDashboardUrl] = useState("");
  const [approveExecute, setApproveExecute] = useState(false);
  const [version, setVersion] = useState("");
  const [versions, setVersions] = useState<ReleaseInfo[]>([]);
  const [saved, setSaved] = useState(false);

  const loadStatus = useCallback(() => {
    void api.status().then(
      (s) => {
        setStatus(s);
        setError(null);
        const settings = s.settings as Record<string, unknown>;
        setName((settings.name as string) ?? "");
        setArch((settings.arch as string) ?? "x86_64");
        setPublicUrl((settings.publicUrl as string) ?? "");
        setDashboardUrl((settings.dashboardUrl as string) ?? "");
        setApproveExecute(settings.approveExecute === true);
        setVersion((settings.version as string) ?? "");
      },
      (e) => setError(sayError(e)),
    );
  }, []);

  useEffect(() => {
    loadStatus();
    // The dropdown's entries: every release and pre-release, newest first. A failure leaves the dropdown with its
    // default alone -- the setup takes the newest release then, as it always did.
    void api.versions().then((r) => setVersions(r.versions), () => undefined);
  }, [loadStatus]);

  const save = () => {
    setSaved(false);
    void api
      .saveSettings({ name, arch, publicUrl, dashboardUrl, approveExecute, version })
      .then(() => {
        setSaved(true);
        loadStatus();
      })
      .catch((e) => setError(sayError(e)));
  };

  // While the setup runs: the page follows its task line every two seconds, as the panel does -- the status alone is
  // read, so what the person is typing in the form is not taken away from under them.
  useEffect(() => {
    if (!status?.task) return;
    const timer = setInterval(() => {
      void api.status().then(setStatus, (e) => setError(sayError(e)));
    }, 2_000);
    return () => clearInterval(timer);
  }, [status?.task]);

  const act = (fn: () => Promise<unknown>) => {
    setError(null);
    void fn().then(loadStatus, (e) => setError(sayError(e)));
  };

  // Removing is the one button here that takes something away: it is asked over the portal's own question, not the
  // browser's.
  const removeContainer = () => {
    void portal.ui
      .confirm({
        title: t("Remove the center's container?"),
        message: t(
          "The container is removed; the volume with its state, the keys and the program stays, so the next setup makes the center stand again.",
        ),
        confirmLabel: t("Remove"),
        danger: true,
        deletes: true,
      })
      .then((ok) => {
        if (ok) act(() => api.remove());
      });
  };

  if (error && !status) return <p className="text-sm text-danger">{error}</p>;
  if (!status) return <p className="text-sm text-fg-subtle">{t("Loading…")}</p>;

  const state = status.container;
  const stateWord =
    state === "running"
      ? t("running")
      : state === "absent"
        ? t("not set up")
        : state === "stopped" || state === "exited"
          ? t("stopped")
          : state;

  return (
    <div className="space-y-4 text-sm">
      <div>
        <h2 className="text-base font-medium">{t("Nerve center")}</h2>
        <p className="text-fg-subtle">
          {t("The center stands in its own container:")} <span className="font-mono">{stateWord}</span>
          {status.mcp.registered ? (
            <>
              {" · MCP "}
              <span className={status.mcp.on ? "text-ok" : "text-fg-subtle"}>{status.mcp.on ? t("registered") : t("registered, switched off")}</span>
            </>
          ) : null}
        </p>
        {status.task ? <p className="text-fg-subtle">{status.task}…</p> : null}
        {status.error ? <p className="text-danger">{status.error}</p> : null}
        {status.centerError ? <p className="text-danger">{status.centerError}</p> : null}
      </div>

      {/* The one button that makes it stand, and what stands of it after. */}
      <div className="flex flex-wrap items-center gap-2">
        {!status.setup || state === "absent" ? (
          <button type="button" className={portal.ui.classes.primary} onClick={() => act(() => api.setup())} disabled={Boolean(status.task)}>
            {t("Set up the Nerve center")}
          </button>
        ) : (
          <>
            {state === "running" ? (
              <button type="button" className={portal.ui.classes.ghost} onClick={() => act(() => api.stop())}>
                <LuSquare /> {t("Stop")}
              </button>
            ) : (
              <button type="button" className={portal.ui.classes.ghost} onClick={() => act(() => api.start())}>
                <LuPlay /> {t("Start")}
              </button>
            )}
            <button type="button" className={portal.ui.classes.ghost} onClick={removeContainer}>
              <LuTrash /> {t("Remove the container")}
            </button>
          </>
        )}
        <button type="button" className={portal.ui.classes.ghost} onClick={loadStatus}>
          <LuRefreshCw /> {t("Read again")}
        </button>
        <a className={portal.ui.classes.ghost} href={status.dashboardUrl} target="_blank" rel="noreferrer">
          <LuExternalLink /> {t("Dashboard")}
        </a>
      </div>

      {/* The name and the addresses: what the center is called, where nodes reach it, where the browser opens it. */}
      <div className="space-y-2">
        <label className="block">
          <span className="text-fg-subtle">{t("Name")}</span>
          <input className={portal.ui.classes.input} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className="text-fg-subtle">{t("Architecture")}</span>
          <select className={portal.ui.classes.input} value={arch} onChange={(e) => setArch(e.target.value)}>
            <option value="x86_64">x86_64</option>
            <option value="aarch64">aarch64</option>
          </select>
        </label>
        <label className="block">
          <span className="text-fg-subtle">{t("Version")}</span>
          <select className={portal.ui.classes.input} value={version} onChange={(e) => setVersion(e.target.value)}>
            <option value="">{t("Newest (default)")}</option>
            {/* The pin stands as an entry of its own where the releases could not be read to list it: what is set is shown as set. */}
            {version && !versions.some((v) => v.tag === version) ? <option value={version}>{version}</option> : null}
            {versions.map((v) => (
              <option key={v.tag} value={v.tag}>
                {v.tag}
                {v.prerelease ? t(" (pre-release)") : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-fg-subtle">{t("Public URL (where nodes reach the center)")}</span>
          <input className={portal.ui.classes.input} value={publicUrl} onChange={(e) => setPublicUrl(e.target.value)} placeholder="https://nerve.example.org:7443" />
        </label>
        <label className="block">
          <span className="text-fg-subtle">{t("Dashboard URL (where the browser opens the center)")}</span>
          <input className={portal.ui.classes.input} value={dashboardUrl} onChange={(e) => setDashboardUrl(e.target.value)} placeholder="https://127.0.0.1:7480" />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={approveExecute} onChange={(e) => setApproveExecute(e.target.checked)} />
          <span>{t("Ask before running something on a node")}</span>
        </label>
        <p className="text-fg-subtle">
          {t("Every call of the center's execute tool is put to you before it runs. Off, it runs as the center's own checkers allow it.")}
        </p>
        <div className="flex items-center gap-2">
          <button type="button" className={portal.ui.classes.primary} onClick={save}>
            {t("Save")}
          </button>
          {saved ? <span className="text-ok">{t("Saved")}</span> : null}
        </div>
        <p className="text-fg-subtle">
          {t("The center reads its name and its public URL at its start: what changed with them stands for the next start.")}
        </p>
      </div>
    </div>
  );
}
