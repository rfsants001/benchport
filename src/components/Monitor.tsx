import { t } from "../i18n";
import { useEffect, useState } from "react";
import { listSessions, type Group, type Project, type SavedSession, type Sample } from "../api";
import type { Frame, LiveSession } from "../live";
import { scopes, summarize } from "../telemetry";
import { RunMetrics, SAMPLE_COUNT } from "./RunMetrics";

interface Props {
  projects: Project[];
  groups: Group[];
  membership: Record<string, string[]>;
  runs: { projectId: string; profileId?: string; runId: string; label: string; projectName: string }[];
  sessions: LiveSession[];
  frame: Frame;
  paused: boolean;
  setPaused: (value: boolean) => void;
}

export function Monitor({ projects, groups, membership, runs, sessions, frame, paused, setPaused }: Props) {
  const [filter, setFilter] = useState("");
  const [saved, setSaved] = useState<SavedSession[]>([]);
  const [issue, setIssue] = useState(false);
  useEffect(() => {
    let active = true;
    void listSessions()
      .then((data) => {
        if (active) setSaved(data);
      })
      .catch(() => {
        if (active) setIssue(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const options = scopes(projects, groups, membership, saved, sessions, runs);
  const scope = options.find((x) => x.id === filter);
  const keys = scope?.keys;
  const id = JSON.stringify([filter, keys]);
  return (
    <section className="page monitor">
      <header className="page-head">
        <h1>{t("monitor")}</h1>
        <button aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? t("resumeSampling") : t("pauseSampling")}
        </button>
      </header>
      <div className="monitor-bar">
        <label>
          {t("scope")}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">{t("allResources")}</option>
            {(
              [
                ["group", t("groups")],
                ["session", t("sessions")],
                ["resource", t("resources")],
              ] as const
            ).map(([type, label]) => {
              const choices = options.filter((o) => o.id.startsWith(type + ":"));
              return choices.length ? (
                <optgroup key={type} label={label}>
                  {choices.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </optgroup>
              ) : null;
            })}
          </select>
        </label>
        <p className="muted">{t("cpuIsPerCoreRamIsResident")}</p>
      </div>
      {issue && <p role="alert">{t("sessionsCouldNotBeLoaded")}</p>}
      <Readings
        sessions={sessions}
        frame={frame}
        key={id}
        paused={paused}
        sources={keys}
        projects={projects}
        runs={runs}
      />
    </section>
  );
}

function Readings({
  sessions,
  frame,
  paused,
  sources,
  projects,
  runs,
}: Pick<Props, "projects" | "runs" | "frame" | "sessions"> & { paused: boolean; sources?: string[] }) {
  const rows = frame.rows.filter((row) => !sources || sources.includes(row.source));
  const [history, setHistory] = useState<{ at: number; value: Sample | null }[]>([]);
  const [guestHistory, setGuestHistory] = useState<{ at: number; value: Sample | null }[]>([]);
  const failed = frame.error;
  const [sort, setSort] = useState<"cpu" | "ram">("cpu");
  useEffect(() => {
    if (!frame.at || paused) return;
    const append = (guest: boolean) => (prev: typeof history) => [
      ...prev.filter((row) => row.at !== frame.at).slice(1 - SAMPLE_COUNT),
      { at: frame.at, value: summarize(rows.filter((row) => !!row.guest === guest)) },
    ];
    setHistory(append(false));
    setGuestHistory(append(true));
  }, [frame, paused]);
  const included = (key: string) => !sources || sources.includes(key);
  const names = new Map<string, string>();
  for (const p of projects) if (p.origin_kind !== "folder" && included("app:" + p.id)) names.set("app:" + p.id, p.name);
  for (const run of runs)
    if (included("run:" + run.runId)) names.set("run:" + run.runId, run.projectName + " · " + run.label);
  if (sources)
    for (const session of sessions)
      for (const item of session.original?.items ?? []) {
        const source = session.results[item.id]?.resource?.source;
        if (source && included(source)) names.set(source, session.name + " · " + item.label);
      }
  const guest = guestHistory.some((x) => x.value);
  const results = [...names]
    .map(([key, name]) => {
      const row = rows.find((x) => x.source === key);
      const sample = row ? summarize([row]) : null;
      return { name, key, sample, row, score: sample ? (sort === "cpu" ? sample.cpu_percent : sample.mem_bytes) : -1 };
    })
    .sort((a, b) => b.score - a.score);
  return (
    <>
      <div className="monitor-console">
        <div className="row wrap">
          <span className="eyebrow">{paused ? t("paused") : failed ? t("offline") : t("liveTotal")}</span>
          <span className="mono">
            {results.filter((x) => x.sample).length} / {results.length}
          </span>
        </div>
        {(!guest || history.some((x) => x.value)) && (
          <>
            {guest && <h3>{t("thisMachine")}</h3>}
            <RunMetrics interval={2000} samples={history} live={!!history.length} paused={paused} />
          </>
        )}
        {guest && (
          <>
            <h3>WSL · {t("guestAverage")}</h3>
            <RunMetrics interval={2000} samples={guestHistory} live={!!guestHistory.length} paused={paused} />
          </>
        )}
      </div>
      {failed && <p role="alert">{t("unableToSampleProcessesRetrying")}</p>}
      <div className="row wrap monitor-sort">
        <h2>{t("processTrees")}</h2>
        <button aria-pressed={sort === "cpu"} onClick={() => setSort("cpu")}>
          {t("cpu")}
        </button>
        <button aria-pressed={sort === "ram"} onClick={() => setSort("ram")}>
          {t("ram")}
        </button>
      </div>
      {!results.length ? (
        <p className="empty">{t("startAProjectOrRegisterAnInstalled")}</p>
      ) : (
        <table className="process-list">
          <thead>
            <tr>
              <th>{t("resource")}</th>
              <th>{t("pid")}</th>
              <th>{t("cpu")}</th>
              <th>{t("ram")}</th>
            </tr>
          </thead>
          <tbody>
            {results.map(({ name, key, sample, row }) => (
              <tr key={key}>
                <th scope="row">
                  {name}
                  <small>
                    {row?.guest
                      ? t("wsl") + " " + row.guest
                      : key.startsWith("app:")
                        ? t("installedPortable")
                        : t("managedRun")}
                  </small>
                </th>
                <td>{sample && row ? row.roots.slice(0, 3).join(", ") + (row.roots.length > 3 ? " …" : "") : "—"}</td>
                <td>{sample ? sample.cpu_percent.toFixed(1) + "%" : "—"}</td>
                <td>{sample ? (sample.mem_bytes / 1048576).toFixed(1) + " " + t("mib") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">{t("aDashMeansStoppedOrUnverifiedApps")}</p>
    </>
  );
}
