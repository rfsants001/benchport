import { useEffect, useState } from "react";
import { RotateCw, Square } from "lucide-react";
import { getRunState, runReadiness, sampleRun, type ReadinessStatus, type OutputEvent, type RunState, type Sample } from "../api";
import { TerminalView } from "./TerminalView";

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
  const [sample, setSample] = useState<Sample | null>(null);
  const [pending, setPending] = useState<"stop" | "restart">();
  const [error, setError] = useState("");
  const state = status?.state;
  const live = state === "running" || state === "starting";
  const exited = state === "stopped" || state === "completed" || state === "failed";
  const details = status && "detail" in status ? status.detail : undefined;

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const current = await getRunState(runId);
        if (disposed) return;
        setStatus(current);
        const next = current?.state === "running" && visible && workspaceVisible ? await sampleRun(runId) : null;
        if (!disposed) setSample(next);
        const check = visible && workspaceVisible ? await runReadiness(runId).catch(() => null) : null;
        if (!disposed) setReadiness(check);
      } catch {
        if (!disposed) {
          setSample(null);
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
  }, [runId, generation, visible, workspaceVisible, pending]);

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
        <div className="mono run-metrics" aria-label="Process tree metrics">
          <span>CPU {sample?.available ? sample.cpu_percent.toFixed(1) + "%" : "—"}</span>
          <span>RAM {sample?.available ? (sample.mem_bytes / 1048576).toFixed(0) + " MB" : "—"}</span>
          <span>PID {sample?.pid ?? "—"}</span>
          {readiness && <span title={readiness.method}>Port {readiness.port}</span>}
        </div>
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
      <TerminalView key={generation} runId={runId} label={projectName + " " + label} interactive={live && !pending} onOutputEvent={onOutputEvent} onOutputGap={onOutputGap} />
      <footer className="row wrap">
        <button disabled={!!pending} onClick={() => void act("restart")} aria-label={"Restart " + projectName}><RotateCw size={15} /> Restart</button>
        <button className="danger" disabled={!!pending || !live} onClick={() => void act("stop")} aria-label={"Stop " + projectName}><Square size={15} /> Stop</button>
        {exited && <button disabled={!!pending} onClick={onClose}>Close panel</button>}
      </footer>
    </article>
  );
}
