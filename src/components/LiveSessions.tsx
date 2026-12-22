import { useEffect, useRef, useState } from "react";
import { runReadiness, type ResourceTree, type SessionItem } from "../api";
import { t, language } from "../i18n";
import {
  activeRun,
  canClose,
  itemState,
  sessionRows,
  sharedRuns,
  type Frame,
  type LiveSession,
  type SessionAction,
} from "../live";
import { summarize } from "../telemetry";
import { RunMetrics } from "./RunMetrics";
import "./LiveSessions.css";

export interface LiveControls {
  frame: Frame;
  selectedId?: string;
  select: (id?: string) => void;
  runStates: Record<string, string>;
  runs: { runId: string; label: string; projectName: string; port?: number }[];
  report: string;
  recentActivity: Pick<LiveSession, "id" | "name" | "activity">[];
  onItem: (session: LiveSession, action: SessionAction, id: string) => void;
}
type Props = LiveControls & {
  visible: boolean;
  sessions: LiveSession[];
  busy: boolean;
  onStop: (session: LiveSession) => void;
};
const clock = (value: number) => new Date(value).toLocaleTimeString(language(), { hour12: false });
function duration(start: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

function ResourceNumbers({ row }: { row?: ResourceTree }) {
  const sample = row && summarize([row]);
  return (
    <div className="live-values mono">
      <span>
        CPU <b>{sample ? sample.cpu_percent.toFixed(1) + "%" : "—"}</b>
      </span>
      <span>
        RAM <b>{sample ? Math.round(sample.mem_bytes / 1048576) + " MiB" : "—"}</b>
      </span>
      {!!row?.roots.length && (
        <small>
          PID {row.roots.join(", ")}
          {row.guest ? " · WSL / " + row.guest : ""}
        </small>
      )}
    </div>
  );
}

function Charts({
  session,
  frame,
  runStates,
}: {
  session: LiveSession;
  frame: Frame;
  runStates: LiveControls["runStates"];
}) {
  const rows = sessionRows(session, frame);
  const liveRuns = session.runs.filter((id) => activeRun(runStates[id]));
  const activeItems = Object.values(session.results).filter((r) => r.resource && r.resource.kind !== "closed");
  const total = liveRuns.length + activeItems.length;
  const measured = rows.filter(
    (row) => row.readings.length && (row.source.startsWith("owned:") || liveRuns.includes(row.source.slice(4))),
  ).length;
  const guest = session.guestSamples.some((p) => p.value);
  const host = session.samples.some((p) => p.value);
  return (
    <div className="live-charts">
      <div className="live-coverage mono">
        <span>
          {t("startedAt")} {clock(session.startedAt)}
        </span>
        <span>
          {t("elapsed")} {duration(session.startedAt, frame.at)}
        </span>
        <span>
          {measured < total ? t("partialCoverage") : t("measured")} {measured}/{total}
        </span>
      </div>
      {(!guest || host) && (
        <>
          {guest && <h3>{t("thisMachine")}</h3>}
          <RunMetrics samples={session.samples} live={!!total} interval={2000} />
        </>
      )}
      {guest && (
        <>
          <h3>WSL · {t("guestAverage")}</h3>
          <RunMetrics samples={session.guestSamples} live={!!total} interval={2000} />
        </>
      )}
    </div>
  );
}

function Readiness({ id }: { id: string }) {
  const [ready, setReady] = useState<boolean>();
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const value = await runReadiness(id).catch(() => null);
      if (active) {
        setReady(value?.ready);
        timer = setTimeout(poll, 3000);
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id]);
  return ready === undefined ? null : <> · {ready ? t("ready") : t("waitingForReadiness")}</>;
}

function Activity({ entries }: { entries: LiveSession["activity"] }) {
  return (
    <ol>
      {entries.map((entry, index) => (
        <li key={entries.length - index}>
          <time className="mono">{clock(entry.at)}</time> <strong>{entry.label}</strong> <span>{entry.message}</span>
        </li>
      ))}
    </ol>
  );
}

function SessionDetail({ session, props }: { session: LiveSession; props: Props }) {
  const { busy, sessions, runs, runStates, onItem, frame } = props;
  const shared = sharedRuns(session, sessions);
  const rows = sessionRows(session, frame);
  const explicit = new Set(Object.values(session.results).map((r) => r.runId));
  const listing: { item?: SessionItem; runId?: string }[] = [
    ...(session.original?.items ?? []).map((item) => ({ item, runId: session.results[item.id]?.runId })),
    ...session.runs.filter((id) => !explicit.has(id)).map((runId) => ({ runId })),
  ];
  return (
    <>
      <div className="live-overview">
        <div className="row wrap">
          <span className="eyebrow">
            {t("sessionInstance")} / {session.id.slice(0, 8)}
          </span>
          <button className="danger" disabled={busy} onClick={() => props.onStop(session)}>
            {t("stopSession")}
          </button>
        </div>
        <Charts session={session} frame={frame} runStates={runStates} />
      </div>
      <section className="live-items">
        <h2>
          {t("sessionItemsTitle")} <small className="mono">[{listing.length}]</small>
        </h2>
        {listing.map(({ item, runId }) => {
          const run = runs.find((r) => r.runId === runId);
          const result = item && session.results[item.id];
          const state = runId && runStates[runId];
          const running = !!run && activeRun(state || undefined);
          const source = run ? "run:" + runId : result?.resource?.source;
          const row = rows.find((r) => r.source === source);
          const button = (action: SessionAction, text: string, target: string, style?: string) => (
            <button
              className={style}
              disabled={busy && action !== "terminal"}
              onClick={() => onItem(session, action, target)}
            >
              {text}
            </button>
          );
          const status =
            run && runId
              ? itemState({
                  status: running
                    ? "running"
                    : state === "failed"
                      ? "failed"
                      : state === "completed"
                        ? "completed"
                        : "stopped",
                })
              : itemState(result);
          return (
            <article className="live-item" key={item?.id ?? runId}>
              <div className="live-label">
                <strong>{item?.label ?? run?.label}</strong>
                <small className="mono">
                  {run
                    ? run.projectName + " · " + run.label
                    : item &&
                      {
                        url: t("webLink"),
                        installed_app: t("installedApp"),
                        folder: t("folder"),
                        file: t("file"),
                        run_profile: t("runProfile"),
                      }[item.kind]}
                </small>
                <span className={running || canClose(result) ? "live-good" : "muted"}>
                  {status}
                  {running && run?.port && props.visible && <Readiness id={run.runId} />}
                  {runId && shared.has(runId) ? " · " + t("sharedRun") : ""}
                </span>
                {result?.detail && <small>{result.detail}</small>}
              </div>
              <ResourceNumbers row={row} />
              <div className="live-actions">
                {run && runId ? (
                  <>
                    {button("terminal", t("seeTerminal"), runId)}
                    {button("restart", t("restart"), runId)}
                    {running && button("stop", shared.has(runId) ? t("detachItem") : t("stop"), runId, "danger")}
                  </>
                ) : (
                  item && (
                    <>
                      {canClose(result) ? (
                        <>
                          {button("focus", t("focusItem"), item.id)}
                          {button(
                            "close",
                            result?.resource?.kind === "link" ? t("closeLink") : t("closeWindow"),
                            item.id,
                            "danger",
                          )}
                        </>
                      ) : (
                        result?.resource?.kind !== "ambiguous" &&
                        result?.resource?.kind !== "pending" &&
                        button(
                          "open",
                          result?.status === "failed" || result?.status === "blocked"
                            ? t("retry")
                            : result?.resource
                              ? t("reopenItem")
                              : t("openItem"),
                          item.id,
                        )
                      )}
                      {result?.resource &&
                        result.resource.kind !== "closed" &&
                        button("detach", t("detachItem"), item.id)}
                    </>
                  )
                )}
              </div>
            </article>
          );
        })}
        {listing.some(({ item }) => item && session.results[item.id]?.resource) && (
          <p className="muted">{t("externalExplanation")}</p>
        )}
      </section>
      <section className="live-activity">
        <h2>{t("sessionActivity")}</h2>
        <Activity entries={session.activity} />
      </section>
    </>
  );
}

export function LiveSessions(props: Props) {
  const { sessions, frame, selectedId, report, select, visible } = props;
  const chosen = sessions.find((s) => s.id === selectedId);
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<string>();
  useEffect(() => {
    if (!visible) return;
    if (chosen && last.current !== chosen.id) root.current?.focus();
    else if (!chosen && last.current) {
      const previous = last.current;
      const trigger = Array.from(root.current?.querySelectorAll<HTMLButtonElement>("[data-launch]") ?? []).find(
        (btn) => btn.dataset.launch === previous,
      );
      (trigger ?? root.current)?.focus();
    }
    last.current = chosen?.id;
  }, [chosen?.id, visible]);
  return (
    <div className="live-sessions" ref={root} tabIndex={-1}>
      {frame.error && sessions.length > 0 && <p role="alert">{t("unableToSampleProcessesRetrying")}</p>}
      {chosen ? (
        <SessionDetail session={chosen} props={props} />
      ) : (
        <>
          {report && (
            <p className="notice" role="status">
              {report}
            </p>
          )}
          {props.recentActivity.length > 0 && (
            <details className="live-activity live-recent">
              <summary>
                {t("recentSessions")} · {props.recentActivity.length}
              </summary>
              {props.recentActivity.map((s) => (
                <details key={s.id}>
                  <summary>
                    {s.name} · {clock(s.activity[0].at)}
                  </summary>
                  <Activity entries={s.activity} />
                </details>
              ))}
            </details>
          )}
          {sessions.length > 0 && (
            <>
              <h2>
                {t("activeSessions")} <small className="mono">[{sessions.length}]</small>
              </h2>
              <div className="live-grid">
                {sessions.map((session) => (
                  <article className="live-card" key={session.id}>
                    <div className="live-heading">
                      <h3>{session.name}</h3>
                      <span className="eyebrow">
                        {Object.values(session.results).some((r) => r.status === "failed" || r.status === "blocked")
                          ? t("needsReview")
                          : Object.values(session.results).some((r) => r.status === "opening")
                            ? t("openingLabel")
                            : session.runs.some((id) => activeRun(props.runStates[id])) ||
                                Object.values(session.results).some((r) => r.status === "running")
                              ? t("badge_running")
                              : Object.values(session.results).some((r) => r.status === "dispatched")
                                ? t("requestSent")
                                : t("badge_completed")}
                      </span>
                    </div>
                    <Charts session={session} frame={frame} runStates={props.runStates} />
                    <div className="live-actions">
                      <button data-launch={session.id} className="primary" onClick={() => select(session.id)}>
                        {t("viewSession")}
                      </button>
                      <button disabled={props.busy} onClick={() => props.onStop(session)}>
                        {t("stopSession")}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
