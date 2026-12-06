// Phone signing: a one-shot HTTP server on the local network. The window shows a QR code for
// http://<lan-ip>:<port>/sign/<token>; the phone opens a drawing page served from here and posts
// its strokes back. Only the 128-bit token is accepted, only one signature is taken, and the
// server stops when the window closes the sheet. Nothing leaves the local network.
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import { PHONE_PAGE } from "./phonePage";

export interface PhoneStrokes {
  width: number;
  height: number;
  strokes: [number, number][][];
}

export interface PhoneSession {
  url: string;
  host: string;
  port: number;
  token: string;
  stop(): void;
}

const MAX_BODY = 1_000_000;

/** The computer's LAN IPv4 address: Wi-Fi or Ethernet first, virtual adapters last. */
export function lanAddress(): string | null {
  const candidates: { name: string; address: string; score: number }[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family !== "IPv4" || ni.internal || ni.address.startsWith("169.254.")) continue;
      let score = 0;
      if (/^(wi-?fi|wlan|en0|wireless)/i.test(name)) score += 30;
      if (/^(ethernet|eth|en\d)/i.test(name)) score += 20;
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ni.address)) score += 10;
      if (/(vEthernet|virtual|vmware|vbox|docker|hyper-v|wsl|utun|bridge|tailscale|zerotier|loopback|bluetooth)/i.test(name)) score -= 50;
      candidates.push({ name, address: ni.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address ?? null;
}

function parseStrokes(body: string): PhoneStrokes | null {
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.strokes)) return null;
  const strokes: [number, number][][] = [];
  for (const s of o.strokes) {
    if (!Array.isArray(s)) return null;
    const pts: [number, number][] = [];
    for (const p of s) {
      if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
      pts.push([Number(p[0]), Number(p[1])]);
    }
    if (pts.length) strokes.push(pts);
  }
  if (!strokes.length) return null;
  return { width: Number(o.width) || 0, height: Number(o.height) || 0, strokes };
}

/**
 * Starts the server. `onSignature` runs once with the phone's strokes; after that the page
 * answers 410 Gone. `host` overrides the address put in the URL (tests use 127.0.0.1).
 */
export function startPhoneServer(onSignature: (s: PhoneStrokes) => void, opts: { host?: string; listenHost?: string } = {}): Promise<PhoneSession> {
  const token = randomBytes(16).toString("hex");
  const path = `/sign/${token}`;
  let used = false;

  const server = http.createServer((req, res) => {
    const send = (code: number, type: string, body: string) => {
      res.writeHead(code, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
      });
      res.end(body);
    };
    const url = (req.url ?? "").split("?")[0];
    if (url !== path) return send(403, "text/plain; charset=utf-8", "This link is not valid. Scan the QR code on your computer again.");
    if (used) return send(410, "text/plain; charset=utf-8", "This signature was already sent. Start again from your computer.");

    if (req.method === "GET") return send(200, "text/html; charset=utf-8", PHONE_PAGE);
    if (req.method !== "POST") return send(405, "text/plain; charset=utf-8", "Method not allowed");

    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        send(413, "text/plain; charset=utf-8", "Too large");
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (size > MAX_BODY || res.writableEnded) return;
      const parsed = parseStrokes(Buffer.concat(chunks).toString("utf8"));
      if (!parsed) return send(400, "text/plain; charset=utf-8", "Nothing was drawn.");
      if (used) return send(410, "text/plain; charset=utf-8", "This signature was already sent.");
      used = true;
      send(200, "text/plain; charset=utf-8", "OK");
      onSignature(parsed);
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, opts.listenHost ?? "0.0.0.0", () => {
      const port = (server.address() as AddressInfo).port;
      const host = opts.host ?? lanAddress();
      if (!host) {
        server.close();
        reject(new Error("This computer is not on a network. Connect to Wi-Fi, the same network as your phone, and try again."));
        return;
      }
      resolve({
        url: `http://${host}:${port}${path}`,
        host,
        port,
        token,
        stop() {
          server.closeAllConnections();
          server.close();
        },
      });
    });
  });
}
