import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { scanProjectRoot, type Candidate, type Project } from "../api";

function watchedFolders(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem("benchport.watchedFolders") ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function ImportProjects({
  projects,
  onImport,
  onSuggestions,
}: {
  onSuggestions: (count: number) => void;
  projects: Project[];
  onImport: (items: Candidate[]) => Promise<void>;
}) {
  const [root, setRoot] = useState("");
  const [watched, setWatched] = useState(watchedFolders);
  const [entries, setEntries] = useState<Candidate[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [watchResults, setWatchResults] = useState<Candidate[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    localStorage.setItem("benchport.watchedFolders", JSON.stringify(watched));
    if (!watched.length) {
      setWatchResults([]);
      return;
    }
    let disposed = false;
    let timer: number;
    async function refresh() {
      const lists = await Promise.allSettled(watched.map(scanProjectRoot));
      if (disposed) return;
      const unique = new Map<string, Candidate>();
      for (const list of lists) {
        if (list.status === "fulfilled") for (const entry of list.value) if (!entry.root) unique.set(entry.path, entry);
      }
      setWatchResults([...unique.values()]);
      timer = window.setTimeout(refresh, 15000);
    }
    void refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [watched]);

  const known = new Set(projects.filter((item) => item.origin_kind === "folder").map((item) => item.local_ref));
  const suggestions = watchResults.filter((entry) => !known.has(entry.path));
  useEffect(() => onSuggestions(suggestions.length), [onSuggestions, suggestions.length]);

  async function browse() {
    setBusy(true);
    setError("");
    try {
      const picked = await open({ directory: true, multiple: false, title: "Scan project folder" });
      if (typeof picked !== "string") return;
      const candidates = await scanProjectRoot(picked);
      setRoot(picked);
      setEntries(candidates);
      setChecked(candidates.filter((item) => item.root && !known.has(item.path)).map((item) => item.path));
      dialog.current?.showModal();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await onImport(entries.filter((item) => checked.includes(item.path) && !known.has(item.path)));
      dialog.current?.close();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="import-projects" aria-label="Folder import">
      <div className="row wrap">
        <button ref={trigger} aria-busy={busy} disabled={busy} onClick={() => void browse()}>
          Scan folder
        </button>
        {suggestions.length > 0 && (
          <button
            onClick={() => {
              setEntries(suggestions);
              setRoot("");
              setChecked([]);
              dialog.current?.showModal();
            }}
          >
            {suggestions.length} watched folder suggestions
          </button>
        )}
      </div>
      {watched.length > 0 && (
        <details>
          <summary>Watched folders</summary>
          {watched.map((path) => (
            <div className="row wrap" key={path}>
              <span className="path">{path}</span>
              <button onClick={() => setWatched((items) => items.filter((item) => path !== item))}>
                Stop watching
              </button>
            </div>
          ))}
        </details>
      )}
      {error && !dialog.current?.open && <p role="alert">{error}</p>}
      <dialog
        ref={dialog}
        className="import-dialog"
        aria-labelledby="import-heading"
        onClose={() => trigger.current?.focus()}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <h2 id="import-heading">Review folders</h2>
        {root && <p className="path mono">{root}</p>}
        {error && <p role="alert">{error}</p>}
        <ul className="list import-list">
          {entries.map((entry) => (
            <li key={entry.path}>
              <label className="row">
                <input
                  type="checkbox"
                  disabled={busy || known.has(entry.path)}
                  checked={known.has(entry.path) || checked.includes(entry.path)}
                  onChange={(event) =>
                    setChecked((items) =>
                      event.target.checked ? [...items, entry.path] : items.filter((item) => item !== entry.path),
                    )
                  }
                />
                <span>
                  <strong>{entry.name}</strong> {entry.root && " · Root"} {known.has(entry.path) && " · In catalog"}
                  <br />
                  <small className="path">
                    {entry.path}
                    {entry.manifests.length > 0 && " · " + entry.manifests.join(", ")}
                  </small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {root && (
          <label className="row">
            <input
              type="checkbox"
              checked={watched.includes(root)}
              onChange={(event) =>
                setWatched((items) => (event.target.checked ? [...items, root] : items.filter((item) => item !== root)))
              }
            />{" "}
            Watch this folder for new project suggestions
          </label>
        )}
        <div className="row wrap import-actions">
          <small className="muted">
            Scan limits · 5 levels, 600 folders, 120 candidates
            {entries.length >= 120 ? " · Limit reached. Scan a smaller folder." : ""}
          </small>
          <button disabled={busy} onClick={() => dialog.current?.close()}>
            Close
          </button>
          <button
            className="primary"
            aria-busy={busy}
            disabled={busy || !checked.some((path) => !known.has(path))}
            onClick={() => void submit()}
          >
            Import selected
          </button>
        </div>
      </dialog>
    </section>
  );
}
