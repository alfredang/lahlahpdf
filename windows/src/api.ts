// The calls the main process offers this window (electron/preload.ts).
import type { LahLahApi } from "../electron/preload";

export const api = (window as unknown as { lahlah: LahLahApi }).lahlah;
export type { OpenedFile } from "../electron/preload";
