// LahLah PDF for Windows (Electron main process).
//
// One window per document. The window's code is served from app://lahlah/ (the built dist/ folder),
// runs sandboxed with no Node access, and reaches files, signatures and the phone server only
// through the calls in preload.ts.
//
// Where things live once installed:
//   signatures  %APPDATA%\LahLah PDF\Signatures\*.json   (macOS: ~/Library/Application Support/LahLah PDF/…)
//   recent      %APPDATA%\LahLah PDF\recent.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserWindow, Menu, app, dialog, ipcMain, protocol, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from "electron";
import QRCode from "qrcode";
import { startPhoneServer, type PhoneSession } from "./phoneServer";
import { DOWNLOAD_PAGE, updateText } from "../shared/appUpdate";
import { SignatureStore } from "./signatureStore";
import { createUpdates } from "./updates";

const NAME = "LahLah PDF";
const REPO = "https://github.com/alfredang/lahlahpdf";
const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, ".."); // holds dist/ and app-dist/
const distDir = path.join(appRoot, "dist");
const isMac = process.platform === "darwin";

app.setName(NAME);
// Tests only: keep signatures and recent files out of the real settings folder.
if (process.env.LAHLAH_PDF_USER_DATA) app.setPath("userData", process.env.LAHLAH_PDF_USER_DATA);
if (process.platform === "win32") app.setAppUserModelId("com.tertiaryinfotech.lahlahpdf");

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);

interface WinState {
  win: BrowserWindow;
  pending: string | null; // file to load once the window asks for it
  hasDoc: boolean;
  dirty: boolean;
  title: string;
  path: string | null;
  forceClose: boolean;
  phone: PhoneSession | null;
}

const windows = new Map<number, WinState>(); // by webContents id
let signatures: SignatureStore;
let readyToOpen = false;
const queued: string[] = []; // files handed to the app before it was ready

// ---------- Updates ----------

const updateFile = () => path.join(app.getPath("userData"), "updates.json");
function autoUpdate(): boolean {
  try {
    return JSON.parse(fs.readFileSync(updateFile(), "utf8")).auto !== false;
  } catch {
    return true;
  }
}
const { updates, info: updateInfo } = createUpdates({
  auto: autoUpdate,
  changed: (info) => {
    for (const s of windows.values()) if (!s.win.isDestroyed()) s.win.webContents.send("update", info);
  },
});

/** Help › Check for Updates…: checks and says how it went. */
async function checkForUpdates() {
  await updates.check();
  const { status } = updates.state;
  const action = status === "ready" ? "Restart to Update" : status === "available" ? "Download and Install" : status === "error" ? "Open the Download Page" : null;
  const { response } = await dialog.showMessageBox({
    type: status === "error" ? "warning" : "info",
    title: NAME,
    message: updateText(updates.state),
    detail: `This is version ${app.getVersion()}.${status === "downloading" ? " You can keep working. Restart to update appears when it is ready." : ""}`,
    buttons: action ? [action, "Not Now"] : ["OK"],
    cancelId: action ? 1 : 0,
    noLink: true,
  });
  if (!action || response !== 0) return;
  if (status === "ready") updates.install();
  else if (status === "available") void updates.download();
  else void shell.openExternal(DOWNLOAD_PAGE);
}

// ---------- Files ----------

const isPdfPath = (p: unknown): p is string => typeof p === "string" && /\.pdf$/i.test(p) && path.isAbsolute(p);

function pdfArgs(argv: string[]): string[] {
  return argv.slice(1).filter((a) => !a.startsWith("-") && isPdfPath(a) && fs.existsSync(a));
}

function recentFile() {
  return path.join(app.getPath("userData"), "recent.json");
}

function readRecent(): string[] {
  try {
    const list = JSON.parse(fs.readFileSync(recentFile(), "utf8"));
    return Array.isArray(list) ? list.filter((p) => isPdfPath(p) && fs.existsSync(p)) : [];
  } catch {
    return [];
  }
}

function addRecent(p: string) {
  const list = [p, ...readRecent().filter((x) => x.toLowerCase() !== p.toLowerCase())].slice(0, 10);
  try {
    fs.writeFileSync(recentFile(), JSON.stringify(list));
  } catch {
    /* recent files are a convenience only */
  }
  app.addRecentDocument(p);
}

function readPdf(p: string) {
  if (!isPdfPath(p)) throw new Error("Only PDF files can be opened.");
  const bytes = fs.readFileSync(p);
  return { path: p, name: path.basename(p), bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
}

function writeAtomic(p: string, bytes: Uint8Array) {
  const tmp = path.join(path.dirname(p), `.${path.basename(p)}.${process.pid}.lahlah-tmp`);
  fs.writeFileSync(tmp, bytes);
  try {
    fs.renameSync(tmp, p);
  } catch (e) {
    // Windows refuses to rename over a file another program holds open; write in place instead.
    try {
      fs.writeFileSync(p, bytes);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    if (!fs.existsSync(p)) throw e;
  }
}

// ---------- Windows ----------

function stateFor(e: IpcMainInvokeEvent): WinState {
  const s = windows.get(e.sender.id);
  if (!s) throw new Error("No window");
  return s;
}

function focusedState(): WinState | undefined {
  const w = BrowserWindow.getFocusedWindow();
  return w ? windows.get(w.webContents.id) : [...windows.values()][0];
}

function createWindow(file: string | null = null): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: NAME,
    backgroundColor: "#f3f1eb",
    icon: isMac ? undefined : path.join(here, "icon.png"),
    show: false,
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  const id = win.webContents.id;
  const state: WinState = { win, pending: file, hasDoc: !!file, dirty: false, title: NAME, path: file, forceClose: false, phone: null };
  windows.set(id, state);

  win.once("ready-to-show", () => win.show());
  win.on("close", (e) => {
    if (!state.dirty || state.forceClose) return;
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: ["Save", "Don't Save", "Cancel"],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      title: NAME,
      message: `Do you want to save the changes you made to "${state.title}"?`,
      detail: "Your changes will be lost if you don't save them.",
    });
    if (choice === 0) win.webContents.send("menu", "save-and-close");
    else if (choice === 1) {
      state.forceClose = true;
      win.close();
    } else updates.stayed();
  });
  win.on("closed", () => {
    state.phone?.stop();
    windows.delete(id);
  });

  // The window only ever shows the app itself. Links open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("app://lahlah/")) event.preventDefault();
  });

  void win.loadURL("app://lahlah/index.html");
  return win;
}

/** Opens files: into `into` if it has no document yet, otherwise each in a new window. */
function openFiles(files: string[], into?: WinState) {
  for (const f of files) {
    if (!isPdfPath(f)) continue;
    // Already open? Bring that window forward.
    const open = [...windows.values()].find((s) => s.path && s.path.toLowerCase() === f.toLowerCase());
    if (open) {
      if (open.win.isMinimized()) open.win.restore();
      open.win.focus();
      continue;
    }
    if (into && !into.hasDoc) {
      into.hasDoc = true;
      into.path = f;
      into.win.webContents.send("doc:load", readPdf(f));
      addRecent(f);
      into = undefined;
    } else {
      createWindow(f);
      addRecent(f);
    }
  }
}

// ---------- Calls from the window (preload.ts) ----------

function registerIpc() {
  ipcMain.handle("doc:initial", (e) => {
    const s = stateFor(e);
    const p = s.pending;
    s.pending = null;
    if (!p) return null;
    try {
      return readPdf(p);
    } catch (err) {
      s.hasDoc = false;
      s.path = null;
      throw err;
    }
  });

  ipcMain.handle("doc:open-dialog", async (e) => {
    const s = stateFor(e);
    const r = await dialog.showOpenDialog(s.win, { title: "Open PDF", filters: [{ name: "PDF documents", extensions: ["pdf"] }], properties: ["openFile", "multiSelections"] });
    if (!r.canceled) openFiles(r.filePaths, s);
  });

  ipcMain.handle("doc:open-path", (e, p: string) => {
    if (!fs.existsSync(p)) throw new Error("That file is no longer there.");
    openFiles([p], stateFor(e));
  });

  ipcMain.handle("doc:read", (_e, p: string) => readPdf(p));

  ipcMain.handle("doc:pick", async (e, opts: { multi?: boolean; title?: string }) => {
    const r = await dialog.showOpenDialog(stateFor(e).win, {
      title: opts?.title ?? "Choose PDFs",
      filters: [{ name: "PDF documents", extensions: ["pdf"] }],
      properties: opts?.multi ? ["openFile", "multiSelections"] : ["openFile"],
    });
    return r.canceled ? [] : r.filePaths.map((p) => ({ path: p, name: path.basename(p), size: fs.statSync(p).size }));
  });

  ipcMain.handle("doc:save", (e, p: string, bytes: Uint8Array) => {
    if (!isPdfPath(p)) throw new Error("Choose a file name ending in .pdf.");
    writeAtomic(p, bytes);
    const s = stateFor(e);
    s.path = p;
    addRecent(p);
    return p;
  });

  ipcMain.handle("doc:save-as", async (e, opts: { defaultName: string; bytes: Uint8Array; title?: string; becomesDocument?: boolean; reveal?: boolean }) => {
    const s = stateFor(e);
    const dir = s.path ? path.dirname(s.path) : app.getPath("documents");
    const r = await dialog.showSaveDialog(s.win, { title: opts.title ?? "Save PDF", defaultPath: path.join(dir, opts.defaultName), filters: [{ name: "PDF document", extensions: ["pdf"] }] });
    if (r.canceled || !r.filePath) return null;
    const target = /\.pdf$/i.test(r.filePath) ? r.filePath : `${r.filePath}.pdf`;
    writeAtomic(target, opts.bytes);
    if (opts.becomesDocument) {
      s.path = target;
      s.hasDoc = true;
      addRecent(target);
    }
    if (opts.reveal) shell.showItemInFolder(target);
    return target;
  });

  ipcMain.handle("doc:open-bytes-in-new-window", (_e, p: string) => {
    if (isPdfPath(p) && fs.existsSync(p)) openFiles([p]);
  });

  ipcMain.handle("doc:state", (e, st: { hasDoc: boolean; dirty: boolean; title: string; path: string | null }) => {
    const s = stateFor(e);
    s.hasDoc = st.hasDoc;
    s.dirty = st.dirty;
    s.title = st.title || NAME;
    s.path = st.path;
    s.win.setTitle(st.hasDoc ? `${s.title}${st.dirty ? " (edited)" : ""} - ${NAME}` : NAME);
    if (isMac) {
      s.win.setDocumentEdited(st.dirty);
      if (st.path) s.win.setRepresentedFilename(st.path);
    }
  });

  ipcMain.handle("win:new", () => void createWindow());
  ipcMain.handle("win:close", (e) => {
    const s = stateFor(e);
    s.forceClose = true;
    s.win.close();
  });
  ipcMain.handle("win:print", (e) => {
    const s = stateFor(e);
    return new Promise<boolean>((resolve) => s.win.webContents.print({ printBackground: false, margins: { marginType: "none" } }, (ok) => resolve(ok)));
  });

  ipcMain.handle("app:recent", () => readRecent().map((p) => ({ path: p, name: path.basename(p), folder: path.dirname(p) })));
  ipcMain.handle("app:info", () => ({ version: app.getVersion(), platform: process.platform, signaturesFolder: signatures.folder }));
  ipcMain.handle("update:state", () => updateInfo());
  ipcMain.handle("update:install", () => updates.install());
  ipcMain.handle("app:open-external", (_e, url: string) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
  });
  ipcMain.handle("app:default-app", () => openDefaultAppSettings());
  ipcMain.handle("app:show-folder", (_e, which: "signatures") => {
    if (which === "signatures") void shell.openPath(signatures.folder);
  });

  ipcMain.handle("sig:list", () => signatures.list());
  ipcMain.handle("sig:save", (_e, sig: unknown) => signatures.save(sig));
  ipcMain.handle("sig:delete", (_e, id: string) => signatures.delete(id));

  ipcMain.handle("phone:start", async (e) => {
    const s = stateFor(e);
    s.phone?.stop();
    const sender = e.sender;
    s.phone = await startPhoneServer((strokes) => {
      if (!sender.isDestroyed()) sender.send("phone:signature", strokes);
    });
    const qr = await QRCode.toDataURL(s.phone.url, { margin: 1, width: 320, errorCorrectionLevel: "M", color: { dark: "#1c1b19", light: "#ffffff" } });
    return { url: s.phone.url, qr };
  });
  ipcMain.handle("phone:stop", (e) => {
    const s = stateFor(e);
    s.phone?.stop();
    s.phone = null;
  });
}

function openDefaultAppSettings() {
  if (process.platform === "win32") void shell.openExternal("ms-settings:defaultapps");
  else
    void dialog.showMessageBox({
      type: "info",
      message: "Make LahLah PDF your PDF app",
      detail: "In Finder, select any PDF, choose File > Get Info, set Open with: LahLah PDF, then click Change All.",
    });
}

// ---------- Menu ----------

function send(cmd: string) {
  focusedState()?.win.webContents.send("menu", cmd);
}

function buildMenu() {
  const item = (label: string, cmd: string, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => send(cmd) });
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" } as MenuItemConstructorOptions] : []),
    {
      label: "&File",
      submenu: [
        { label: "New Window", accelerator: "CmdOrCtrl+N", click: () => void createWindow() },
        { label: "Open…", accelerator: "CmdOrCtrl+O", click: () => send("open") },
        { type: "separator" },
        item("Save", "save", "CmdOrCtrl+S"),
        item("Save As…", "save-as", "CmdOrCtrl+Shift+S"),
        item("Export Flattened Copy…", "export-flattened", "CmdOrCtrl+Shift+E"),
        { type: "separator" },
        item("Combine PDFs…", "combine", "CmdOrCtrl+Shift+M"),
        { type: "separator" },
        item("Print…", "print", "CmdOrCtrl+P"),
        { type: "separator" },
        { role: "close", label: "Close Window" },
        ...(isMac ? [] : [{ type: "separator" } as MenuItemConstructorOptions, { role: "quit", label: "Exit" } as MenuItemConstructorOptions]),
      ],
    },
    {
      label: "&Edit",
      submenu: [
        item("Undo", "undo", "CmdOrCtrl+Z"),
        item("Redo", "redo", isMac ? "Cmd+Shift+Z" : "Ctrl+Y"),
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        { type: "separator" },
        item("Delete Annotation", "delete"),
        item("Edit Text", "edit-text", "CmdOrCtrl+Shift+T"),
        { type: "separator" },
        item("Find…", "find", "CmdOrCtrl+F"),
      ],
    },
    {
      label: "&View",
      submenu: [
        item("Zoom In", "zoom-in", "CmdOrCtrl+="),
        item("Zoom Out", "zoom-out", "CmdOrCtrl+-"),
        item("Actual Size", "zoom-actual", "CmdOrCtrl+0"),
        item("Zoom to Fit", "zoom-fit", "CmdOrCtrl+9"),
        { type: "separator" },
        item("Single Page", "mode-single"),
        item("Continuous Scroll", "mode-continuous"),
        item("Two Pages", "mode-two"),
        { type: "separator" },
        item("Show or Hide Page Thumbnails", "toggle-sidebar", "CmdOrCtrl+Shift+B"),
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "&Sign",
      submenu: [
        item("Sign Document…", "sign", "CmdOrCtrl+Shift+G"),
        item("Manage Signatures…", "manage-signatures"),
        { type: "separator" },
        item("Export Flattened Copy…", "export-flattened"),
      ],
    },
    ...(isMac ? [{ role: "windowMenu" } as MenuItemConstructorOptions] : []),
    {
      label: "&Help",
      role: "help",
      submenu: [
        { label: "Make LahLah PDF My PDF App…", click: () => openDefaultAppSettings() },
        { label: "Open Signatures Folder", click: () => void shell.openPath(signatures.folder) },
        { type: "separator" },
        { label: "LahLah PDF on GitHub", click: () => void shell.openExternal(REPO) },
        { type: "separator" },
        { label: "Check for Updates…", click: () => void checkForUpdates() },
        {
          label: "Update Automatically",
          type: "checkbox",
          checked: autoUpdate(),
          click: (item) => {
            fs.writeFileSync(updateFile(), JSON.stringify({ auto: item.checked }));
            updates.autoChanged();
          },
        },
        { type: "separator" },
        {
          label: "About LahLah PDF",
          click: () =>
            void dialog.showMessageBox({
              type: "info",
              title: NAME,
              message: `${NAME} ${app.getVersion()}`,
              detail: `Read, edit, combine and sign PDFs.\n\nSignatures: ${signatures.folder}\n\n© 2026 Tertiary Infotech Academy Pte Ltd`,
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- Serving the window's code ----------

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".icc": "application/octet-stream",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

function serveApp() {
  protocol.handle("app", async (req) => {
    const { pathname } = new URL(req.url);
    const rel = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
    const file = path.normalize(path.join(distDir, rel));
    if (!file.startsWith(distDir + path.sep)) return new Response("Not found", { status: 404 });
    try {
      const body = await fs.promises.readFile(file);
      return new Response(body, { headers: { "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream", "Content-Security-Policy": CSP } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

// ---------- Start ----------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // A second launch (double-clicking another PDF) hands its files to this one.
  app.on("second-instance", (_e, argv) => {
    const files = pdfArgs(argv);
    if (files.length) openFiles(files, [...windows.values()].find((s) => !s.hasDoc));
    else {
      const s = focusedState();
      if (s) {
        if (s.win.isMinimized()) s.win.restore();
        s.win.focus();
      } else createWindow();
    }
  });
  // macOS hands files over with an event instead of argv.
  app.on("open-file", (e, p) => {
    e.preventDefault();
    if (readyToOpen) openFiles([p], [...windows.values()].find((s) => !s.hasDoc));
    else queued.push(p);
  });

  app
    .whenReady()
    .then(() => {
      signatures = new SignatureStore(path.join(app.getPath("userData"), "Signatures"));
      serveApp();
      registerIpc();
      buildMenu();
      readyToOpen = true;
      const files = [...queued, ...pdfArgs(process.argv)];
      if (files.length) openFiles(files);
      else createWindow();
      updates.start();
      smokeShot();
    })
    .catch((e) => {
      dialog.showErrorBox(`${NAME} could not start`, e instanceof Error ? e.message : String(e));
      app.exit(1);
    });
}

app.on("window-all-closed", () => {
  if (!isMac) app.quit();
});
app.on("activate", () => {
  if (windows.size === 0) createWindow();
});

/** Build check only: LAHLAH_PDF_SMOKE_SHOT=/path.png saves a picture of the first window, then quits. */
function smokeShot() {
  const shot = process.env.LAHLAH_PDF_SMOKE_SHOT;
  if (!shot) return;
  setTimeout(async () => {
    try {
      const s = [...windows.values()][0];
      if (s) fs.writeFileSync(shot, (await s.win.webContents.capturePage()).toPNG());
    } finally {
      app.exit(0);
    }
  }, Number(process.env.LAHLAH_PDF_SMOKE_DELAY) || 4000);
}
