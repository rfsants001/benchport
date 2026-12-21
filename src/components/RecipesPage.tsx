import { diagnostic, t, statusLabel } from "../i18n";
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
  const catalog: Recipe[] = [
    {
      version: 1,
      name: t("nodeDevelopment"),
      stack: "Node.js",
      source: t("benchportBuiltIn"),
      command: "npm",
      args: ["run", "dev"],
      steps: [],
      readiness: null,
    },
    {
      version: 1,
      name: t("pythonTests"),
      stack: "Python / uv",
      source: t("benchportBuiltIn"),
      command: "uv",
      args: ["run", "pytest"],
      steps: [],
      readiness: null,
    },
    {
      version: 1,
      name: t("rustTests"),
      stack: "Rust",
      source: t("benchportBuiltIn"),
      command: "cargo",
      args: ["test"],
      steps: [],
      readiness: null,
    },
  ];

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
              if (current) setError(diagnostic(e));
            });
      })
      .catch((e) => {
        if (current) setError(diagnostic(e));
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
      setResult(t("savedToProfileExportARecipeFrom"));
      setChoices({});
      setInstallTargets({});
      if (requirements.length) {
        const plan = await planRecipeRuntime(editing.dir, editing.id, requirements);
        setSetup({ dir: editing.dir, profileId: editing.id, requirements, plan });
      } else setSetup(undefined);
    } catch (e) {
      setError(diagnostic(e));
    } finally {
      setBusy(false);
    }
  }

  async function pick() {
    setError("");
    const path = await open({
      directory: false,
      multiple: false,
      title: t("openRecipe"),
      filters: [{ name: t("recipeJson"), extensions: ["json"] }],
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
    const saved = profile.name + " " + t("savedIn") + " " + (project?.name ?? chosen?.name ?? t("theProject")) + ".";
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
        setError(t("profileSavedCouldNotInspectRuntimes") + " " + diagnostic(cause));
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
          saved +
            " " +
            t("review") +
            " " +
            incomplete.map((tool) => tool.name + " (" + statusLabel(tool.status) + ")").join(", ") +
            ".",
        );
      } else if (report.tools.length > 0) {
        setResult(saved + " " + t("detectedRuntimesAreAvailable"));
      }
    } catch (cause) {
      setError(t("profileSavedRuntimeSetup") + " " + diagnostic(cause));
    }
  }

  async function importInto(target?: Project) {
    if (!recipe || busy) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const folder =
        target?.local_ref ?? (await open({ directory: true, multiple: false, title: t("chooseTheProjectFolder") }));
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
          title: previous.name + " " + t("alreadyExists"),
          lines: [
            previous.dir,
            same ? t("thisProfileAlreadyMatchesTheRecipe") : t("updatingKeepsLocalSettingsCredentialsAndSession"),
            [previous.command, ...previous.args].join(" ") + " → " + [recipe.command, ...recipe.args].join(" "),
            t("preparationStepsLabel") + " " + previous.steps.length + " → " + recipe.steps.length,
            t("runtimes") + " " + versions(prev) + " → " + versions(recipe.runtimes ?? []),
            ...(same
              ? []
              : [
                  t("newPreparation") + " " + JSON.stringify(recipe.steps),
                  t("newReadiness") + " " + JSON.stringify(recipe.readiness),
                ]),
          ],
          accept: same ? t("reuseProfile") : t("updateProfile"),
          alternate: t("saveACopy"),
        });
        if (choice === "cancel") return;
        copy = choice === "alternate";
        if (!same && !copy) updateId = previous.id;
      }
      const { project, profile } = await importRecipeFromFolder(recipe, folder, updateId, copy);
      await showImported(profile, project);
    } catch (e) {
      setError(diagnostic(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page" hidden={!visible}>
      {dialog}
      <header className="page-head">
        <h1>{t("recipes")}</h1>
        <button disabled={busy} onClick={() => void pick().catch((cause) => setError(diagnostic(cause)))}>
          {t("openRecipeFile")}
        </button>
      </header>
      <p className="muted">{t("recipesPrepareADevelopmentProfileUseSessions")}</p>
      <input
        type="search"
        className="project-search"
        placeholder={t("searchNameOrStack")}
        aria-label={t("searchRecipes")}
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
          {diagnostic(error)}
        </p>
      )}
      {(recipe || editing) && (
        <div className="project-details" key={editing?.id ?? recipe?.name} aria-busy={busy}>
          {editing && (
            <>
              <h2>
                {editing.name}
                {" " + t("runtimeRequirementsLabel")}
              </h2>
              <p className="mono path">{editing.dir}</p>
              <p>{t("chooseANumericVersionOrRangeInstallation")}</p>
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
                          {t("requiredVersion")}{" "}
                          <input
                            disabled={busy}
                            placeholder=">=22 <23"
                            value={item.version}
                            onChange={(e) => change({ version: e.target.value })}
                          />
                        </label>
                        <label>
                          {t("installTarget")}{" "}
                          <input
                            disabled={busy}
                            placeholder={t("optionalPin")}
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
                {t("saveAndInspect")}
              </button>
            </>
          )}
          {recipe && (
            <>
              <h2>{recipe.name}</h2>
              <p>
                {recipe.stack} · {recipe.source}
                {" " + t("jsonV")}
                {recipe.version}
              </p>
              <details>
                <summary>{t("reviewRecipeJson")}</summary>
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
                      · {step.condition.replace(/_/g, " ")} · {step.required ? t("requiredLabel") : t("optionalLabel")}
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
                  {t("setUpSupportedRuntimesWithMiseAfter")}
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
                  {t("installNpmDependenciesFromTheLockfileAfter")}
                </label>
              )}
              <div className="row wrap">
                <label>
                  {t("projectFolder")}{" "}
                  <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                    <option value="">{t("chooseRegisteredFolder")}</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="primary" disabled={busy} onClick={() => void importInto()}>
                  {t("chooseFolderAndImport")}
                </button>
                <button disabled={!chosen || busy} onClick={() => void importInto(chosen)}>
                  {t("importIntoSelectedProject")}
                </button>
              </div>
            </>
          )}
          {result && <p role="status">{result}</p>}
          {setup && (
            <fieldset className="profile-fields">
              <legend>
                {t("runtimeSetup") + " "}
                {setup.plan.host}
              </legend>
              {setup.plan.actions.map((item) => (
                <div key={item.id} className="row wrap">
                  <strong>
                    {item.id} {item.requirement}
                  </strong>
                  {item.reuse ? (
                    <span>
                      {t("reuse") + " "}
                      {item.available}
                    </span>
                  ) : !item.install ? (
                    <label>
                      {t("installVersion")}{" "}
                      <input
                        disabled={busy}
                        value={installTargets[item.id] ?? ""}
                        onChange={(event) => setInstallTargets({ ...installTargets, [item.id]: event.target.value })}
                        placeholder={t("exactVersion")}
                      />
                    </label>
                  ) : !item.managers.length ? (
                    <span>{t("installACompatibleManagerInThisEnvironment")}</span>
                  ) : (
                    <label>
                      {t("install") + " "}
                      {item.install}
                      {" " + t("with")}{" "}
                      <select
                        disabled={busy}
                        value={choices[item.id] ?? ""}
                        onChange={(event) => {
                          setChoices({ ...choices, [item.id]: event.target.value });
                        }}
                      >
                        <option value="">{t("skipForNow")}</option>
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
                      .catch((cause) => setError(diagnostic(cause)))
                      .finally(() => setBusy(false));
                  }}
                >
                  {t("applyRuntimeSetup")}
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
                      .catch((cause) => setError(diagnostic(cause)))
                      .finally(() => setBusy(false));
                  }}
                >
                  {t("recheck")}
                </button>
                <button
                  disabled={busy || setup.plan.actions.some((item) => !item.reuse)}
                  onClick={() => {
                    setBusy(true);
                    setError("");
                    void installLockedPackages(setup.dir, undefined, setup.profileId)
                      .then(() => setResult(t("lockedNpmDependenciesChecked")))
                      .catch((cause) => setError(diagnostic(cause)))
                      .finally(() => setBusy(false));
                  }}
                >
                  {t("installLockedNpmDependencies")}
                </button>
              </div>
            </fieldset>
          )}
        </div>
      )}
    </section>
  );
}
