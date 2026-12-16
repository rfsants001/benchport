import { useEffect, useState } from "react";
import { listSessions, type Project, type SavedSession } from "../api";
import { readIds } from "../preferences";

export const pages = {
  sessions: ["Sessions", "f882baba82fe107c"],
  projects: ["Library", "0078607e4242427e"],
  workspace: ["Workspace", "ff8191a9918181ff"],
  runs: ["History", "1c22494945221c00"],
  recipes: ["Recipes", "7c465e425a425a7e"],
  network: ["Network", "183c18187e4242e7"],
  appearance: ["Preferences", "106c44fe92446c10"],
};
export type Page = keyof typeof pages;
export const routes = Object.keys(pages) as Page[];
export function Icon({ page }: { page: Page }) {
  const bits = pages[page][1].split("").flatMap((digit) => parseInt(digit, 16).toString(2).padStart(4, "0").split(""));
  return (
    <svg
      aria-hidden="true"
      className="pixel-icon"
      width="16"
      height="16"
      viewBox="0 0 8 8"
      fill="currentColor"
      shapeRendering="crispEdges"
    >
      <path
        d={bits.map((bit, i) => (bit === "1" ? "M" + (i % 8) + " " + Math.floor(i / 8) + "h1v1h-1z" : "")).join("")}
      />
    </svg>
  );
}

export function Palette({
  projects,
  onPage,
  onOpen,
  onProject,
  close,
  favoritesOnly,
}: {
  projects: Project[];
  onPage: (p: Page) => void;
  onOpen: (s: SavedSession) => void;
  onProject: (p: Project) => void;
  close: () => void;
  favoritesOnly: boolean;
}) {
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<SavedSession[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    void listSessions()
      .then(setSessions)
      .catch((e) => setError(String(e)));
  }, []);
  const favorites = readIds("favorites");
  const actions = [
    ...sessions
      .filter((s) => !favoritesOnly || favorites.includes(s.id))
      .sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)))
      .map((s) => ({
        label: s.name,
        kind: favorites.includes(s.id) ? "★ SESSION" : "SESSION",
        go: () => onOpen(s),
      })),
    ...projects.filter(() => !favoritesOnly).map((p) => ({ label: p.name, kind: "LIBRARY", go: () => onProject(p) })),
    ...routes
      .filter((p) => !favoritesOnly || p === "sessions")
      .map((p) => ({ label: pages[p][0], kind: "GO TO", go: () => onPage(p) })),
  ].filter((a) => (a.label + " " + a.kind).toLowerCase().includes(query.toLowerCase().trim()));
  function choose(action: (typeof actions)[number]) {
    close();
    action.go();
  }
  return (
    <dialog
      className="import-dialog palette"
      ref={(node) => {
        if (node && !node.open) {
          node.showModal();
          node.querySelector("input")?.focus();
        }
      }}
      onCancel={close}
      aria-label="Quick switch"
    >
      <div className="row wrap">
        <h2>{favoritesOnly ? "Favorite sessions" : "Quick switch"}</h2>
        <button onClick={close}>Esc</button>
      </div>
      <input
        type="search"
        placeholder="Find a session, project or screen…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && actions[0]) choose(actions[0]);
        }}
      />
      {error && <p role="alert">{error}</p>}
      {!actions.length && <p>No results</p>}
      {actions.map((action, i) => (
        <button className="palette-entry" key={i} onClick={() => choose(action)}>
          <span className="eyebrow">{action.kind}</span>
          {action.label}
        </button>
      ))}
    </dialog>
  );
}
