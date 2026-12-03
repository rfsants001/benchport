import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { importRecipe, inspectRecipe, type Project, type Recipe, type RunProfile } from "../api";

const catalog: Recipe[] = [
  { version: 1, name: "Node development", stack: "Node.js", source: "Benchport built-in", command: "npm", args: ["run", "dev"], steps: [], readiness: null },
  { version: 1, name: "Python tests", stack: "Python / uv", source: "Benchport built-in", command: "uv", args: ["run", "pytest"], steps: [], readiness: null },
  { version: 1, name: "Rust tests", stack: "Rust", source: "Benchport built-in", command: "cargo", args: ["test"], steps: [], readiness: null },
];

export function RecipesPage({ projects, visible, onImported }: { projects: Project[]; visible: boolean; onImported: (profile: RunProfile) => void }) {
  const [query, setQuery] = useState("");
  const [recipe, setRecipe] = useState<Recipe>();
  const [projectId, setProjectId] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const folders = projects.filter((project) => project.origin_kind === "folder");
  const chosen = folders.find((project) => project.id === projectId);
  async function pick() {
    setError("");
    const path = await open({ directory: false, multiple: false, title: "Open recipe", filters: [{ name: "Recipe JSON", extensions: ["json"] }] });
    if (typeof path === "string") {
      setRecipe(await inspectRecipe(path));
      setResult("");
    }
  }
  async function save() {
    if (!recipe || !chosen || busy) return;
    setBusy(true);
    setError("");
    try {
      const profile = await importRecipe(recipe, chosen.id);
      onImported(profile);
      setResult(profile.name + " saved in " + chosen.name + ".");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page" hidden={!visible}>
      <header className="page-head"><h1>Recipes</h1><button onClick={() => void pick().catch((cause) => setError(String(cause)))}>Open recipe file</button></header>
      <input type="search" className="project-search" placeholder="Search name or stack…" aria-label="Search recipes" value={query} onChange={(event) => setQuery(event.target.value)} />
      <ul className="list">
        {catalog.filter((item) => (item.name + " " + item.stack).toLowerCase().includes(query.toLowerCase().trim())).map((item) => (
          <li key={item.name}><button onClick={() => { setRecipe(item); setResult(""); setError(""); }}>{item.name} · {item.stack}</button></li>
        ))}
      </ul>
      {error && <p role="alert" className="notice">{error}</p>}
      {recipe && <div className="project-details">
        <h2>{recipe.name}</h2>
        <p>{recipe.stack} · {recipe.source}</p>
        <p className="mono path">{recipe.command} {recipe.args.join(" ")}</p>
        {!!recipe.steps.length && <ol>{recipe.steps.map((step, position) => <li key={position}>
          <code className="path">{step.command} {step.args.join(" ")}</code> · {step.condition.replace(/_/g, " ")} · {step.required ? "Required" : "Optional"}
        </li>)}</ol>}
        <div className="row wrap">
          <label>Project folder <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">Choose registered folder</option>
            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select></label>
          <button className="primary" disabled={!chosen || busy} onClick={() => void save()}>Save reviewed profile</button>
        </div>
        {result && <p role="status">{result}</p>}
      </div>}
    </section>
  );
}
