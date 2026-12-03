import { useEffect, useState } from "react";
import { deleteSession, launchOrder, listDependencies, listSessions, saveSession, setDependencies, type Dependency, type Project, type RunProfile, type SavedSession } from "../api";

export interface CatalogProfile { project: Project; profile: RunProfile; }
export interface LiveSession { id: string; name: string; runs: string[]; }

export function SessionsPage({ visible, profiles, sessions, busy, onStart, onStop }: {
  visible: boolean;
  profiles: () => Promise<CatalogProfile[]>;
  sessions: LiveSession[];
  busy: boolean;
  onStart: (session: SavedSession) => void;
  onStop: (session: LiveSession) => void;
}) {
  const [catalog, setCatalog] = useState<CatalogProfile[]>([]);
  const [saved, setSaved] = useState<SavedSession[]>([]);
  const [links, setLinks] = useState<Dependency[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [consumer, setConsumer] = useState("");
  const [providers, setProviders] = useState<string[]>([]);
  const [preview, setPreview] = useState<string[]>([]);
  const [error, setError] = useState("");

  function attempt(work: () => Promise<unknown>) {
    setError("");
    void work().catch((cause) => setError(String(cause)));
  }

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void Promise.all([profiles(), listSessions(), listDependencies()]).then(([profiles, sessions, dependencies]) => {
      if (!active) return;
      setCatalog(profiles); setSaved(sessions); setLinks(dependencies);
    }).catch((cause) => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [visible]);

  function label(id: string) {
    const entry = catalog.find(({ profile }) => profile.id === id);
    return entry ? entry.project.name + " · " + entry.profile.name : "Missing profile";
  }

  function toggle(items: string[], id: string, checked: boolean) {
    return checked ? [...items, id] : items.filter((item) => item !== id);
  }

  return (
    <section className="page" hidden={!visible}>
      <header className="page-head"><h1>Sessions</h1></header>
      {error && <p role="alert" className="notice">{error}</p>}
      {sessions.length > 0 && <section className="project-details">
        <h2>Active sessions</h2>
        {sessions.map((session) => <div className="row wrap profile" key={session.id}>
          <strong>{session.name}</strong>
          <button disabled={busy} onClick={() => onStop(session)}>Stop session</button>
        </div>)}
      </section>}
      <section className="project-details">
        <h2>Saved sessions</h2>
        {saved.map((session) => <div className="profile row wrap" key={session.id}>
          <strong>{session.name}</strong>
          <button disabled={busy || !session.profiles.length} onClick={() => attempt(async () => {
            setPreview((await launchOrder(session.profiles)).map((item) => label(item.profile)));
          })}>Preview launch</button>
          <button className="primary" disabled={busy || !session.profiles.length} onClick={() => onStart(session)}>Start session</button>
          <button disabled={busy} onClick={() => attempt(async () => {
            await deleteSession(session.id);
            setSaved((items) => items.filter((item) => item.id !== session.id));
          })}>Delete saved session</button>
        </div>)}
        {preview.length > 0 && <ol aria-label="Start order">{preview.map((item, index) => <li key={index}>{item}</li>)}</ol>}
        <details>
          <summary>New session</summary>
          <div className="profile-fields">
            <label>Session name <input value={name} onChange={(event) => setName(event.target.value)} /></label>
          </div>
          {catalog.map(({ profile }) => <label className="row" key={profile.id}>
            <input type="checkbox" checked={selected.includes(profile.id)} onChange={(event) => setSelected(toggle(selected, profile.id, event.target.checked))} /> {label(profile.id)}
          </label>)}
          <button disabled={busy || !name.trim() || !selected.length} onClick={() => attempt(async () => {
            const savedSession = await saveSession(name.trim(), selected);
            setSaved((items) => [...items, savedSession]);
            setName(""); setSelected([]);
          })}>Save session</button>
        </details>
      </section>
      <section className="project-details">
        <h2>Profile dependencies</h2>
        <label className="row wrap">Start profile
          <select value={consumer} onChange={(event) => {
            const id = event.target.value;
            setConsumer(id);
            setProviders(links.filter((link) => link.consumer_profile === id).map((link) => link.provider_profile));
          }}>
            <option value="">Choose consumer profile</option>
            {catalog.map(({ profile }) => <option key={profile.id} value={profile.id}>{label(profile.id)}</option>)}
          </select>
        </label>
        {consumer && <fieldset className="memberships">
          <legend>Wait for</legend>
          {catalog.filter(({ profile }) => profile.id !== consumer).map(({ profile }) => <label className="row" key={profile.id}>
            <input type="checkbox" checked={providers.includes(profile.id)} onChange={(event) => setProviders(toggle(providers, profile.id, event.target.checked))} /> {label(profile.id)}
          </label>)}
        </fieldset>}
        <button disabled={busy || !consumer} onClick={() => attempt(async () => {
          await setDependencies(consumer, providers);
          setLinks(await listDependencies());
        })}>Save dependencies</button>
      </section>
    </section>
  );
}
