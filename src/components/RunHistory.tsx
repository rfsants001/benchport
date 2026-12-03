import { useEffect, useState } from "react";
import { attemptOutput, listAttempts, type Attempt } from "../api";

export function RunHistory({ visible }: { visible: boolean }) {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [chosen, setChosen] = useState("");
  const [output, setOutput] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const filtered = attempts.filter((item) =>
    [item.project, item.profile, item.status].some((value) => value.toLowerCase().includes(query.toLowerCase().trim())));
  const attempt = filtered.find((item) => item.id === chosen) ?? filtered[0];
  const baseline = attempt && attempts.find((item) =>
    item.id !== attempt.id && item.status === "completed" && item.started_ms <= attempt.started_ms &&
    item.project_id === attempt.project_id && item.profile === attempt.profile);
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
    void attemptOutput(attemptId).then((text) => {
      if (!disposed) setOutput(text);
    }).catch((cause) => {
      if (!disposed) setError(String(cause));
    });
    return () => { disposed = true; };
  }, [visible, attemptId, attemptStatus]);

  return (
    <section className="page" hidden={!visible}>
      <header className="page-head"><h1>Runs</h1></header>
      <input className="project-search" type="search" aria-label="Search runs" placeholder="Search runs…" value={query} onChange={(event) => setQuery(event.target.value)} />
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="history-layout">
        <ul className="list history-list">
          {filtered.map((item) => (
            <li key={item.id} className={attempt?.id === item.id ? "selected" : ""}>
              <button className="project-link" aria-pressed={attempt?.id === item.id} onClick={() => setChosen(item.id)}>
                <span><strong>{item.project} · {item.profile}</strong><br /><small>{new Date(item.started_ms).toLocaleString()}</small></span>
                <span className={"state-badge " + item.status}>{item.status}</span>
              </button>
            </li>
          ))}
        </ul>
        {attempt ? (
          <article className="project-details history-detail" aria-label="Attempt details">
            <h2>{attempt.project} · {attempt.profile}</h2>
            <p className="mono path">{attempt.id}</p>
            <dl className="history-fields">
              <dt>Command</dt><dd className="mono path">{attempt.command}</dd>
              <dt>Directory</dt><dd className="mono path">{attempt.directory}</dd>
              <dt>Result</dt><dd>{attempt.status}{attempt.exit_code == null ? "" : " · exit " + attempt.exit_code}</dd>
            </dl>
            {baseline && <details className="history-compare">
              <summary>Compare with last successful run</summary>
              <p>{new Date(baseline.started_ms).toLocaleString()}</p>
              <table>
                <thead><tr><th scope="col">Field</th><th scope="col">Previous</th><th scope="col">Selected</th></tr></thead>
                <tbody>
                  <tr className={baseline.command !== attempt.command ? "changed" : ""}><th scope="row">Command</th><td>{baseline.command}</td><td>{attempt.command}</td></tr>
                  <tr className={baseline.directory !== attempt.directory ? "changed" : ""}><th scope="row">Directory</th><td>{baseline.directory}</td><td>{attempt.directory}</td></tr>
                </tbody>
              </table>
            </details>}
            <h3>Recorded output</h3>
            {attempt.truncated && <p className="muted">Earlier output expired from retention.</p>}
            {output !== null ? <pre className="history-output" tabIndex={0}>{output
              .replace(/\x1b\][^\x07]*?(?:\x07|\x1b\\)/g, "")
              .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
              .replace(/\r\n/g, "\n") || "No output."}</pre>
              : <p className="muted">{attempt.status === "running" ? "Output is available in Workspace." : "No recorded output available."}</p>}
          </article>
        ) : <p className="muted">{attempts.length ? "No matching runs." : "Run a project to build its history."}</p>}
      </div>
    </section>
  );
}
