import { diagnostic, t } from "../i18n";
import { useEffect, useState } from "react";
import { listSessions, type Project, type SavedSession } from "../api";
import { readIds } from "../preferences";

export function pageLabels() {
  return {
    sessions: [t("sessions"), "f882baba82fe107c"],
    projects: [t("library"), "0078607e4242427e"],
    workspace: [t("workspace"), "ff8191a9918181ff"],
    monitor: [t("monitor"), "007e424a5a427e18"],
    runs: [t("history"), "1c22494945221c00"],
    recipes: [t("recipes"), "7c465e425a425a7e"],
    network: [t("network"), "183c18187e4242e7"],
    appearance: [t("preferences"), "106c44fe92446c10"],
  };
}
const pages = pageLabels();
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
      .catch((e) => setError(diagnostic(e)));
  }, []);
  const favorites = readIds("favorites");
  const actions = [
    ...sessions
      .filter((s) => !favoritesOnly || favorites.includes(s.id))
      .sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)))
      .map((s) => ({
        label: s.name,
        kind: favorites.includes(s.id) ? t("session") : t("sessionLabel"),
        go: () => onOpen(s),
      })),
    ...projects
      .filter(() => !favoritesOnly)
      .map((p) => ({ label: p.name, kind: t("libraryLabel"), go: () => onProject(p) })),
    ...routes
      .filter((p) => !favoritesOnly || p === "sessions")
      .map((p) => ({ label: pageLabels()[p][0], kind: t("goTo"), go: () => onPage(p) })),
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
      aria-label={t("quickSwitch")}
    >
      <div className="row wrap">
        <h2>{favoritesOnly ? t("favoriteSessions") : t("quickSwitch")}</h2>
        <button onClick={close}>{t("esc")}</button>
      </div>
      <input
        type="search"
        placeholder={t("findASessionProjectOrScreen")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && actions[0]) choose(actions[0]);
        }}
      />
      {error && <p role="alert">{diagnostic(error)}</p>}
      {!actions.length && <p>{t("noResults")}</p>}
      {actions.map((action, i) => (
        <button className="palette-entry" key={i} onClick={() => choose(action)}>
          <span className="eyebrow">{action.kind}</span>
          {action.label}
        </button>
      ))}
    </dialog>
  );
}
