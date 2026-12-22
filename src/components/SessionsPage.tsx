import { diagnostic, t } from "../i18n";
import { useEffect, useState } from "react";
import {
  deleteSession,
  listDependencies,
  listSessions,
  setDependencies,
  type Dependency,
  type Project,
  type RunProfile,
  type SavedSession,
} from "../api";

import { LiveSessions, type LiveControls } from "./LiveSessions";
import type { LiveSession } from "../live";
import { WorkSessionEditor, type ItemResult } from "./WorkSessionEditor";

export interface CatalogProfile {
  project: Project;
  profile: RunProfile;
}
export function SessionsPage({
  visible,
  profiles,
  projects,
  onAddApp,
  onAddFolder,
  onProfileCreated,
  sessions,
  live,
  busy,
  results,
  onStart,
  onStop,
  clearResults,
}: {
  visible: boolean;
  clearResults: (id: string) => void;
  profiles: () => Promise<CatalogProfile[]>;
  sessions: LiveSession[];
  live: LiveControls;
  projects: Project[];
  onAddApp: () => Promise<Project | undefined>;
  onAddFolder: () => Promise<Project | undefined>;
  onProfileCreated: (entry: CatalogProfile) => void;
  results: Record<string, Record<string, ItemResult>>;
  busy: boolean;
  onStart: (session: SavedSession, ids?: string[]) => void;
  onStop: (session: LiveSession) => void;
}) {
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [catalog, setCatalog] = useState<CatalogProfile[]>([]);
  const [saved, setSaved] = useState<SavedSession[]>([]);
  const [links, setLinks] = useState<Dependency[]>([]);
  const [consumer, setConsumer] = useState("");
  const [providers, setProviders] = useState<string[]>([]);
  const [error, setError] = useState("");

  function attempt(work: () => Promise<unknown>) {
    setError("");
    void work().catch((cause) => setError(diagnostic(cause)));
  }

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void profiles()
      .then((items) => {
        if (active) setCatalog(items);
      })
      .catch((cause) => {
        if (active) setError(diagnostic(cause));
      });
    return () => {
      active = false;
    };
  }, [visible, projects, catalogRevision]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void Promise.all([listSessions(), listDependencies()])
      .then(([sessions, dependencies]) => {
        if (!active) return;
        setSaved(sessions);
        setLinks(dependencies);
      })
      .catch((cause) => {
        if (active) setError(diagnostic(cause));
      });
    return () => {
      active = false;
    };
  }, [visible]);

  function profileLabel(id: string) {
    const entry = catalog.find(({ profile }) => profile.id === id);
    return entry ? entry.project.name + " · " + entry.profile.name : t("missingProfile");
  }

  function toggle(items: string[], id: string, checked: boolean) {
    return checked ? [...items, id] : items.filter((item) => item !== id);
  }

  const individual = sessions.find((s) => s.id === live.selectedId);
  return (
    <section className="page sessions-page" hidden={!visible}>
      <header className="page-head">
        <h1>{individual?.name ?? t("sessions")}</h1>
        {individual && (
          <button onClick={() => live.select()}>
            <span aria-hidden="true">← </span>
            {t("allSessions")}
          </button>
        )}
      </header>
      {error && (
        <p role="alert" className="notice">
          {diagnostic(error)}
        </p>
      )}
      <LiveSessions visible={visible} sessions={sessions} busy={busy} onStop={onStop} {...live} />
      <div hidden={!!individual} className="session-catalog">
        <WorkSessionEditor
          saved={saved}
          projects={projects}
          onAddApp={onAddApp}
          onAddFolder={onAddFolder}
          onProfileCreated={(entry) => {
            setCatalog((items) => [...items.filter(({ profile }) => profile.id !== entry.profile.id), entry]);
            setCatalogRevision((value) => value + 1);
            onProfileCreated(entry);
          }}
          catalog={catalog}
          busy={busy}
          results={results}
          onSaved={(session) => {
            clearResults(session.id);
            setSaved((items) => [...items.filter((item) => item.id !== session.id), session]);
          }}
          onOpen={onStart}
          onError={setError}
          onDelete={(session) =>
            attempt(async () => {
              await deleteSession(session.id);
              clearResults(session.id);
              setSaved((items) => items.filter((item) => item.id !== session.id));
            })
          }
        />
        {catalog.length > 0 && (
          <details className="project-details session-dependencies">
            <summary>{t("runProfileDependencies")}</summary>
            <label>
              {t("startProfile")}
              <select
                value={consumer}
                onChange={(event) => {
                  const id = event.target.value;
                  setConsumer(id);
                  setProviders(
                    links.filter((link) => link.consumer_profile === id).map((link) => link.provider_profile),
                  );
                }}
              >
                <option value="">{t("chooseConsumerProfile")}</option>
                {catalog.map(({ profile }) => (
                  <option key={profile.id} value={profile.id}>
                    {profileLabel(profile.id)}
                  </option>
                ))}
              </select>
            </label>
            {consumer && (
              <fieldset className="memberships">
                <legend>{t("waitFor")}</legend>
                {catalog
                  .filter(({ profile }) => profile.id !== consumer)
                  .map(({ profile }) => (
                    <label className="row" key={profile.id}>
                      <input
                        type="checkbox"
                        checked={providers.includes(profile.id)}
                        onChange={(event) => setProviders(toggle(providers, profile.id, event.target.checked))}
                      />{" "}
                      {profileLabel(profile.id)}
                    </label>
                  ))}
              </fieldset>
            )}
            <button
              disabled={busy || !consumer}
              onClick={() =>
                attempt(async () => {
                  await setDependencies(consumer, providers);
                  setLinks(await listDependencies());
                })
              }
            >
              {t("saveDependencies")}
            </button>
          </details>
        )}
      </div>
    </section>
  );
}
