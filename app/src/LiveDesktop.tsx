import { useEffect, useRef, useState } from "react";

/** The bots' screen, live. Mount it to connect, unmount it to let go. */
export function LiveDesktop() {
  const host = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<{ text: string; ended: boolean } | null>(null);

  useEffect(() => {
    const target = host.current;
    if (!target) return;
    let client: { disconnect: () => void } | null = null;
    let cancelled = false;
    const show = (text: string, ended: boolean) => {
      if (!cancelled) setStatus(text ? { text, ended } : null);
    };

    show("Connecting to the computer…", false);
    (async () => {
      const { default: RFB } = await import("@novnc/novnc");
      if (cancelled) return;
      const rfb = new RFB(target, `ws://${location.host}/api/desktop/ws`);
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.background = "transparent";
      rfb.addEventListener("connect", () => {
        show("", false);
        rfb.focus();
      });
      rfb.addEventListener("disconnect", () => show("The computer disconnected.", true));
      client = rfb;
    })().catch(() => show("Could not open the computer.", true));

    return () => {
      cancelled = true;
      client?.disconnect();
      target.replaceChildren();
    };
  }, [attempt]);

  return (
    <div className="vnc-wrap">
      <div className="vnc-host" ref={host} />
      {status && (
        <div className="vnc-status" role="status">
          {status.text}
          {status.ended && (
            <button type="button" className="btn primary" onClick={() => setAttempt((n) => n + 1)}>
              Reconnect
            </button>
          )}
        </div>
      )}
    </div>
  );
}
