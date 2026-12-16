import { useListMotion } from "../motion";
import { readIds } from "../preferences";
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

const categories = [
  ["design", "Design", "Design file, brief, references"],
  ["video", "Video editing", "Editing project, media, review"],
  ["development", "Development", "Editor, run profile, API client"],
  ["management", "Management", "Task board, documents, meeting"],
  ["marketing", "Marketing and content", "Calendar, assets, publishing"],
  ["photography", "Photography", "Catalog, photos, gallery"],
  ["audio", "Audio and music", "Audio project, samples, references"],
  ["writing", "Writing", "Manuscript, notes, research"],
  ["study", "Study", "Course, notes, materials"],
  ["personal", "Personal organization", "Calendar, budget, documents"],
  ["other", "Other", ""],
];
const types: [SessionKind, string][] = [
  ["installed_app", "Installed app"],
  ["file", "File"],
  ["folder", "Folder"],
  ["url", "Web link"],
  ["run_profile", "Run profile"],
];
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
};
const filters = [{ name: "Benchport session", extensions: ["json"] }];
export type ItemResult = {
  runId?: string;
  status: "completed" | "stopped" | "opening" | "dispatched" | "running" | "blocked" | "failed";
  detail?: string;
};

export function WorkSessionEditor({
  saved,
  projects,
  onAddApp,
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
  results: Record<string, Record<string, ItemResult>>;
  onSaved: (session: SavedSession) => void;
  onOpen: (session: SavedSession, ids?: string[]) => void;
  onDelete: (session: SavedSession) => void;
  onError: (error: string) => void;
}) {
  const [draft, setDraft] = useState<Pick<SavedSession, "name" | "category" | "items"> & { id?: string }>();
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
    void task().catch((error) => onError(String(error)));
  }
  function patch(id: string, change: Partial<SessionItem>) {
    setDraft(
      (current) =>
        current && { ...current, items: current.items.map((item) => (item.id === id ? { ...item, ...change } : item)) },
    );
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
    if (item.kind === "installed_app") return apps.find((app) => app.id === item.value)?.name ?? "Choose installed app";
    if (item.kind === "run_profile") {
      const entry = catalog.find(({ profile }) => profile.id === item.value);
      return entry ? entry.project.name + " · " + entry.profile.name : "Choose run profile";
    }
    return item.value || "Choose local resource";
  }
  return (
    <section ref={sessionMotion.container} className="project-details">
      {dialog}
      {!draft && (
        <>
          <header className="session-section-head">
            <h2>Saved sessions</h2>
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
                Create session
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
                        title: "Choose base folder to suggest matching paths, or cancel to bind manually",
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
                      "Review suggested matches before saving. " +
                        items.filter((i) => !i.value).length +
                        " items need a local resource. No items have been opened.",
                    );
                    setDraft({ name: imported.name, category: imported.category, items });
                  })
                }
              >
                Import session
              </button>
            </div>
          </header>
          <div className="session-search row wrap">
            <input
              type="search"
              placeholder="Find a session…"
              aria-label="Find a session"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <span className="eyebrow">{ordered.length} saved · favorites first</span>
          </div>
          {!ordered.length && (
            <div className="empty-routine">
              <span className="pixel-art" aria-hidden="true">
                [ APP ] ──┬── [ FILE ]<br /> └── [ LINK ]
              </span>
              <h3>{query ? "No matching sessions" : "What are you working on?"}</h3>
              <p>Create a session for coding, design, video editing or a daily routine.</p>
              {!query && (
                <button
                  disabled={blocked}
                  onClick={() => {
                    setInfo("Example draft. Choose your own files and review link, or discard the draft.");
                    setDraft({
                      name: "Edit a video",
                      category: "video",
                      items: templates.video.map((kind, i) => ({
                        id: crypto.randomUUID(),
                        kind,
                        value: "",
                        label: ["Editing project", "Media folder", "Review link"][i],
                      })),
                    });
                  }}
                >
                  Try a video editing example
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
                  aria-label={"Favorite " + session.name}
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
                {recent.includes(session.id) && <small className="eyebrow">Recent</small>}
                <span>{categories.find(([id]) => id === session.category)?.[1]}</span>
                <button className="primary" disabled={blocked || !session.items.length} onClick={() => onOpen(session)}>
                  Open session
                </button>
                <button
                  disabled={blocked}
                  onClick={() => {
                    setInfo("");
                    setDraft(session);
                  }}
                >
                  Edit
                </button>
                <details className="session-more">
                  <summary>More</summary>
                  <div className="row wrap">
                    <button
                      disabled={blocked}
                      onClick={() => {
                        const ids = new Map(session.items.map((item) => [item.id, crypto.randomUUID()]));
                        setInfo("");
                        setDraft({
                          name: session.name + " copy",
                          category: session.category,
                          items: session.items.map((item) => ({
                            ...item,
                            id: ids.get(item.id)!,
                            waits_for: item.waits_for ? ids.get(item.waits_for) : null,
                          })),
                        });
                      }}
                    >
                      Duplicate
                    </button>
                    <button
                      disabled={blocked}
                      onClick={() =>
                        attempt(async () => {
                          const urls = session.items.filter((i) => i.kind === "url");
                          let includeLinks = false;
                          if (urls.length) {
                            const choice = await ask({
                              title: "Share web links?",
                              sensitive: true,
                              lines: [
                                "Queries and fragments will be removed. Check that the remaining paths are public.",
                                ...urls.map((i) => i.value.split(/[?#]/)[0]),
                              ],
                              accept: "Include listed links",
                              alternate: "Omit links",
                            });
                            if (choice === "cancel") return;
                            includeLinks = choice === "accept";
                          }
                          const choice = await ask({
                            title: "Export " + session.name,
                            lines: [
                              "Names and item labels are included. Local IDs and absolute paths are removed.",
                              "Portable hints include application and profile names, and relative paths inside a folder you choose. Review matches after import.",
                            ],
                            accept: "Export labels only",
                            alternate: "Add portable hints",
                          });
                          if (choice === "cancel") return;
                          const root =
                            choice === "alternate"
                              ? await open({ directory: true, title: "Select the base folder for relative paths" })
                              : undefined;
                          if (choice === "alternate" && typeof root !== "string") return;
                          const path = await save({ filters, defaultPath: "benchport-session.json" });
                          if (path) await exportWorkSession(session.id, path, includeLinks, root ?? undefined);
                        })
                      }
                    >
                      Export
                    </button>
                    <button
                      className="danger"
                      disabled={blocked}
                      onClick={() => {
                        if (window.confirm("Delete saved session “" + session.name + "”?")) onDelete(session);
                      }}
                    >
                      Delete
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
                              { url: "URL", installed_app: "APP", run_profile: "RUN", file: "DOC", folder: "DIR" }[
                                item.kind
                              ]
                            }
                            ]
                          </span>
                          <strong>{item.label}</strong>
                          <span className="path">{target(item)}</span>
                          <button disabled={blocked} onClick={() => onOpen(session, [item.id])}>
                            {result?.status === "failed" || result?.status === "blocked" ? "Retry" : "Open item"}
                          </button>
                        </div>
                        {result && (
                          <small role="status" key={result.status} className={"item-" + result.status}>
                            {
                              {
                                dispatched: "[→] Request sent",
                                running: "[▶] Running",
                                blocked: "[!] Blocked",
                                failed: "[!] Failed",
                                opening: "[~] Opening",
                                stopped: "[■] Stopped",
                                completed: "[+] Completed",
                              }[result.status]
                            }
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
            {draft.id ? "Edit session" : "New session"} <small className="eyebrow">Draft</small>
          </h2>
          <div className="session-form-grid">
            <label>
              Session name{" "}
              <input
                autoFocus
                required
                maxLength={120}
                placeholder="e.g. Launch day"
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label>
              Session category{" "}
              <input
                type="search"
                list="routine-kinds"
                required
                value={draft.category}
                placeholder="Search templates…"
                onChange={(e) => setDraft({ ...draft, category: e.target.value.toLowerCase() })}
              />
            </label>
            <datalist id="routine-kinds">
              {categories.map(([id, label]) => (
                <option key={id} value={id}>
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
                  Use other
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
                  Item type{" "}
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
                  Add item
                </button>
              </div>
              {templates[draft.category] && (
                <div className="session-suggestions row wrap">
                  <span className="eyebrow">Suggested</span>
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
                Item name{" "}
                <input
                  required
                  value={item.label}
                  onChange={(event) => patch(item.id, { label: event.target.value })}
                />
              </label>
              {item.kind === "url" && (
                <>
                  <label>
                    Web URL{" "}
                    <input
                      type="url"
                      required
                      value={item.value}
                      onChange={(event) => patch(item.id, { value: event.target.value })}
                    />
                  </label>
                  <label>
                    Wait for profile{" "}
                    <select
                      value={item.waits_for ?? ""}
                      onChange={(event) => patch(item.id, { waits_for: event.target.value || null })}
                    >
                      <option value="">Open immediately</option>
                      {draft.items
                        .filter((candidate) => candidate.kind === "run_profile")
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.label}
                          </option>
                        ))}
                    </select>
                  </label>
                </>
              )}
              {(item.kind === "file" || item.kind === "folder") && (
                <div className="row wrap">
                  <span className="path">{item.value || "No local path selected"}</span>
                  <button
                    type="button"
                    onClick={() =>
                      attempt(async () => {
                        const value = await open({ directory: item.kind === "folder" });
                        if (typeof value === "string") patch(item.id, { value });
                      })
                    }
                  >
                    {item.value ? "Locate again" : "Choose " + item.kind}
                  </button>
                </div>
              )}
              {(item.kind === "installed_app" || item.kind === "file") && (
                <label>
                  Application{" "}
                  <select
                    value={(item.kind === "file" ? item.app : item.value) ?? ""}
                    onChange={(event) =>
                      patch(
                        item.id,
                        item.kind === "file" ? { app: event.target.value || null } : { value: event.target.value },
                      )
                    }
                  >
                    <option value="">{item.kind === "file" ? "System default" : "Choose from Projects"}</option>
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
                          : { value: app.id, label: item.label === "Installed app" ? app.name : item.label },
                      );
                    })
                  }
                >
                  Choose installed app…
                </button>
              )}
              {item.kind === "run_profile" && (
                <label>
                  Run profile{" "}
                  <select value={item.value} onChange={(event) => patch(item.id, { value: event.target.value })}>
                    <option value="">Choose run profile</option>
                    {catalog.map(({ project, profile }) => (
                      <option key={profile.id} value={profile.id}>
                        {project.name} · {profile.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="row wrap">
                <button type="button" disabled={!index} onClick={() => move(index, -1)}>
                  Move up
                </button>
                <button type="button" disabled={index === draft.items.length - 1} onClick={() => move(index, 1)}>
                  Move down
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
                  Remove item
                </button>
              </div>
            </fieldset>
          ))}
          <div className="row wrap session-form-actions">
            <button
              className="primary"
              disabled={blocked || !categories.some(([id]) => id === draft.category) || !draft.name.trim()}
            >
              Save session
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                void ask({
                  title: "Discard this draft?",
                  lines: ["Cancel to keep editing. Changes have not been saved."],
                  accept: "Discard",
                  danger: true,
                }).then((choice) => {
                  if (choice === "accept") setDraft(undefined);
                });
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
