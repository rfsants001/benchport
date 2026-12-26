import { itemState } from "../live";
import { diagnostic, t } from "../i18n";
import { useListMotion } from "../motion";
import { readIds } from "../preferences";
import { SessionProfileDialog } from "./SessionProfileDialog";
import { useDecision } from "./Decision";
import { resolveRoot } from "../api";
import { useEffect, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  exportWorkSession,
  inspectSessionFile,
  saveWorkSession,
  type Project,
  type SavedSession,
  type SessionItem,
  type SessionKind,
} from "../api";
import type { CatalogProfile } from "./SessionsPage";

const templates: Record<string, SessionKind[]> = {
  design: ["file", "file", "url"],
  video: ["file", "folder", "url"],
  development: ["installed_app", "run_profile", "installed_app"],
  management: ["url", "folder", "url"],
  marketing: ["url", "folder", "url"],
  photography: ["file", "folder", "url"],
  audio: ["file", "folder", "url"],
  writing: ["file", "folder", "url"],
  study: ["url", "folder", "file"],
  personal: ["url", "file", "folder"],
  streaming: ["installed_app", "folder", "url"],
  research: ["installed_app", "folder", "file"],
  data: ["file", "folder", "url"],
  games: ["installed_app", "folder", "run_profile"],
};
export type ItemResult = {
  runId?: string;
  resource?: import("../api").SessionResource;
  detached?: boolean;
  openedAt?: number;
  status: "completed" | "stopped" | "opening" | "dispatched" | "running" | "blocked" | "failed";
  detail?: string;
};

export function WorkSessionEditor({
  saved,
  projects,
  onAddApp,
  onAddFolder,
  onProfileCreated,
  catalog,
  busy,
  results,
  onSaved,
  onOpen,
  onDelete,
  onError,
}: {
  saved: SavedSession[];
  projects: Project[];
  catalog: CatalogProfile[];
  busy: boolean;
  onAddApp: () => Promise<Project | undefined>;
  onAddFolder: () => Promise<Project | undefined>;
  onProfileCreated: (entry: CatalogProfile) => void;
  results: Record<string, Record<string, ItemResult>>;
  onSaved: (session: SavedSession) => void;
  onOpen: (session: SavedSession, ids?: string[]) => void;
  onDelete: (session: SavedSession) => void;
  onError: (error: string) => void;
}) {
  const categories = [
    ["design", t("design"), t("designFileBriefReferences")],
    ["video", t("videoEditing"), t("editingProjectMediaReview")],
    ["development", t("development"), t("editorRunProfileApiClient")],
    ["management", t("management"), t("taskBoardDocumentsMeeting")],
    ["marketing", t("marketingAndContent"), t("calendarAssetsPublishing")],
    ["photography", t("photography"), t("catalogPhotosGallery")],
    ["audio", t("audioAndMusic"), t("audioProjectSamplesReferences")],
    ["writing", t("writing"), t("manuscriptNotesResearch")],
    ["study", t("study"), t("courseNotesMaterials")],
    ["personal", t("personalOrganization"), t("calendarBudgetDocuments")],
    ["streaming", t("liveStreaming"), t("broadcastAppOverlaysDashboard")],
    ["research", t("research"), t("referenceManagerPapersNotes")],
    ["data", t("dataAnalysis"), t("notebookDatasetsReport")],
    ["games", t("gameDevelopment"), t("engineAssetsBuild")],
    ["other", t("other"), ""],
  ];
  const types: [SessionKind, string][] = [
    ["installed_app", t("installedApp")],
    ["file", t("file")],
    ["folder", t("folder")],
    ["url", t("webLink")],
    ["run_profile", t("runProfile")],
  ];
  const filters = [{ name: t("benchportSession"), extensions: ["json"] }];
  const [draft, setDraft] = useState<Pick<SavedSession, "name" | "category" | "items"> & { id?: string }>();
  const [profileTarget, setProfileTarget] = useState<{ itemId?: string }>();
  const [profileNotice, setProfileNotice] = useState("");
  const editing = !!draft;
  const sessionMotion = useListMotion<HTMLElement>(".session-card, .session-item-fields");
  const create = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (!editing && wasEditing.current) create.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const { ask, dialog } = useDecision();
  const [info, setInfo] = useState("");
  const [favorites, setFavorites] = useState(() => readIds("favorites"));
  const [query, setQuery] = useState("");
  const recent = readIds("recent");
  const rank = (id: string) => (favorites.includes(id) ? -1 : recent.includes(id) ? recent.indexOf(id) : 100);
  const ordered = saved
    .filter((s) => s.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => rank(a.id) - rank(b.id));
  const [kind, setKind] = useState<SessionKind>("installed_app");
  const [saving, setSaving] = useState(false);
  const apps = projects.filter((project) => project.origin_kind === "installed_app");
  const blocked = busy || saving;
  function attempt(task: () => Promise<unknown>) {
    onError("");
    void task().catch((error) => onError(diagnostic(error)));
  }
  function patch(id: string, change: Partial<SessionItem>) {
    setDraft(
      (current) =>
        current && { ...current, items: current.items.map((item) => (item.id === id ? { ...item, ...change } : item)) },
    );
  }
  function linkProfile(entry: CatalogProfile) {
    const { profile, project } = entry;
    const target = draft?.items.find((item) => item.id === profileTarget?.itemId);
    setProfileTarget(undefined);
    onProfileCreated(entry);
    if (!draft) {
      setProfileNotice(t("savedInLibrary") + " · " + project.name + " · " + profile.name);
    } else if (target) {
      const custom = target.label.trim() && target.label.toLowerCase() !== t("runProfile").toLowerCase();
      const label = custom ? target.label : profile.name;
      patch(target.id, { label, value: profile.id });
    } else {
      sessionMotion.measure();
      setDraft({
        ...draft,
        items: [
          ...draft.items,
          { id: crypto.randomUUID(), kind: "run_profile", label: profile.name, value: profile.id },
        ],
      });
    }
  }
  function move(index: number, offset: number) {
    sessionMotion.measure();
    setDraft((current) => {
      if (!current) return current;
      const items = [...current.items];
      [items[index], items[index + offset]] = [items[index + offset], items[index]];
      return { ...current, items };
    });
  }
  function target(item: SessionItem) {
    if (item.kind === "installed_app")
      return apps.find((app) => app.id === item.value)?.name ?? t("chooseInstalledApp");
    if (item.kind === "run_profile") {
      const entry = catalog.find(({ profile }) => profile.id === item.value);
      return entry ? entry.project.name + " · " + entry.profile.name : t("chooseRunProfile");
    }
    return item.value || t("chooseLocalResource");
  }
  return (
    <section ref={sessionMotion.container} className="project-details">
      {dialog}
      {profileTarget && (
        <SessionProfileDialog
          projects={projects}
          inDraft={editing}
          onAddFolder={onAddFolder}
          onCreated={linkProfile}
          onCancel={() => setProfileTarget(undefined)}
        />
      )}
      {!draft && (
        <>
          <header className="session-section-head">
            <h2>{t("savedSessions")}</h2>
            <div className="row wrap">
              <button
                ref={create}
                className="primary"
                disabled={blocked}
                onClick={() => {
                  setInfo("");
                  setDraft({ name: "", category: "", items: [] });
                }}
              >
                {t("createSession")}
              </button>
              <button
                disabled={blocked}
                onClick={() =>
                  attempt(async () => {
                    const path = await open({ filters });
                    if (typeof path !== "string") return;
                    setInfo("");
                    const imported = await inspectSessionFile(path);
                    const hints = imported.hints ?? {};
                    const relative = Object.entries(hints).filter(([, h]) => typeof h.relative === "string");
                    let paths: Record<string, string> = {};
                    if (relative.length) {
                      const root = await open({
                        directory: true,
                        title: t("chooseBaseFolderToSuggestMatchingPaths"),
                      });
                      if (typeof root === "string")
                        paths = await resolveRoot(
                          root,
                          Object.fromEntries(relative.map(([key, h]) => [key, h.relative!])),
                        );
                    }
                    const items = imported.items.map((item) => {
                      const hint = hints[item.id];
                      const matches = apps.filter(
                        (a) => a.name.toLowerCase() === (hint?.app || item.label).toLowerCase(),
                      );
                      const app = matches.length === 1 ? matches[0].id : undefined;
                      if (item.kind === "installed_app") return { ...item, value: app ?? "" };
                      if (item.kind === "run_profile") {
                        const profiles = catalog.filter((c) => c.profile.name === hint?.profile);
                        return { ...item, value: profiles.length === 1 ? profiles[0].profile.id : "" };
                      }
                      if (item.kind === "file" || item.kind === "folder")
                        return {
                          ...item,
                          value: hint?.app && !app ? "" : (paths[item.id] ?? ""),
                          app: hint?.app ? app : null,
                        };
                      return item;
                    });
                    setInfo(
                      t("reviewSuggestedMatchesBeforeSaving") +
                        " " +
                        items.filter((i) => !i.value).length +
                        " " +
                        t("itemsNeedALocalResourceNoItems"),
                    );
                    setDraft({ name: imported.name, category: imported.category, items });
                  })
                }
              >
                {t("importSession")}
              </button>
              <button
                disabled={blocked}
                onClick={() => {
                  setProfileNotice("");
                  setProfileTarget({});
                }}
              >
                {t("newRunProfile")}
              </button>
            </div>
          </header>
          {profileNotice && (
            <p role="status" className="notice">
              {profileNotice}
            </p>
          )}
          <div className="session-search row wrap">
            <input
              type="search"
              placeholder={t("findASession")}
              aria-label={t("findASessionLabel")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <span className="eyebrow">
              {ordered.length}
              {" " + t("savedFavoritesFirst")}
            </span>
          </div>
          {!ordered.length && (
            <div className="empty-routine">
              <span className="pixel-art" aria-hidden="true">
                {t("appFile")}
                <br />
                {" " + t("link")}
              </span>
              <h3>{query ? t("noMatchingSessions") : t("whatAreYouWorkingOn")}</h3>
              <p>{t("createASessionForCodingDesignVideo")}</p>
              {!query && (
                <button
                  disabled={blocked}
                  onClick={() => {
                    setInfo(t("exampleDraftChooseYourOwnFilesAnd"));
                    setDraft({
                      name: t("editAVideo"),
                      category: "video",
                      items: templates.video.map((kind, i) => ({
                        id: crypto.randomUUID(),
                        kind,
                        value: "",
                        label: [t("editingProject"), t("mediaFolder"), t("reviewLink")][i],
                      })),
                    });
                  }}
                >
                  {t("tryAVideoEditingExample")}
                </button>
              )}
            </div>
          )}
          {ordered.map((session) => (
            <article className="profile session-card" key={session.id}>
              <div className="row wrap">
                <button
                  className="favorite"
                  aria-pressed={favorites.includes(session.id)}
                  aria-label={t("favorite") + " " + session.name}
                  onClick={() => {
                    const next = favorites.includes(session.id)
                      ? favorites.filter((id) => id !== session.id)
                      : [...favorites, session.id];
                    localStorage.setItem("benchport.favorites", JSON.stringify(next));
                    sessionMotion.measure();
                    setFavorites(next);
                  }}
                >
                  {favorites.includes(session.id) ? "★" : "☆"}
                </button>
                <strong>{session.name}</strong>
                {recent.includes(session.id) && <small className="eyebrow">{t("recent")}</small>}
                <span>{categories.find(([id]) => id === session.category)?.[1]}</span>
                <button className="primary" disabled={blocked || !session.items.length} onClick={() => onOpen(session)}>
                  {t("openSession")}
                </button>
                <button
                  disabled={blocked}
                  onClick={() => {
                    setInfo("");
                    setDraft(session);
                  }}
                >
                  {t("edit")}
                </button>
                <details className="session-more">
                  <summary>{t("more")}</summary>
                  <div className="row wrap">
                    <button
                      disabled={blocked}
                      onClick={() => {
                        const ids = new Map(session.items.map((item) => [item.id, crypto.randomUUID()]));
                        setInfo("");
                        setDraft({
                          name: session.name + " " + t("copyName"),
                          category: session.category,
                          items: session.items.map((item) => ({
                            ...item,
                            id: ids.get(item.id)!,
                            waits_for: item.waits_for ? ids.get(item.waits_for) : null,
                          })),
                        });
                      }}
                    >
                      {t("duplicate")}
                    </button>
                    <button
                      disabled={blocked}
                      onClick={() =>
                        attempt(async () => {
                          const urls = session.items.filter((i) => i.kind === "url");
                          let includeLinks = false;
                          if (urls.length) {
                            const choice = await ask({
                              title: t("shareWebLinks"),
                              sensitive: true,
                              lines: [
                                t("queriesAndFragmentsWillBeRemovedCheck"),
                                ...urls.map((i) => i.value.split(/[?#]/)[0]),
                              ],
                              accept: t("includeListedLinks"),
                              alternate: t("omitLinks"),
                            });
                            if (choice === "cancel") return;
                            includeLinks = choice === "accept";
                          }
                          const choice = await ask({
                            title: t("export") + " " + session.name,
                            lines: [
                              t("namesAndItemLabelsAreIncludedLocal"),
                              t("portableHintsIncludeApplicationAndProfileNames"),
                            ],
                            accept: t("exportLabelsOnly"),
                            alternate: t("addPortableHints"),
                          });
                          if (choice === "cancel") return;
                          const root =
                            choice === "alternate"
                              ? await open({ directory: true, title: t("selectTheBaseFolderForRelativePaths") })
                              : undefined;
                          if (choice === "alternate" && typeof root !== "string") return;
                          const path = await save({ filters, defaultPath: "benchport-session.json" });
                          if (path) await exportWorkSession(session.id, path, includeLinks, root ?? undefined);
                        })
                      }
                    >
                      {t("export")}
                    </button>
                    <button
                      className="danger"
                      disabled={blocked}
                      onClick={() => {
                        if (window.confirm(t("deleteSavedSession") + session.name + "”?")) onDelete(session);
                      }}
                    >
                      {t("delete")}
                    </button>
                  </div>
                </details>
              </div>
              {!!session.items.length && (
                <ol>
                  {session.items.map((item) => {
                    const result = results[session.id]?.[item.id];
                    return (
                      <li key={item.id} className="profile">
                        <div className="row wrap">
                          <span className="item-code">
                            {item.waits_for ? "└─ " : ""}[
                            {
                              {
                                url: t("url"),
                                installed_app: t("app"),
                                run_profile: t("run"),
                                file: t("doc"),
                                folder: t("dir"),
                              }[item.kind]
                            }
                            ]
                          </span>
                          <strong>{item.label}</strong>
                          <span className="path">{target(item)}</span>
                          <button disabled={blocked} onClick={() => onOpen(session, [item.id])}>
                            {result?.status === "failed" || result?.status === "blocked" ? t("retry") : t("openItem")}
                          </button>
                        </div>
                        {result && (
                          <small role="status" key={result.status} className={"item-" + result.status}>
                            {itemState(result)}
                            {result.detail && " · " + result.detail}
                          </small>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </article>
          ))}
        </>
      )}
      {draft && (
        <form
          className="session-editor"
          aria-busy={saving}
          onSubmit={(event) => {
            event.preventDefault();
            setSaving(true);
            attempt(async () => {
              try {
                onSaved(await saveWorkSession(draft));
                setDraft(undefined);
              } finally {
                setSaving(false);
              }
            });
          }}
        >
          <h2>
            {draft.id ? t("editSession") : t("newSession")} <small className="eyebrow">{t("draft")}</small>
          </h2>
          <div className="session-form-grid">
            <label>
              {t("sessionName")}{" "}
              <input
                autoFocus
                required
                maxLength={120}
                placeholder={t("eGLaunchDay")}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label>
              {t("sessionCategory")}{" "}
              <input
                type="search"
                list="routine-kinds"
                required
                value={categories.find(([id]) => id === draft.category)?.[1] ?? draft.category}
                placeholder={t("searchTemplates")}
                onChange={(e) => {
                  const query = e.target.value.toLowerCase();
                  setDraft({
                    ...draft,
                    category:
                      categories.find(([id, label]) => id === query || label.toLowerCase() === query)?.[0] ?? query,
                  });
                }}
              />
            </label>
            <datalist id="routine-kinds">
              {categories.map(([id, label]) => (
                <option key={id} value={label}>
                  {label}
                </option>
              ))}
            </datalist>
          </div>
          {!categories.some(([id]) => id === draft.category) && (
            <div className="row wrap">
              {categories
                .filter(([id, label]) => (id + " " + label).toLowerCase().includes(draft.category))
                .map(([id, label]) => (
                  <button key={id} type="button" onClick={() => setDraft({ ...draft, category: id })}>
                    {label}
                  </button>
                ))}
              {draft.category && (
                <button type="button" onClick={() => setDraft({ ...draft, category: "other" })}>
                  {t("useOther")}
                </button>
              )}
            </div>
          )}
          {info && (
            <p role="status" className="notice">
              {info}
            </p>
          )}
          {categories.some(([id]) => id === draft.category) && (
            <div className="session-form-grid">
              <div className="session-item-picker">
                <label>
                  {t("itemType")}{" "}
                  <select value={kind} onChange={(event) => setKind(event.target.value as SessionKind)}>
                    {types.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={draft.items.length >= 100}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      items: [
                        ...draft.items,
                        {
                          id: crypto.randomUUID(),
                          kind,
                          value: "",
                          label: types.find(([value]) => value === kind)![1],
                        },
                      ],
                    })
                  }
                >
                  {t("addItem")}
                </button>
              </div>
              <button
                type="button"
                className="session-new-profile"
                disabled={blocked || draft.items.length >= 100}
                onClick={() => setProfileTarget({})}
              >
                {t("addProjectWithCommand")}
              </button>
              {templates[draft.category] && (
                <div className="session-suggestions row wrap">
                  <span className="eyebrow">{t("suggestedLabel")}</span>
                  {categories
                    .find(([id]) => id === draft.category)?.[2]
                    .split(", ")
                    .map((label, index) => (
                      <button
                        key={label}
                        type="button"
                        disabled={draft.items.length >= 100}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            items: [
                              ...draft.items,
                              {
                                id: crypto.randomUUID(),
                                kind: templates[draft.category][index],
                                label,
                                value: "",
                              },
                            ],
                          })
                        }
                      >
                        + {label}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
          {draft.items.map((item, index) => (
            <fieldset className="profile session-form-grid session-item-fields" key={item.id}>
              <legend>{types.find(([value]) => value === item.kind)?.[1]}</legend>
              <label>
                {t("itemName")}{" "}
                <input
                  required
                  value={item.label}
                  onChange={(event) => patch(item.id, { label: event.target.value })}
                />
              </label>
              {item.kind === "url" && (
                <>
                  <label>
                    {t("webUrl")}{" "}
                    <input
                      type="url"
                      required
                      value={item.value}
                      onChange={(event) => patch(item.id, { value: event.target.value })}
                    />
                  </label>
                  <label>
                    {t("waitForProfile")}{" "}
                    <select
                      value={item.waits_for ?? ""}
                      onChange={(event) => patch(item.id, { waits_for: event.target.value || null })}
                    >
                      <option value="">{t("openImmediately")}</option>
                      {draft.items
                        .filter((candidate) => candidate.kind === "run_profile")
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="live-link-mode">
                    <input
                      type="checkbox"
                      checked={!!item.managed}
                      onChange={(event) => patch(item.id, { managed: event.target.checked })}
                    />
                    <span>
                      {t("managedLinkMode")}
                      <small>{t("managedLinkHint")}</small>
                    </span>
                  </label>
                </>
              )}
              {(item.kind === "file" || item.kind === "folder") && (
                <div className="row wrap">
                  <span className="path">{item.value || t("noLocalPathSelected")}</span>
                  <button
                    type="button"
                    onClick={() =>
                      attempt(async () => {
                        const value = await open({ directory: item.kind === "folder" });
                        if (typeof value === "string") patch(item.id, { value });
                      })
                    }
                  >
                    {item.value
                      ? t("locateAgain")
                      : t("choose") + " " + types.find(([value]) => value === item.kind)?.[1]}
                  </button>
                </div>
              )}
              {(item.kind === "installed_app" || item.kind === "file") && (
                <label>
                  {t("application")}{" "}
                  <select
                    value={(item.kind === "file" ? item.app : item.value) ?? ""}
                    onChange={(event) =>
                      patch(
                        item.id,
                        item.kind === "file" ? { app: event.target.value || null } : { value: event.target.value },
                      )
                    }
                  >
                    <option value="">{item.kind === "file" ? t("systemDefault") : t("chooseFromProjects")}</option>
                    {apps.map((app) => (
                      <option key={app.id} value={app.id}>
                        {app.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(item.kind === "installed_app" || item.kind === "file") && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() =>
                    attempt(async () => {
                      const app = await onAddApp();
                      if (!app) return;
                      patch(
                        item.id,
                        item.kind === "file"
                          ? { app: app.id }
                          : { value: app.id, label: item.label === t("installedApp") ? app.name : item.label },
                      );
                    })
                  }
                >
                  {t("chooseInstalledAppLabel")}
                </button>
              )}
              {item.kind === "run_profile" && (
                <label>
                  {t("runProfile")}{" "}
                  <select
                    title={target(item)}
                    value={item.value}
                    onChange={(event) => patch(item.id, { value: event.target.value })}
                  >
                    <option value="">{t("chooseRunProfile")}</option>
                    {catalog.map(({ project, profile }) => (
                      <option key={profile.id} value={profile.id}>
                        {project.name} · {profile.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="row wrap session-item-actions">
                <button type="button" disabled={!index} onClick={() => move(index, -1)}>
                  {t("moveUp")}
                </button>
                <button type="button" disabled={index === draft.items.length - 1} onClick={() => move(index, 1)}>
                  {t("moveDown")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sessionMotion.measure();
                    setDraft({
                      ...draft,
                      items: draft.items
                        .filter((candidate) => candidate.id !== item.id)
                        .map((candidate) =>
                          candidate.waits_for === item.id ? { ...candidate, waits_for: null } : candidate,
                        ),
                    });
                  }}
                >
                  {t("removeItem")}
                </button>
                {item.kind === "run_profile" && (
                  <button
                    className="session-create-profile"
                    type="button"
                    disabled={blocked}
                    onClick={() => setProfileTarget({ itemId: item.id })}
                  >
                    {t("newRunProfile")}
                  </button>
                )}
              </div>
            </fieldset>
          ))}
          <div className="row wrap session-form-actions">
            <button
              className="primary"
              disabled={blocked || !categories.some(([id]) => id === draft.category) || !draft.name.trim()}
            >
              {t("saveSession")}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                void ask({
                  title: t("discardThisDraft"),
                  lines: [t("cancelToKeepEditingChangesHaveNot")],
                  accept: t("discard"),
                  danger: true,
                }).then((choice) => {
                  if (choice === "accept") setDraft(undefined);
                });
              }}
            >
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
