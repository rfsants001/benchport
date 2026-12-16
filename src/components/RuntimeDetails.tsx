import { useState } from "react";
import { configureRuntime, inspectRuntime, installLockedPackages, type RuntimeReport } from "../api";

export function RuntimeDetails({
  directory,
  env,
  profileId,
}: {
  directory: string;
  profileId?: string;
  env?: Record<string, string>;
}) {
  const [report, setReport] = useState<RuntimeReport>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const changes = report?.tools.filter((tool) => tool.setup_version) ?? [];
  async function inspect(action: "inspect" | "setup" | "packages" = "inspect") {
    setLoading(true);
    setError("");
    try {
      const operation = { inspect: inspectRuntime, setup: configureRuntime, packages: installLockedPackages }[action];
      setReport(await operation(directory, env, profileId));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }
  return (
    <details className="profile-editor">
      <summary>Versions and tools</summary>
      <button aria-busy={loading} disabled={loading} onClick={() => void inspect()}>
        {loading ? "Inspecting…" : "Inspect versions"}
      </button>
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <p>
            Project version · {report.project ? report.project.version + " · " + report.project.source : "Unspecified"}
          </p>
          <ul>
            {report.tools.map((tool) => (
              <li key={tool.name}>
                <strong>{tool.name}</strong> · {tool.status} · Required {tool.required ?? "Unspecified"} ·{" "}
                {tool.version ?? (tool.executable ? "Version unavailable" : "Executable missing")}
                {tool.executable && <div className="path mono">{tool.executable}</div>}
              </li>
            ))}
          </ul>
          {report.technologies.length > 0 && (
            <ul>
              {report.technologies.map((technology) => (
                <li key={technology.name}>
                  <strong>{technology.name}</strong> · Declared {technology.required} ·{" "}
                  {technology.installed ?? "Not installed in this folder"}
                  {technology.locked && " · Locked " + technology.locked}
                </li>
              ))}
            </ul>
          )}
          {changes.length > 0 && (
            <div className="row wrap">
              <span>Setup plan · {changes.map((tool) => tool.key + "@" + tool.setup_version).join(", ")}</span>
              {report.setup_available ? (
                <button disabled={loading} onClick={() => void inspect("setup")}>
                  Configure runtimes
                </button>
              ) : (
                <span>Install mise on this host to apply the setup plan.</span>
              )}
            </div>
          )}
          {report.locked_npm && report.technologies.some((technology) => technology.needs_install) && (
            <button disabled={loading} onClick={() => void inspect("packages")}>
              Install locked npm dependencies
            </button>
          )}
        </>
      )}
    </details>
  );
}
