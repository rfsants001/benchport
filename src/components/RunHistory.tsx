import { diagnostic, t, statusLabel, language } from "../i18n";
import { useEffect, useState } from "react";
import { attemptOutput, listAttempts, type Attempt } from "../api";

export function RunHistory({ visible }: { visible: boolean }) {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [chosen, setChosen] = useState("");
  const [output, setOutput] = useState<string | null>(null);
  const [range, setRange] = useState(0);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const filtered = attempts.filter(
    (item) =>
      (!range || item.started_ms >= Date.now() - range * 86400000) &&
      [item.project, item.profile, item.status, statusLabel(item.status), item.session_name ?? ""].some((value) =>
        value.toLowerCase().includes(query.toLowerCase().trim()),
      ),
  );
  const attempt = filtered.find((item) => item.id === chosen) ?? filtered[0];
  const baseline =
    attempt &&
    attempts.find(
      (item) =>
        item.id !== attempt.id &&
        item.status === "completed" &&
        item.started_ms <= attempt.started_ms &&
        item.project_id === attempt.project_id &&
        item.profile === attempt.profile,
    );
  const attemptId = attempt?.id;
  const attemptStatus = attempt?.status;

  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    let timer: number;
    async function refresh() {
      try {
        const records = await listAttempts();
        if (!disposed) {
          setAttempts(records);
          setError("");
        }
      } catch (cause) {
        if (!disposed) setError(diagnostic(cause));
      } finally {
        if (!disposed) timer = window.setTimeout(refresh, 1500);
      }
    }
    void refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [visible]);

  useEffect(() => {
    setOutput(null);
    if (!visible || !attemptId || attemptStatus === "running") return;
    let disposed = false;
    void attemptOutput(attemptId)
      .then((text) => {
        if (!disposed) setOutput(text);
      })
      .catch((cause) => {
        if (!disposed) setError(diagnostic(cause));
      });
    return () => {
      disposed = true;
    };
  }, [visible, attemptId, attemptStatus]);

  return (
    <section className="page" hidden={!visible}>
      <header className="page-head">
        <h1>{t("history")}</h1>
      </header>
      <div className="row wrap">
        <label>
          {t("period")}{" "}
          <select value={range} onChange={(e) => setRange(Number(e.target.value))}>
            <option value={0}>{t("allRetainedRuns")}</option>
            <option value={1}>{t("24Hours")}</option>
            <option value={7}>{t("7Days")}</option>
            <option value={30}>{t("30Days")}</option>
          </select>
        </label>
        <input
          className="project-search"
          type="search"
          aria-label={t("searchRuns")}
          placeholder={t("sessionProjectProfileOrStatus")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {error && (
        <p className="notice" role="alert">
          {diagnostic(error)}
        </p>
      )}
      <div className="history-layout">
        <ul className="list history-list">
          {filtered.map((item) => (
            <li key={item.id} className={attempt?.id === item.id ? "selected" : ""}>
              <button
                className="project-link"
                aria-pressed={attempt?.id === item.id}
                onClick={() => setChosen(item.id)}
              >
                <span>
                  <strong>
                    {item.project} · {item.profile}
                  </strong>
                  <br />
                  <small>{new Date(item.started_ms).toLocaleString(language())}</small>
                </span>
                <span className={"state-badge " + item.status}>{statusLabel(item.status)}</span>
              </button>
            </li>
          ))}
        </ul>
        {attempt ? (
          <article key={attempt.id} className="project-details history-detail" aria-label={t("attemptDetails")}>
            <h2>
              {attempt.project} · {attempt.profile}
            </h2>
            <p className="mono path">{attempt.id}</p>
            <dl className="history-fields">
              {attempt.session_name && (
                <>
                  <dt>{t("launchedBy")}</dt>
                  <dd>{attempt.session_name}</dd>
                </>
              )}
              <dt>{t("command")}</dt>
              <dd className="mono path">{attempt.command}</dd>
              <dt>{t("directory")}</dt>
              <dd className="mono path">{attempt.directory}</dd>
              <dt>{t("revisionRuntime")}</dt>
              <dd>{attempt.source || t("notCaptured")}</dd>
              <dt>{t("elapsed")}</dt>
              <dd>{duration(attempt)}</dd>
              <dt>{t("result")}</dt>
              <dd>
                {statusLabel(attempt.status)}
                {attempt.exit_code == null ? "" : " · " + t("exitCode") + " " + attempt.exit_code}
              </dd>
            </dl>
            {baseline && (
              <details className="history-compare">
                <summary>{t("compareWithLastSuccessfulRun")}</summary>
                <p>{new Date(baseline.started_ms).toLocaleString(language())}</p>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t("field")}</th>
                      <th scope="col">{t("previous")}</th>
                      <th scope="col">{t("selected")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">{t("elapsed")}</th>
                      <td>{duration(baseline)}</td>
                      <td>{duration(attempt)}</td>
                    </tr>
                    <tr>
                      <th scope="row">{t("gitRuntime")}</th>
                      <td>{baseline.source || "—"}</td>
                      <td>{attempt.source || "—"}</td>
                    </tr>
                    <tr className={baseline.command !== attempt.command ? "changed" : ""}>
                      <th scope="row">{t("command")}</th>
                      <td>{baseline.command}</td>
                      <td>{attempt.command}</td>
                    </tr>
                    <tr className={baseline.directory !== attempt.directory ? "changed" : ""}>
                      <th scope="row">{t("directory")}</th>
                      <td>{baseline.directory}</td>
                      <td>{attempt.directory}</td>
                    </tr>
                  </tbody>
                </table>
              </details>
            )}
            <h3>{t("recordedOutput")}</h3>
            {attempt.truncated && <p className="muted">{t("earlierOutputExpiredFromRetention")}</p>}
            {attempt.private ? (
              <p>{t("recordingWasOffForThisRun")}</p>
            ) : output !== null ? (
              <pre className="history-output" tabIndex={0}>
                {output
                  .replace(/\x1b\][^\x07]*?(?:\x07|\x1b\\)/g, "")
                  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
                  .replace(/\r\n/g, "\n") || t("noOutput")}
              </pre>
            ) : (
              <p className="muted">
                {attempt.status === "running" ? t("outputIsAvailableInWorkspace") : t("noRecordedOutputAvailable")}
              </p>
            )}
          </article>
        ) : (
          <p className="muted">{attempts.length ? t("noMatchingRuns") : t("runAProjectToBuildItsHistory")}</p>
        )}
      </div>
    </section>
  );
}

function duration(attempt: Attempt) {
  return attempt.duration_ms == null ? "—" : (attempt.duration_ms / 1000).toFixed(1) + " s";
}
