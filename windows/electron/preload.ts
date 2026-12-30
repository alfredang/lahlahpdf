// The only bridge between the sandboxed window and the main process. Bundled as CommonJS
// (sandboxed preloads cannot be ES modules).
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { UpdateInfo } from "../shared/appUpdate";

export interface OpenedFile {
  path: string;
  name: string;
  bytes: Uint8Array;
}

const api = {
  initialFile: (): Promise<OpenedFile | null> => ipcRenderer.invoke("doc:initial"),
  openDialog: (): Promise<void> => ipcRenderer.invoke("doc:open-dialog"),
  openPath: (path: string): Promise<void> => ipcRenderer.invoke("doc:open-path", path),
  readFile: (path: string): Promise<OpenedFile> => ipcRenderer.invoke("doc:read", path),
  pick: (opts: { multi?: boolean; title?: string }): Promise<{ path: string; name: string; size: number }[]> => ipcRenderer.invoke("doc:pick", opts),
  save: (path: string, bytes: Uint8Array): Promise<string> => ipcRenderer.invoke("doc:save", path, bytes),
  saveAs: (opts: { defaultName: string; bytes: Uint8Array; title?: string; becomesDocument?: boolean; reveal?: boolean }): Promise<string | null> => ipcRenderer.invoke("doc:save-as", opts),
  openInNewWindow: (path: string): Promise<void> => ipcRenderer.invoke("doc:open-bytes-in-new-window", path),
  setState: (st: { hasDoc: boolean; dirty: boolean; title: string; path: string | null }): Promise<void> => ipcRenderer.invoke("doc:state", st),
  newWindow: (): Promise<void> => ipcRenderer.invoke("win:new"),
  closeWindow: (): Promise<void> => ipcRenderer.invoke("win:close"),
  print: (): Promise<boolean> => ipcRenderer.invoke("win:print"),
  recent: (): Promise<{ path: string; name: string; folder: string }[]> => ipcRenderer.invoke("app:recent"),
  info: (): Promise<{ version: string; platform: string; signaturesFolder: string }> => ipcRenderer.invoke("app:info"),
  updateState: (): Promise<UpdateInfo> => ipcRenderer.invoke("update:state"),
  updateInstall: (): Promise<void> => ipcRenderer.invoke("update:install"),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke("app:open-external", url),
  defaultAppSettings: (): Promise<void> => ipcRenderer.invoke("app:default-app"),
  showSignaturesFolder: (): Promise<void> => ipcRenderer.invoke("app:show-folder", "signatures"),
  listSignatures: (): Promise<unknown[]> => ipcRenderer.invoke("sig:list"),
  saveSignature: (sig: unknown): Promise<unknown> => ipcRenderer.invoke("sig:save", sig),
  deleteSignature: (id: string): Promise<void> => ipcRenderer.invoke("sig:delete", id),
  startPhone: (): Promise<{ url: string; qr: string }> => ipcRenderer.invoke("phone:start"),
  stopPhone: (): Promise<void> => ipcRenderer.invoke("phone:stop"),
  /** The path of a file dropped on the window. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  on(channel: "menu" | "doc:load" | "phone:signature" | "update", cb: (payload: unknown) => void): () => void {
    const fn = (_e: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  },
};

contextBridge.exposeInMainWorld("lahlah", api);

export type LahLahApi = typeof api;
