import { describe, expect, it } from "vitest";
import { startPhoneServer, type PhoneStrokes } from "../electron/phoneServer";
import { SignatureStore } from "../electron/signatureStore";
import { makeSignature } from "../shared/signature";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("phone signing server", () => {
  it("serves the page only with the token, takes one signature, then answers 410", async () => {
    let got: PhoneStrokes | null = null;
    const s = await startPhoneServer((x) => (got = x), { host: "127.0.0.1", listenHost: "127.0.0.1" });
    try {
      expect(s.token).toMatch(/^[0-9a-f]{32}$/);
      const page = await fetch(s.url);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("Use Signature");
      expect((await fetch(`http://127.0.0.1:${s.port}/sign/wrong`)).status).toBe(403);
      expect((await fetch(s.url, { method: "POST", body: "{}" })).status).toBe(400);
      const body = JSON.stringify({ width: 300, height: 200, strokes: [[[10, 10], [50, 40], [90, 20]]] });
      expect((await fetch(s.url, { method: "POST", body })).status).toBe(200);
      expect(got!.strokes[0]).toHaveLength(3);
      expect((await fetch(s.url, { method: "POST", body })).status).toBe(410);
      expect((await fetch(s.url)).status).toBe(410);
    } finally {
      s.stop();
    }
  });
});

describe("signature store", () => {
  it("saves, lists, renames and deletes, and refuses unsafe ids", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-sig-"));
    const store = new SignatureStore(dir);
    const sig = makeSignature("Me", "pc", [[[0, 0], [10, 5], [20, 0]]])!;
    store.save(sig);
    expect(store.list().map((x) => x.name)).toEqual(["Me"]);
    store.save({ ...sig, name: "Renamed" });
    expect(store.list().map((x) => x.name)).toEqual(["Renamed"]);
    expect(() => store.save({ ...sig, id: "../../evil" })).toThrow();
    store.delete("../../evil");
    store.delete(sig.id);
    expect(store.list()).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
