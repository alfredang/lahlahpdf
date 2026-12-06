// Bundles the Electron main process (ESM) and the preload bridge (CommonJS, required for a
// sandboxed preload) into app-dist/. Run after `vite build`; electron-builder packs dist/ and app-dist/.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "app-dist");
fs.rmSync(out, { recursive: true, force: true });

const common = { bundle: true, platform: "node", target: "node22", external: ["electron"], legalComments: "none", logLevel: "info" };
await build({
  ...common,
  entryPoints: [path.join(root, "electron", "main.ts")],
  outfile: path.join(out, "main.mjs"),
  format: "esm",
  banner: { js: 'import { createRequire as __lahlahRequire } from "node:module"; const require = __lahlahRequire(import.meta.url);' },
});
await build({ ...common, entryPoints: [path.join(root, "electron", "preload.ts")], outfile: path.join(out, "preload.cjs"), format: "cjs" });
fs.copyFileSync(path.join(root, "resources", "icon-256.png"), path.join(out, "icon.png"));
