import { useState } from "react";
import { inspectRuntime, type RuntimeReport } from "../api";

export function RuntimeDetails({ directory, env }: { directory: string; env?: Record<string, string> }) {
  const [report, setReport] = useState<RuntimeReport>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function inspect() {
    setLoading(true);
    setError("");
    try {
      setReport(await inspectRuntime(directory, env));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }
  return <details className="profile-editor">
    <summary>Versions and tools</summary>
    <button disabled={loading} onClick={() => void inspect()}>{loading ? "Inspecting…" : "Inspect versions"}</button>
    {error && <p role="alert">{error}</p>}
    {report && <>
      <p>Project version · {report.project ? report.project.version + " · " + report.project.source : "Unspecified"}</p>
      <ul>{report.tools.map((tool) => <li key={tool.name}>
        <strong>{tool.name}</strong> · Required {tool.required ?? "Unspecified"} · {tool.version ?? (tool.executable ? "Version unavailable" : "Executable missing")}
        {tool.executable && <div className="path mono">{tool.executable}</div>}
      </li>)}</ul>
    </>}
  </details>;
}
