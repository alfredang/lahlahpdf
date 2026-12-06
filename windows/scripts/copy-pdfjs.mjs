// Copies the files pdf.js loads at run time (character maps, standard fonts, image decoders,
// colour profiles) into public/pdfjs/, which Vite then copies into dist/. Run before `vite build`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "node_modules", "pdfjs-dist");
const out = path.join(root, "public", "pdfjs");
fs.rmSync(out, { recursive: true, force: true });
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  if (fs.existsSync(path.join(src, dir))) fs.cpSync(path.join(src, dir), path.join(out, dir), { recursive: true });
}
fs.copyFileSync(path.join(src, "LICENSE"), path.join(out, "LICENSE"));
console.log("pdf.js assets copied to public/pdfjs");
