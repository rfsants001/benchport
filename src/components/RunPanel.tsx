import { diagnostic, t, statusLabel } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ExternalLink, RotateCw, Square } from "lucide-react";
import {
  getRunState,
  runReadiness,
  sampleRun,
  type ReadinessStatus,
  type OutputEvent,
  type RunState,
  type Sample,
} from "../api";
const TerminalView = lazy(() => import("./TerminalView").then((module) => ({ default: module.TerminalView })));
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
  onStatus: (state: RunState["state"]) => void;
}

export function RunPanel({
  runId,
  label,
  projectName,
  generation,
  commandLine,
  directory,
  visible,
  active,
  workspaceVisible,
  onFocus,
  onOutputEvent,
  onOutputGap,
  onStop,
  onRestart,
  onClose,
  onStatus,
}: Props) {
  const [snapshot, setSnapshot] = useState<{ run: string; status: RunState | null }>();
  const [probe, setProbe] = useState<{ run: string; result: ReadinessStatus | null }>();
  const [metrics, setMetrics] = useState<{ run: string; samples: { at: number; value: Sample | null }[] }>();
  const [address, setAddress] = useState<{ run: string; url: string }>();
  const output = useRef({ run: "", tail: "" });
  const distro = directory.replace(/\//g, "\\").match(/^\\\\(?:\?\\UNC\\)?wsl(?:\.localhost|\$)\\([^\\]+)/i)?.[1];
  const run = runId + ":" + generation;
  const samples = metrics?.run === run ? metrics.samples : [];
  const sample = samples[samples.length - 1]?.value;
  const [pending, setPending] = useState<"stop" | "restart">();
  const [error, setError] = useState("");
  const status = snapshot?.run === run ? snapshot.status : null;
  const readiness = probe?.run === run ? probe.result : null;
  const state = status?.state;
  const waiting = !!pending || state === "starting" || (state === "running" && readiness?.ready === false);
  useEffect(() => {
    if (state) onStatus(state);
  }, [state, run]);
  const live = state === "running" || state === "starting";
  const exited = state === "stopped" || state === "completed" || state === "failed";
  const details = status && "detail" in status ? status.detail : undefined;

  const browserUrl =
    state === "running" && !pending
      ? address?.run === run
        ? address.url
        : readiness?.ready && readiness.method === "HTTP health"
          ? "http://127.0.0.1:" + readiness.port
          : null
      : null;

  useEffect(() => {
    function record(sample: Sample | null) {
      setMetrics((previous) => ({
        run,
        samples: [
          ...(previous?.run === run ? previous.samples.slice(1 - SAMPLE_COUNT) : []),
          { at: Date.now(), value: sample },
        ],
      }));
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const current = await getRunState(runId);
        if (disposed) return;
        setSnapshot({ run, status: current });
        if (current?.state === "running" && visible && workspaceVisible) {
          const next = await sampleRun(runId).catch(() => null);
          if (!disposed) record(next?.available ? next : null);
        }
        const check = visible && workspaceVisible ? await runReadiness(runId).catch(() => null) : null;
        if (!disposed) setProbe({ run, result: check });
      } catch {
        if (!disposed) {
          if (visible && workspaceVisible) record(null);
          setProbe(undefined);
          setSnapshot(undefined);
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
        setAddress((previous) => (previous?.run === run && previous.url === url ? previous : { run, url }));
        break;
      }
    }
  }

  async function act(action: "stop" | "restart") {
    setPending(action);
    setError("");
    try {
      await (action === "stop" ? onStop : onRestart)();
      // Clearing pending schedules a fresh poll, also after a generation change.
    } catch (cause) {
      setError(diagnostic(cause));
    } finally {
      setPending(undefined);
    }
  }

  return (
    <article
      className={"run-panel" + (active ? " active" : "")}
      hidden={!visible}
      onFocus={onFocus}
      aria-label={projectName + " " + t("execution")}
    >
      <header>
        <div className="row wrap">
          <h2>{projectName}</h2>
          <span
            key={pending ?? `${state}-${readiness?.ready}`}
            className={"state-badge " + (state ?? "")}
            role="status"
            data-working={waiting || undefined}
          >
            {pending === "stop"
              ? t("stopping")
              : pending === "restart"
                ? t("restarting")
                : state === "running" && readiness
                  ? readiness.ready
                    ? t("ready")
                    : t("waitingForReadiness")
                  : state
                    ? statusLabel(state)
                    : t("statusUnavailable")}
            {details?.code != null && " · " + t("exitCode") + " " + details.code}
          </span>
        </div>
        <div className="row wrap mono run-metadata">
          <span>
            {distro ? t("wsl") + " " + distro + " " + t("linux") : t("localLabel")}
            {" " + t("pid") + " "}
            {live ? (sample?.pid ?? t("nA")) : "—"}
          </span>
          {distro && <span>{live && !sample ? t("guestMetricsUnavailable") : t("guestTreeLifetimeAverageCpu")}</span>}
          {readiness && (
            <span title={readiness.method}>
              {t("port") + " "}
              {readiness.port}
            </span>
          )}
        </div>
        <RunMetrics samples={samples} live={live} />
      </header>
      <details className="run-details">
        <summary>{t("details")}</summary>
        <dl>
          <dt>{t("profile")}</dt>
          <dd>{label}</dd>
          <dt>{t("command")}</dt>
          <dd className="mono path">{commandLine}</dd>
          <dt>{t("directory")}</dt>
          <dd className="mono path">{directory}</dd>
        </dl>
      </details>
      {error && (
        <p className="notice" role="alert">
          {diagnostic(error)}
        </p>
      )}
      <Suspense
        fallback={
          <div className="terminal-chassis" role="status" data-working>
            {t("loadingTerminal")}
          </div>
        }
      >
        <TerminalView
          key={generation}
          runId={runId}
          label={projectName + " " + label}
          interactive={live && !pending}
          onOutputEvent={captureOutput}
          onOutputGap={() => {
            output.current.tail = "";
            onOutputGap();
          }}
        />
      </Suspense>
      <footer className="row wrap">
        {browserUrl && (
          <button
            className="primary"
            title={browserUrl}
            onClick={() => {
              setError("");
              void invoke("open_local_url", { url: browserUrl }).catch((cause) => setError(diagnostic(cause)));
            }}
          >
            <ExternalLink size={15} />
            {" " + t("openInBrowser")}
          </button>
        )}
        <button disabled={!!pending} onClick={() => void act("restart")} aria-label={t("restart") + " " + projectName}>
          <RotateCw size={15} />
          {" " + t("restart")}
        </button>
        <button
          className="danger"
          disabled={!!pending || !live}
          onClick={() => void act("stop")}
          aria-label={t("stop") + " " + projectName}
        >
          <Square size={15} />
          {" " + t("stop")}
        </button>
        {exited && (
          <button disabled={!!pending} onClick={onClose}>
            {t("closePanel")}
          </button>
        )}
      </footer>
    </article>
  );
}
