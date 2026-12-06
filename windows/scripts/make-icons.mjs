// Makes the Windows icons from the Mac app's 1024 px icon, so both apps share one drawing.
// The results in resources/ are committed; run this only after the Mac icon changes.
//   npm run icons        (macOS: uses sips)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const master = path.join(root, "..", "LahLahPDF", "Resources", "Assets.xcassets", "AppIcon.appiconset", "icon_1024.png");
const out = path.join(root, "resources");
fs.mkdirSync(out, { recursive: true });
const png = (size, file) => execFileSync("sips", ["-z", String(size), String(size), master, "--out", file], { stdio: "ignore" });

png(1024, path.join(out, "icon.png"));
png(256, path.join(out, "icon-256.png"));

// .ico: a directory of PNG images (Windows Vista and later read these directly).
const sizes = [16, 24, 32, 48, 64, 128, 256];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-ico-"));
const images = sizes.map((s) => {
  const f = path.join(tmp, `${s}.png`);
  png(s, f);
  return fs.readFileSync(f);
});
fs.rmSync(tmp, { recursive: true, force: true });
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const at = 6 + 16 * i;
  header.writeUInt8(s === 256 ? 0 : s, at);
  header.writeUInt8(s === 256 ? 0 : s, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(images[i].length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
fs.writeFileSync(path.join(out, "icon.ico"), Buffer.concat([header, ...images]));
fs.copyFileSync(path.join(out, "icon-256.png"), path.join(root, "public", "favicon.png"));
console.log("icons written to resources/");
