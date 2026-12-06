// Saved signatures: one JSON file each in <settings folder>/Signatures
// (Windows: %APPDATA%\LahLah PDF\Signatures). Only this user account can read that folder.
import fs from "node:fs";
import path from "node:path";
import { parseSignature, type Signature } from "../shared/signature";

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

export class SignatureStore {
  constructor(readonly folder: string) {
    fs.mkdirSync(folder, { recursive: true });
  }

  list(): Signature[] {
    const out: Signature[] = [];
    for (const name of fs.readdirSync(this.folder)) {
      if (!name.endsWith(".json")) continue;
      try {
        const sig = parseSignature(JSON.parse(fs.readFileSync(path.join(this.folder, name), "utf8")));
        if (sig && SAFE_ID.test(sig.id)) out.push(sig);
      } catch {
        /* a damaged file is skipped, not deleted */
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  save(value: unknown): Signature {
    const sig = parseSignature(value);
    if (!sig || !SAFE_ID.test(sig.id)) throw new Error("That signature could not be saved.");
    const file = this.file(sig.id);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(sig));
    fs.renameSync(tmp, file);
    return sig;
  }

  delete(id: string): void {
    if (!SAFE_ID.test(id)) return;
    fs.rmSync(this.file(id), { force: true });
  }

  private file(id: string) {
    return path.join(this.folder, `${id}.json`);
  }
}
