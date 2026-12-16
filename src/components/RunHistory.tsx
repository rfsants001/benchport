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
      [item.project, item.profile, item.status, item.session_name ?? ""].some((value) =>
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
        if (!disposed) setError(String(cause));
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
        if (!disposed) setError(String(cause));
      });
    return () => {
      disposed = true;
    };
  }, [visible, attemptId, attemptStatus]);

  return (
    <section className="page" hidden={!visible}>
      <header className="page-head">
        <h1>History</h1>
      </header>
      <div className="row wrap">
        <label>
          Period{" "}
          <select value={range} onChange={(e) => setRange(Number(e.target.value))}>
            <option value={0}>All retained runs</option>
            <option value={1}>24 hours</option>
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
          </select>
        </label>
        <input
          className="project-search"
          type="search"
          aria-label="Search runs"
          placeholder="Session, project, profile or status…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {error && (
        <p className="notice" role="alert">
          {error}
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
                  <small>{new Date(item.started_ms).toLocaleString()}</small>
                </span>
                <span className={"state-badge " + item.status}>{item.status}</span>
              </button>
            </li>
          ))}
        </ul>
        {attempt ? (
          <article key={attempt.id} className="project-details history-detail" aria-label="Attempt details">
            <h2>
              {attempt.project} · {attempt.profile}
            </h2>
            <p className="mono path">{attempt.id}</p>
            <dl className="history-fields">
              {attempt.session_name && (
                <>
                  <dt>Launched by</dt>
                  <dd>{attempt.session_name}</dd>
                </>
              )}
              <dt>Command</dt>
              <dd className="mono path">{attempt.command}</dd>
              <dt>Directory</dt>
              <dd className="mono path">{attempt.directory}</dd>
              <dt>Revision / runtime</dt>
              <dd>{attempt.source || "Not captured"}</dd>
              <dt>Elapsed</dt>
              <dd>{duration(attempt)}</dd>
              <dt>Result</dt>
              <dd>
                {attempt.status}
                {attempt.exit_code == null ? "" : " · exit " + attempt.exit_code}
              </dd>
            </dl>
            {baseline && (
              <details className="history-compare">
                <summary>Compare with last successful run</summary>
                <p>{new Date(baseline.started_ms).toLocaleString()}</p>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Field</th>
                      <th scope="col">Previous</th>
                      <th scope="col">Selected</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Elapsed</th>
                      <td>{duration(baseline)}</td>
                      <td>{duration(attempt)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Git / runtime</th>
                      <td>{baseline.source || "—"}</td>
                      <td>{attempt.source || "—"}</td>
                    </tr>
                    <tr className={baseline.command !== attempt.command ? "changed" : ""}>
                      <th scope="row">Command</th>
                      <td>{baseline.command}</td>
                      <td>{attempt.command}</td>
                    </tr>
                    <tr className={baseline.directory !== attempt.directory ? "changed" : ""}>
                      <th scope="row">Directory</th>
                      <td>{baseline.directory}</td>
                      <td>{attempt.directory}</td>
                    </tr>
                  </tbody>
                </table>
              </details>
            )}
            <h3>Recorded output</h3>
            {attempt.truncated && <p className="muted">Earlier output expired from retention.</p>}
            {attempt.private ? (
              <p>Recording was off for this run.</p>
            ) : output !== null ? (
              <pre className="history-output" tabIndex={0}>
                {output
                  .replace(/\x1b\][^\x07]*?(?:\x07|\x1b\\)/g, "")
                  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
                  .replace(/\r\n/g, "\n") || "No output."}
              </pre>
            ) : (
              <p className="muted">
                {attempt.status === "running" ? "Output is available in Workspace." : "No recorded output available."}
              </p>
            )}
          </article>
        ) : (
          <p className="muted">{attempts.length ? "No matching runs." : "Run a project to build its history."}</p>
        )}
      </div>
    </section>
  );
}

function duration(attempt: Attempt) {
  return attempt.duration_ms == null ? "—" : (attempt.duration_ms / 1000).toFixed(1) + " s";
}
