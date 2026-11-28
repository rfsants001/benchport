import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { onOutput, resizeRun, sendInput } from "../api";

/**
 * Live terminal bound to a single run. Output arrives as tagged events from the
 * core supervisor; keystrokes are forwarded to the owning process (P11). The
 * component filters events to its own `runId` so Split panels stay independent.
 */
export function TerminalView({ runId }: { runId: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    const term = new Terminal({
      convertEol: true,
      fontFamily: '"Adwaita Mono", ui-monospace, monospace',
      fontSize: 13,
      theme: {
        background:
          getComputedStyle(document.documentElement).getPropertyValue("--term-bg").trim() || "#201f28",
        foreground:
          getComputedStyle(document.documentElement).getPropertyValue("--term-text").trim() || "#f0e9d8",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();

    const doResize = () => {
      try {
        fit.fit();
        resizeRun(runId, term.rows, term.cols).catch(() => {});
      } catch {
        /* element not measurable yet */
      }
    };
    doResize();
    const ro = new ResizeObserver(doResize);
    ro.observe(hostRef.current);

    // Forward keystrokes to the owning process only.
    const dataSub = term.onData((data) => {
      sendInput(runId, data).catch(() => {});
    });

    // Display output tagged for this run.
    let unlisten: (() => void) | undefined;
    onOutput((payload) => {
      if (payload.run_id === runId) {
        term.write(payload.event.text);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      dataSub.dispose();
      ro.disconnect();
      unlisten?.();
      term.dispose();
    };
  }, [runId]);

  return <div ref={hostRef} style={{ width: "100%", height: "100%" }} />;
}
