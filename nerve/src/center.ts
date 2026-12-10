/**
 * The center's own API, as its web UI's pages use it (docs/dev/web-uis.md): sign in with the owner token, then read
 * the overview (the nodes, the sessions, the alerts), the audit and the stats, make pairing codes and harness tokens.
 * One client per portal, kept: the session it signs in with stands until the center ends it, and a call is not a
 * handshake -- a call signs in only where the client holds no session yet, and again where the center answers 401.
 */
import { centerFetch } from "./net";

export interface CenterNode {
  id: string;
  name: string;
  platform: string;
  arch: string;
  online: boolean;
  status?: Record<string, unknown>;
  caps?: { id: string; profile: string; offered: boolean }[];
  used_by?: string[];
  disabled?: boolean;
  [key: string]: unknown;
}

export interface CenterSession {
  id: string;
  nodes?: string[];
  [key: string]: unknown;
}

export interface CenterOverview {
  center: { id: string; name: string; url: string; pin: string; os: string };
  nodes: CenterNode[];
  alerts?: unknown[];
  sessions: CenterSession[];
  mcp: { mode: string; url?: string; fingerprint?: string };
}

export interface Pairing {
  code: string;
  link: string;
  pin: string;
  center: string;
  expires_ms: number;
}

export interface PairStatus {
  open: boolean;
  node?: { id: string; name: string; platform: string } | null;
}

/** What a call of the center's API came to when it failed: what it said, and the status it answered with. */
export class CenterError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class CenterApi {
  private session: string | undefined;

  /** The center's pages and the owner token that signs in to them: the client holds the token so that a call can
   * sign in as it needs to, and again where the center ended the session. */
  constructor(
    private base: string,
    private ownerToken: string,
  ) {}

  private async call(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
    const headers: Record<string, string> = {};
    if (this.session) headers["X-Nerve-Session"] = this.session;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await centerFetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let data: any = {};
    try {
      data = res.text ? JSON.parse(res.text) : {};
    } catch {
      /* not JSON: the status and the text are all there is */
    }
    if (res.status < 200 || res.status >= 300) throw new CenterError(String(data.error ?? res.status), res.status);
    return data;
  }

  /** Signs in with the owner token; the session stands for the calls after. */
  async login(): Promise<void> {
    const res = await this.call("POST", "/login", { token: this.ownerToken });
    if (typeof res.session !== "string") throw new Error("the center did not answer a session");
    this.session = res.session;
  }

  /** One call with the session it stands on: a sign-in only where the client holds none, and one more where the
   * center answered 401 (a session it ended while this one slept). */
  private async withSession<T>(call: () => Promise<T>): Promise<T> {
    if (!this.session) await this.login();
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof CenterError) || error.status !== 401) throw error;
      await this.login();
      return await call();
    }
  }

  overview(): Promise<CenterOverview> {
    return this.withSession(() => this.call("GET", "/api/overview"));
  }

  audit(): Promise<{ decisions: unknown[] }> {
    return this.withSession(() => this.call("GET", "/api/audit"));
  }

  /** A pairing code for one more machine, with the link its Nerve app opens. */
  newPairing(): Promise<Pairing> {
    return this.withSession(() => this.call("POST", "/api/pair"));
  }

  pairingStatus(code: string): Promise<PairStatus> {
    return this.withSession(() => this.call("POST", "/api/pair/status", { code }));
  }

  /** A harness token for the MCP endpoint, shown once: it is kept where the setup put it. */
  createToken(label: string): Promise<{ token: string }> {
    return this.withSession(() => this.call("POST", "/api/tokens/create", { label }));
  }
}
