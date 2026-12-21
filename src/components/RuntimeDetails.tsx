import { diagnostic, t, statusLabel } from "../i18n";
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
      setError(diagnostic(cause));
    } finally {
      setLoading(false);
    }
  }
  return (
    <details className="profile-editor">
      <summary>{t("versionsAndTools")}</summary>
      <button aria-busy={loading} disabled={loading} onClick={() => void inspect()}>
        {loading ? t("inspecting") : t("inspectVersions")}
      </button>
      {error && <p role="alert">{diagnostic(error)}</p>}
      {report && (
        <>
          <p>
            {t("projectVersion") + " "}
            {report.project ? report.project.version + " · " + report.project.source : t("unspecified")}
          </p>
          <ul>
            {report.tools.map((tool) => (
              <li key={tool.name}>
                <strong>{tool.name}</strong> · {statusLabel(tool.status)}
                {" " + t("required") + " "}
                {tool.required ?? t("unspecified")} ·{" "}
                {tool.version ?? (tool.executable ? t("versionUnavailable") : t("executableMissing"))}
                {tool.executable && <div className="path mono">{tool.executable}</div>}
              </li>
            ))}
          </ul>
          {report.technologies.length > 0 && (
            <ul>
              {report.technologies.map((technology) => (
                <li key={technology.name}>
                  <strong>{technology.name}</strong>
                  {" " + t("declared") + " "}
                  {technology.required} · {technology.installed ?? t("notInstalledInThisFolder")}
                  {technology.locked && " " + t("locked") + " " + technology.locked}
                </li>
              ))}
            </ul>
          )}
          {changes.length > 0 && (
            <div className="row wrap">
              <span>
                {t("setupPlan") + " "}
                {changes.map((tool) => tool.key + "@" + tool.setup_version).join(", ")}
              </span>
              {report.setup_available ? (
                <button disabled={loading} onClick={() => void inspect("setup")}>
                  {t("configureRuntimes")}
                </button>
              ) : (
                <span>{t("installMiseOnThisHostToApply")}</span>
              )}
            </div>
          )}
          {report.locked_npm && report.technologies.some((technology) => technology.needs_install) && (
            <button disabled={loading} onClick={() => void inspect("packages")}>
              {t("installLockedNpmDependencies")}
            </button>
          )}
        </>
      )}
    </details>
  );
}
