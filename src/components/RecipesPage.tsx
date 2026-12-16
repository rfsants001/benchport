import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  applyRecipeRuntime,
  planRecipeRuntime,
  type RecipeRuntimePlan,
  type RuntimeRequirement,
  configureRuntime,
  installLockedPackages,
  listProfiles,
  recipeProject,
  requirementsFor,
  saveRequirements,
  importRecipeFromFolder,
  inspectRecipe,
  type Project,
  type Recipe,
  type RunProfile,
} from "../api";

import { useDecision } from "./Decision";

const catalog: Recipe[] = [
  {
    version: 1,
    name: "Node development",
    stack: "Node.js",
    source: "Benchport built-in",
    command: "npm",
    args: ["run", "dev"],
    steps: [],
    readiness: null,
  },
  {
    version: 1,
    name: "Python tests",
    stack: "Python / uv",
    source: "Benchport built-in",
    command: "uv",
    args: ["run", "pytest"],
    steps: [],
    readiness: null,
  },
  {
    version: 1,
    name: "Rust tests",
    stack: "Rust",
    source: "Benchport built-in",
    command: "cargo",
    args: ["test"],
    steps: [],
    readiness: null,
  },
];

export function RecipesPage({
  projects,
  visible,
  onImported,
  resume,
}: {
  resume?: RunProfile;
  projects: Project[];
  visible: boolean;
  onImported: (profile: RunProfile, project?: Project) => void;
}) {
  const { ask, dialog } = useDecision();
  const [editing, setEditing] = useState<RunProfile>();
  const [requirements, setRequirements] = useState<RuntimeRequirement[]>([]);
  const [query, setQuery] = useState("");
  const [recipe, setRecipe] = useState<Recipe>();
  const [projectId, setProjectId] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [setupRuntimes, setSetupRuntimes] = useState(false);
  const [setup, setSetup] = useState<{
    dir: string;
    profileId: string;
    requirements: RuntimeRequirement[];
    plan: RecipeRuntimePlan;
  }>();
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [installTargets, setInstallTargets] = useState<Record<string, string>>({});
  const [setupPackages, setSetupPackages] = useState(false);
  const [busy, setBusy] = useState(false);
  const folders = projects.filter((project) => project.origin_kind === "folder");
  const chosen = folders.find((project) => project.id === projectId);
  useEffect(() => {
    if (!resume) return;
    let current = true;
    setRecipe(undefined);
    setEditing(undefined);
    setResult("");
    setError("");
    setSetup(undefined);
    void requirementsFor(resume.id)
      .then((items) => {
        if (!current) return;
        setRequirements(items);
        setEditing(resume);
        if (items.length)
          void planRecipeRuntime(resume.dir, resume.id, items)
            .then((plan) => {
              if (current) {
                setSetup({ dir: resume.dir, profileId: resume.id, requirements: items, plan });
                setChoices({});
                setInstallTargets({});
              }
            })
            .catch((e) => {
              if (current) setError(String(e));
            });
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [resume]);

  async function saveVersions() {
    if (!editing) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      await saveRequirements(editing.id, requirements);
      setResult("Saved to profile. Export a recipe from Library to share these requirements.");
      setChoices({});
      setInstallTargets({});
      if (requirements.length) {
        const plan = await planRecipeRuntime(editing.dir, editing.id, requirements);
        setSetup({ dir: editing.dir, profileId: editing.id, requirements, plan });
      } else setSetup(undefined);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function pick() {
    setError("");
    const path = await open({
      directory: false,
      multiple: false,
      title: "Open recipe",
      filters: [{ name: "Recipe JSON", extensions: ["json"] }],
    });
    if (typeof path === "string") {
      setRecipe(await inspectRecipe(path));
      setEditing(undefined);
      setSetup(undefined);
      setResult("");
    }
  }
  async function showImported(profile: RunProfile, project?: Project) {
    onImported(profile, project);
    const saved = profile.name + " saved in " + (project?.name ?? chosen?.name ?? "the project") + ".";
    setResult(saved);
    if (recipe?.runtimes?.length) {
      const requirements = recipe.runtimes;
      try {
        const plan = await planRecipeRuntime(profile.dir, profile.id, requirements);
        setSetup({ dir: profile.dir, profileId: profile.id, requirements, plan });
        setInstallTargets({});
        setChoices(
          Object.fromEntries(
            plan.actions
              .filter((item) => item.install && item.managers.length === 1)
              .map((item) => [item.id, item.managers[0]]),
          ),
        );
      } catch (cause) {
        setError("Profile saved. Could not inspect runtimes: " + String(cause));
      }
      return;
    }
    setSetup(undefined);
    if (!setupRuntimes && !setupPackages) return;
    try {
      let report = setupRuntimes ? await configureRuntime(profile.dir, profile.env) : undefined;
      if (setupPackages) report = await installLockedPackages(profile.dir, profile.env);
      if (!report) return;
      const incomplete = report.tools.filter((tool) => tool.status !== "Available");
      if (incomplete.length > 0) {
        setResult(
          saved + " Review: " + incomplete.map((tool) => tool.name + " (" + tool.status + ")").join(", ") + ".",
        );
      } else if (report.tools.length > 0) {
        setResult(saved + " Detected runtimes are available.");
      }
    } catch (cause) {
      setError("Profile saved. Runtime setup: " + String(cause));
    }
  }

  async function importInto(target?: Project) {
    if (!recipe || busy) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const folder =
        target?.local_ref ?? (await open({ directory: true, multiple: false, title: "Choose the project folder" }));
      if (typeof folder !== "string") return;
      const known = target ?? (await recipeProject(folder));
      const previous =
        known &&
        (await listProfiles(known.id)).find((p) => p.name.trim().toLowerCase() === recipe.name.trim().toLowerCase());
      let updateId: string | undefined;
      let copy = false;
      if (previous) {
        const prev = await requirementsFor(previous.id);
        const versions = (list: RuntimeRequirement[]) =>
          list
            .map((x) => x.id + " " + x.version + (x.install ? " (" + x.install + ")" : ""))
            .sort()
            .join(", ") || "none";
        const oldSteps = previous.steps.map(({ command, args, files, condition, required }) => ({
          command,
          args,
          files,
          condition,
          required,
        }));
        const same =
          previous.command === recipe.command &&
          JSON.stringify(previous.args) === JSON.stringify(recipe.args) &&
          JSON.stringify(oldSteps) === JSON.stringify(recipe.steps) &&
          JSON.stringify(previous.readiness) === JSON.stringify(recipe.readiness) &&
          versions(prev) === versions(recipe.runtimes ?? []);
        const choice = await ask({
          title: previous.name + " already exists",
          lines: [
            previous.dir,
            same
              ? "This profile already matches the recipe."
              : "Updating keeps local settings, credentials and session links. Review the incoming commands before trusting them.",
            [previous.command, ...previous.args].join(" ") + " → " + [recipe.command, ...recipe.args].join(" "),
            "Preparation steps · " + previous.steps.length + " → " + recipe.steps.length,
            "Runtimes · " + versions(prev) + " → " + versions(recipe.runtimes ?? []),
            ...(same
              ? []
              : [
                  "New preparation · " + JSON.stringify(recipe.steps),
                  "New readiness · " + JSON.stringify(recipe.readiness),
                ]),
          ],
          accept: same ? "Reuse profile" : "Update profile",
          alternate: "Save a copy",
        });
        if (choice === "cancel") return;
        copy = choice === "alternate";
        if (!same && !copy) updateId = previous.id;
      }
      const { project, profile } = await importRecipeFromFolder(recipe, folder, updateId, copy);
      await showImported(profile, project);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page" hidden={!visible}>
      {dialog}
      <header className="page-head">
        <h1>Recipes</h1>
        <button disabled={busy} onClick={() => void pick().catch((cause) => setError(String(cause)))}>
          Open recipe file
        </button>
      </header>
      <p className="muted">
        Recipes prepare a development profile. Use Sessions to open apps, files and links together.
      </p>
      <input
        type="search"
        className="project-search"
        placeholder="Search name or stack…"
        aria-label="Search recipes"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul className="list recipe-list">
        {catalog
          .filter((item) => (item.name + " " + item.stack).toLowerCase().includes(query.toLowerCase().trim()))
          .map((item) => (
            <li key={item.name}>
              <button
                aria-pressed={!editing && item === recipe}
                disabled={busy}
                onClick={() => {
                  setEditing(undefined);
                  setRecipe(item);
                  setSetup(undefined);
                  setResult("");
                  setError("");
                }}
              >
                {item.name} · {item.stack}
              </button>
            </li>
          ))}
      </ul>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {(recipe || editing) && (
        <div className="project-details" key={editing?.id ?? recipe?.name} aria-busy={busy}>
          {editing && (
            <>
              <h2>{editing.name} · Runtime requirements</h2>
              <p className="mono path">{editing.dir}</p>
              <p>Choose a numeric version or range. Installation requires a separate confirmation.</p>
              {["node", "python", "java"].map((id) => {
                const item = requirements.find((r) => r.id === id);
                const change = (patch: Partial<RuntimeRequirement>) => {
                  setRequirements((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
                  setSetup(undefined);
                  setResult("");
                };
                return (
                  <div className="row wrap profile" key={id}>
                    <label>
                      <input
                        disabled={busy}
                        type="checkbox"
                        checked={!!item}
                        onChange={(e) => {
                          setSetup(undefined);
                          setResult("");
                          setRequirements(
                            e.target.checked
                              ? [...requirements, { id, version: "" }]
                              : requirements.filter((r) => r.id !== id),
                          );
                        }}
                      />{" "}
                      {id}
                    </label>
                    {item && (
                      <>
                        <label>
                          Required version{" "}
                          <input
                            disabled={busy}
                            placeholder=">=22 <23"
                            value={item.version}
                            onChange={(e) => change({ version: e.target.value })}
                          />
                        </label>
                        <label>
                          Install target{" "}
                          <input
                            disabled={busy}
                            placeholder="Optional pin"
                            value={item.install ?? ""}
                            onChange={(e) => change({ install: e.target.value || null })}
                          />
                        </label>
                      </>
                    )}
                  </div>
                );
              })}
              <button className="primary" disabled={busy} onClick={() => void saveVersions()}>
                Save and inspect
              </button>
            </>
          )}
          {recipe && (
            <>
              <h2>{recipe.name}</h2>
              <p>
                {recipe.stack} · {recipe.source} · JSON v{recipe.version}
              </p>
              <details>
                <summary>Review recipe JSON</summary>
                <pre className="history-output">{JSON.stringify(recipe, null, 2)}</pre>
              </details>
              <p className="mono path">
                {recipe.command} {recipe.args.join(" ")}
              </p>
              {!!recipe.steps.length && (
                <ol>
                  {recipe.steps.map((step, position) => (
                    <li key={position}>
                      <code className="path">
                        {step.command} {step.args.join(" ")}
                      </code>{" "}
                      · {step.condition.replace(/_/g, " ")} · {step.required ? "Required" : "Optional"}
                    </li>
                  ))}
                </ol>
              )}
              {!recipe.runtimes?.length && (
                <label className="row">
                  <input
                    type="checkbox"
                    checked={setupRuntimes}
                    disabled={busy}
                    onChange={(event) => setSetupRuntimes(event.target.checked)}
                  />
                  Set up supported runtimes with mise after import
                </label>
              )}
              {!recipe.runtimes?.length && (
                <label className="row">
                  <input
                    type="checkbox"
                    checked={setupPackages}
                    disabled={busy}
                    onChange={(event) => setSetupPackages(event.target.checked)}
                  />
                  Install npm dependencies from the lockfile after import
                </label>
              )}
              <div className="row wrap">
                <label>
                  Project folder{" "}
                  <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                    <option value="">Choose registered folder</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="primary" disabled={busy} onClick={() => void importInto()}>
                  Choose folder and import
                </button>
                <button disabled={!chosen || busy} onClick={() => void importInto(chosen)}>
                  Import into selected project
                </button>
              </div>
            </>
          )}
          {result && <p role="status">{result}</p>}
          {setup && (
            <fieldset className="profile-fields">
              <legend>Runtime setup · {setup.plan.host}</legend>
              {setup.plan.actions.map((item) => (
                <div key={item.id} className="row wrap">
                  <strong>
                    {item.id} {item.requirement}
                  </strong>
                  {item.reuse ? (
                    <span>Reuse {item.available}</span>
                  ) : !item.install ? (
                    <label>
                      Install version{" "}
                      <input
                        disabled={busy}
                        value={installTargets[item.id] ?? ""}
                        onChange={(event) => setInstallTargets({ ...installTargets, [item.id]: event.target.value })}
                        placeholder="Exact version"
                      />
                    </label>
                  ) : !item.managers.length ? (
                    <span>Install a compatible manager in this environment, such as mise, or configure manually.</span>
                  ) : (
                    <label>
                      Install {item.install} with{" "}
                      <select
                        disabled={busy}
                        value={choices[item.id] ?? ""}
                        onChange={(event) => {
                          setChoices({ ...choices, [item.id]: event.target.value });
                        }}
                      >
                        <option value="">Skip for now</option>
                        {item.managers.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              ))}
              <div className="row wrap">
                <button
                  disabled={busy || !setup.plan.actions.some((item) => !item.reuse && choices[item.id])}
                  onClick={() => {
                    setBusy(true);
                    setError("");
                    void applyRecipeRuntime(setup.dir, setup.profileId, setup.requirements, choices)
                      .then((plan) => setSetup({ ...setup, plan }))
                      .catch((cause) => setError(String(cause)))
                      .finally(() => setBusy(false));
                  }}
                >
                  Apply runtime setup
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setError("");
                    const requirements = setup.requirements.map((item) => ({
                      ...item,
                      install: installTargets[item.id]?.trim() || item.install,
                    }));
                    void saveRequirements(setup.profileId, requirements)
                      .then(() => planRecipeRuntime(setup.dir, setup.profileId, requirements))
                      .then((plan) => setSetup({ ...setup, requirements, plan }))
                      .catch((cause) => setError(String(cause)))
                      .finally(() => setBusy(false));
                  }}
                >
                  Recheck
                </button>
                <button
                  disabled={busy || setup.plan.actions.some((item) => !item.reuse)}
                  onClick={() => {
                    setBusy(true);
                    setError("");
                    void installLockedPackages(setup.dir, undefined, setup.profileId)
                      .then(() => setResult("Locked npm dependencies checked."))
                      .catch((cause) => setError(String(cause)))
                      .finally(() => setBusy(false));
                  }}
                >
                  Install locked npm dependencies
                </button>
              </div>
            </fieldset>
          )}
        </div>
      )}
    </section>
  );
}
