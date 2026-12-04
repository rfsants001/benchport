import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, RotateCw, Square } from "lucide-react";
import { getRunState, runReadiness, sampleRun, type ReadinessStatus, type OutputEvent, type RunState, type Sample } from "../api";
import { TerminalView } from "./TerminalView";
import { RunMetrics, SAMPLE_COUNT } from "./RunMetrics";
import { localWebAddress } from "../localWebAddress";

interface Props {
  runId: string;
  label: string;
  projectName: string;
  generation: number;
  commandLine: string;
  directory: string;
  visible: boolean;
  active: boolean;
  workspaceVisible: boolean;
  onFocus: () => void;
  onOutputEvent: (event: OutputEvent) => void;
  onOutputGap: () => void;
  onStop: () => Promise<void>;
  onRestart: () => Promise<void>;
  onClose: () => void;
}

export function RunPanel({ runId, label, projectName, generation, commandLine, directory, visible, active, workspaceVisible, onFocus, onOutputEvent, onOutputGap, onStop, onRestart, onClose }: Props) {
  const [status, setStatus] = useState<RunState | null>(null);
  const [readiness, setReadiness] = useState<ReadinessStatus | null>(null);
  const [metrics, setMetrics] = useState<{ run: string; samples: (Sample | null)[] }>();
  const [address, setAddress] = useState<{ run: string; url: string }>();
  const output = useRef({ run: "", tail: "" });
  const run = runId + ":" + generation;
  const samples = metrics?.run === run ? metrics.samples : [];
  const sample = samples[samples.length - 1];
  const [pending, setPending] = useState<"stop" | "restart">();
  const [error, setError] = useState("");
  const state = status?.state;
  const live = state === "running" || state === "starting";
  const exited = state === "stopped" || state === "completed" || state === "failed";
  const details = status && "detail" in status ? status.detail : undefined;

  const browserUrl = state === "running" && !pending
    ? (address?.run === run ? address.url : readiness?.ready && readiness.method === "HTTP health"
      ? "http://127.0.0.1:" + readiness.port
      : null)
    : null;

  useEffect(() => {
    function record(sample: Sample | null) {
      setMetrics((previous) => ({
        run,
        samples: [...(previous?.run === run ? previous.samples.slice(1 - SAMPLE_COUNT) : []), sample],
      }));
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const current = await getRunState(runId);
        if (disposed) return;
        setStatus(current);
        if (current?.state === "running" && visible && workspaceVisible) {
          const next = await sampleRun(runId).catch(() => null);
          if (!disposed) record(next?.available ? next : null);
        }
        const check = visible && workspaceVisible ? await runReadiness(runId).catch(() => null) : null;
        if (!disposed) setReadiness(check);
      } catch {
        if (!disposed) {
          if (visible && workspaceVisible) record(null);
          setReadiness(null);
          setStatus(null);
        }
      } finally {
        if (!disposed) timer = setTimeout(update, visible && workspaceVisible ? 1000 : 3000);
      }
    }
    void update();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [runId, run, visible, workspaceVisible, pending]);

  function captureOutput(event: OutputEvent) {
    onOutputEvent(event);
    const log = output.current;
    if (log.run !== run) {
      log.run = run;
      log.tail = "";
    }
    const lines = (log.tail + event.text).split(/\r\n|[\r\n]/);
    log.tail = lines.pop()?.slice(-4096) ?? "";
    for (const line of lines) {
      const url = localWebAddress(line);
      if (url) {
        setAddress((previous) => previous?.run === run && previous.url === url ? previous : { run, url });
        break;
      }
    }
  }

  async function act(action: "stop" | "restart") {
    setPending(action);
    setError("");
    try {
      await (action === "stop" ? onStop : onRestart)();
      setStatus(await getRunState(runId));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPending(undefined);
    }
  }

  return (
    <article className={"run-panel" + (active ? " active" : "")} hidden={!visible} onFocus={onFocus} aria-label={projectName + " execution"}>
      <header>
        <div className="row wrap">
          <h2>{projectName}</h2>
          <span className={"state-badge " + (state ?? "")} role="status">
            {pending === "stop" ? "Stopping" : pending === "restart" ? "Restarting" : state === "running" && readiness ? (readiness.ready ? "Ready" : "Waiting for readiness") : state ?? "Status unavailable"}
            {details?.code != null && " · exit " + details.code}
          </span>
        </div>
        <div className="row wrap mono run-metadata">
          <span>PID {live ? sample?.pid ?? "—" : "—"}</span>
          {readiness && <span title={readiness.method}>Port {readiness.port}</span>}
        </div>
        <RunMetrics samples={samples} live={live} />
      </header>
      <details className="run-details">
        <summary>Details</summary>
        <dl>
          <dt>Profile</dt><dd>{label}</dd>
          <dt>Command</dt><dd className="mono path">{commandLine}</dd>
          <dt>Directory</dt><dd className="mono path">{directory}</dd>
        </dl>
      </details>
      {error && <p className="notice" role="alert">{error}</p>}
      <TerminalView key={generation} runId={runId} label={projectName + " " + label} interactive={live && !pending} onOutputEvent={captureOutput} onOutputGap={() => { output.current.tail = ""; onOutputGap(); }} />
      <footer className="row wrap">
        {browserUrl && <button className="primary" title={browserUrl} onClick={() => {
          setError("");
          void openUrl(browserUrl).catch((cause) => setError(String(cause)));
        }}><ExternalLink size={15} /> Open in browser</button>}
        <button disabled={!!pending} onClick={() => void act("restart")} aria-label={"Restart " + projectName}><RotateCw size={15} /> Restart</button>
        <button className="danger" disabled={!!pending || !live} onClick={() => void act("stop")} aria-label={"Stop " + projectName}><Square size={15} /> Stop</button>
        {exited && <button disabled={!!pending} onClick={onClose}>Close panel</button>}
      </footer>
    </article>
  );
}
