import { useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { exportWorkSession, inspectSessionFile, saveWorkSession, type Project, type SavedSession, type SessionItem, type SessionKind } from "../api";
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
  ["installed_app", "Installed app"], ["file", "File"], ["folder", "Folder"], ["url", "Web link"], ["run_profile", "Run profile"],
];
const filters = [{ name: "Benchport session", extensions: ["json"] }];
export type ItemResult = { status: "opening" | "dispatched" | "running" | "blocked" | "failed"; detail?: string };

export function WorkSessionEditor({ saved, projects, onAddApp, catalog, busy, results, onSaved, onOpen, onDelete, onError }: {
  saved: SavedSession[]; projects: Project[]; catalog: CatalogProfile[]; busy: boolean;
  onAddApp: () => Promise<Project | undefined>;
  results: Record<string, Record<string, ItemResult>>;
  onSaved: (session: SavedSession) => void;
  onOpen: (session: SavedSession, ids?: string[]) => void;
  onDelete: (session: SavedSession) => void;
  onError: (error: string) => void;
}) {
  const [draft, setDraft] = useState<Pick<SavedSession, "name" | "category" | "items"> & { id?: string }>();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<SessionKind>("installed_app");
  const [saving, setSaving] = useState(false);
  const apps = projects.filter((project) => project.origin_kind === "installed_app");
  const blocked = busy || saving;
  function attempt(task: () => Promise<unknown>) {
    onError("");
    void task().catch((error) => onError(String(error)));
  }
  function patch(id: string, change: Partial<SessionItem>) {
    setDraft((current) => current && ({ ...current, items: current.items.map((item) => item.id === id ? { ...item, ...change } : item) }));
  }
  function move(index: number, offset: number) {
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
  return <section className="project-details">
    <header className="session-section-head"><h2>Saved sessions</h2><div className="row wrap">
      <button className="primary" disabled={blocked} onClick={() => { setSearch(""); setDraft({ name: "", category: "", items: [] }); }}>Create session</button>
      <button disabled={blocked} onClick={() => attempt(async () => {
        const path = await open({ filters });
        if (typeof path !== "string") return;
        setSearch("");
        const imported = await inspectSessionFile(path);
        setDraft({ ...imported, items: imported.items.map((item) => {
          const matches = item.kind === "installed_app" ? apps.filter((app) => app.name.toLowerCase() === item.label.toLowerCase()) : [];
          return matches.length === 1 ? { ...item, value: matches[0].id } : item;
        }) });
      })}>Import session</button>
      </div>
    </header>
    {saved.map((session) => <article className="profile" key={session.id}>
      <div className="row wrap">
        <strong>{session.name}</strong>
        <span>{categories.find(([id]) => id === session.category)?.[1]}</span>
        <button className="primary" disabled={blocked || !session.items.length} onClick={() => onOpen(session)}>Open session</button>
        <button disabled={blocked} onClick={() => { setSearch(""); setDraft(session); }}>Edit</button>
        <button disabled={blocked} onClick={() => {
          const ids = new Map(session.items.map((item) => [item.id, crypto.randomUUID()]));
          setSearch("");
          setDraft({ name: session.name + " copy", category: session.category, items: session.items.map((item) => ({
            ...item, id: ids.get(item.id)!, waits_for: item.waits_for ? ids.get(item.waits_for) : null,
          })) });
        }}>Duplicate</button>
        <button disabled={blocked} onClick={() => attempt(async () => {
          const path = await save({ filters });
          if (!path) return;
          const includeLinks = session.items.some((item) => item.kind === "url") &&
            window.confirm("Include public web links in this export? Link queries and fragments are removed. Choose Cancel to export without links.");
          await exportWorkSession(session.id, path, includeLinks);
        })}>Export</button>
        <button disabled={blocked} onClick={() => {
          if (window.confirm("Delete saved session “" + session.name + "”?")) onDelete(session);
        }}>Delete</button>
      </div>
      {!!session.items.length && <ol>{session.items.map((item) => {
        const result = results[session.id]?.[item.id];
        return <li key={item.id} className="profile">
          <div className="row wrap"><strong>{item.label}</strong><span className="path">{target(item)}</span>
            <button disabled={blocked} onClick={() => onOpen(session, [item.id])}>{result?.status === "failed" || result?.status === "blocked" ? "Retry" : "Open item"}</button>
          </div>
          {result && <small role="status">{result.status}{result.detail && " · " + result.detail}</small>}
        </li>;
      })}</ol>}
    </article>)}
    {draft && <form className="session-editor" onSubmit={(event) => {
      event.preventDefault();
      setSaving(true);
      attempt(async () => {
        try { onSaved(await saveWorkSession(draft)); setDraft(undefined); }
        finally { setSaving(false); }
      });
    }}>
      <h3>{draft.id ? "Edit session" : "New session"}</h3>
      <div className="session-form-grid">
      <label>Find a category <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <label>Session category <select required value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })}>
        <option value="">Choose profile</option>
        {categories.filter(([id, label]) => id === draft.category || label.toLowerCase().includes(search.trim().toLowerCase()))
          .map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      </div>
      {draft.category && <div className="session-form-grid">
        <label>Session name <input required maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <div className="session-item-picker">
          <label>Item type <select value={kind} onChange={(event) => setKind(event.target.value as SessionKind)}>
            {types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <button type="button" disabled={draft.items.length >= 100} onClick={() => setDraft({ ...draft, items: [...draft.items, {
            id: crypto.randomUUID(), kind, value: "", label: types.find(([value]) => value === kind)![1],
          }] })}>Add item</button>
        </div>
        {!!categories.find(([id]) => id === draft.category)?.[2] && <p className="session-suggestions">Suggested items · {categories.find(([id]) => id === draft.category)?.[2]}</p>}
      </div>}
      {draft.items.map((item, index) => <fieldset className="profile session-form-grid session-item-fields" key={item.id}>
        <legend>{types.find(([value]) => value === item.kind)?.[1]}</legend>
        <label>Item name <input required value={item.label} onChange={(event) => patch(item.id, { label: event.target.value })} /></label>
        {item.kind === "url" && <>
          <label>Web URL <input type="url" required value={item.value} onChange={(event) => patch(item.id, { value: event.target.value })} /></label>
          <label>Wait for profile <select value={item.waits_for ?? ""} onChange={(event) => patch(item.id, { waits_for: event.target.value || null })}>
            <option value="">Open immediately</option>
            {draft.items.filter((candidate) => candidate.kind === "run_profile").map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
          </select></label>
        </>}
        {(item.kind === "file" || item.kind === "folder") && <div className="row wrap">
          <span className="path">{item.value || "No local path selected"}</span>
          <button type="button" onClick={() => attempt(async () => {
            const value = await open({ directory: item.kind === "folder" });
            if (typeof value === "string") patch(item.id, { value });
          })}>{item.value ? "Locate again" : "Choose " + item.kind}</button>
        </div>}
        {(item.kind === "installed_app" || item.kind === "file") && <label>Application <select
          value={(item.kind === "file" ? item.app : item.value) ?? ""}
          onChange={(event) => patch(item.id, item.kind === "file" ? { app: event.target.value || null } : { value: event.target.value })}>
          <option value="">{item.kind === "file" ? "System default" : "Choose from Projects"}</option>
          {apps.map((app) => <option key={app.id} value={app.id}>{app.name}</option>)}
        </select></label>}
        {(item.kind === "installed_app" || item.kind === "file") && <button type="button" disabled={blocked} onClick={() => attempt(async () => {
          const app = await onAddApp();
          if (!app) return;
          patch(item.id, item.kind === "file" ? { app: app.id } : { value: app.id, label: item.label === "Installed app" ? app.name : item.label });
        })}>Choose installed app…</button>}
        {item.kind === "run_profile" && <label>Run profile <select value={item.value} onChange={(event) => patch(item.id, { value: event.target.value })}>
          <option value="">Choose run profile</option>
          {catalog.map(({ project, profile }) => <option key={profile.id} value={profile.id}>{project.name} · {profile.name}</option>)}
        </select></label>}
        <div className="row wrap">
          <button type="button" disabled={!index} onClick={() => move(index, -1)}>Move up</button>
          <button type="button" disabled={index === draft.items.length - 1} onClick={() => move(index, 1)}>Move down</button>
          <button type="button" onClick={() => setDraft({ ...draft, items: draft.items.filter((candidate) => candidate.id !== item.id)
            .map((candidate) => candidate.waits_for === item.id ? { ...candidate, waits_for: null } : candidate) })}>Remove item</button>
        </div>
      </fieldset>)}
      <div className="row wrap session-form-actions">
        <button className="primary" disabled={blocked || !draft.category || !draft.name.trim()}>Save session</button>
        <button type="button" disabled={saving} onClick={() => setDraft(undefined)}>Cancel</button>
      </div>
    </form>}
  </section>;
}
