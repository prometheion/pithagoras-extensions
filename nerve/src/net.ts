/**
 * The one way this extension talks to the center: node's own http(s), because the center's pages beyond loopback use
 * TLS with its self-signed certificate, and the portal reaches the center on its own loopback only -- so the
 * certificate is taken as it comes (the pin the overview names is the center's, and nothing else answers there). Node's
 * fetch takes no agent for that; this does.
 */
import http from "node:http";
import https from "node:https";

export interface CenterResponse {
  status: number;
  text: string;
}

export function centerFetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }): Promise<CenterResponse> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(
      u,
      { method: init?.method ?? "GET", headers: init?.headers, rejectUnauthorized: false, timeout: init?.timeoutMs ?? 15_000 },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: data }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("the center did not answer in time")));
    req.on("error", reject);
    if (init?.body !== undefined) req.write(init.body);
    req.end();
  });
}
