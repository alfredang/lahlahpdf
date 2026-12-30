// LahLah family look: warm sand paper, dark ink, one ember accent.
import { useEffect, useState } from "react";
import type { UpdateInfo } from "../shared/appUpdate";
import { api } from "./api";

/** "Version 1.1.0 for Windows", with the restart button once a newer version is downloaded. */
export function VersionLine() {
  const [version, setVersion] = useState("");
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    void api.info().then((i) => setVersion(i.version));
    void api.updateState().then(setUpdate);
    return api.on("update", (info) => setUpdate(info as UpdateInfo));
  }, []);
  return (
    <div className="version-line">
      {update?.status === "ready" && (
        <>
          <span className="small">New version {update.version} is available.</span>
          <button className="link-btn" onClick={() => void api.updateInstall()}>
            Restart to update
          </button>
        </>
      )}
      <span className="muted small">Version {version} for Windows</span>
    </div>
  );
}
export function LahLahMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="lahlah-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="#fff" stroke="#e8743b" strokeWidth="2.6" />
      <path d="M8.5 19.5c1.6-4.8 3.4-7.6 4.6-7.6 1.6 0-1.4 8.6.4 8.6 1.3 0 2.2-4.4 3.4-4.4 1.1 0 .6 3.6 1.8 3.6.9 0 1.6-1.3 2.6-1.3.8 0 1 .8 2.2.8" fill="none" stroke="#1c1b19" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.5 23h15" stroke="#1c1b19" strokeWidth="1.3" strokeLinecap="round" opacity=".45" />
    </svg>
  );
}

export function BrandHeader() {
  return (
    <div className="brand-header">
      <LahLahMark size={24} />
      <span className="brand-name">LahLah PDF</span>
      <span className="badge">Local</span>
    </div>
  );
}
