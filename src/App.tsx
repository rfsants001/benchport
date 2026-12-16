import { readIds } from "./preferences";
import { useDecision } from "./components/Decision";
import {
  appVersion,
  historyOptions,
  checkSession,
  allMemberships,
  catalogSnapshot,
  closeRun,
  listArchived,
  setArchived,
  cleanupCredentials,
  previewMove,
  countCredentials,
  cancelPreparation,
  listDependencies,
} from "./api";
import type { ItemResult } from "./components/WorkSessionEditor";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useListMotion, useMotionPreference, useRouteMarker } from "./motion";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { Icon, pages, routes, Palette, type Page } from "./components/Navigation";
import { Play, FolderPlus, Terminal as TerminalIcon, Trash2 } from "lucide-react";
import {
  addProject,
  assignProjectToGroup,
  createGroup,
  deleteGroup,
  deleteProfile,
  detectCommands,
  exportRecipe,
  getRunState,
  launchOrder,
  listGroups,
  listProfiles,
  listProjects,
  listSessions,
  locateProject,
  openInstalledApp,
  prepareProfile,
  projectGroups,
  quitBenchport,
  removeProject,
  removeProjectFromGroup,
  restartRun,
  runReadiness,
  saveProfile,
  startRun,
  stopRun,
  updateGroup,
  type CommandOption,
  type Group,
  type OutputEvent,
  type Project,
  type Readiness,
  type RunProfile,
  type SavedSession,
  openSessionItem,
} from "./api";
import { RunPanel } from "./components/RunPanel";
import { CombinedOutput, type CombinedBuffer } from "./components/CombinedOutput";
import { ImportProjects } from "./components/ImportProjects";
import { ProfileEditor } from "./components/ProfileEditor";
import { GroupEditor } from "./components/GroupEditor";
import { RuntimeDetails } from "./components/RuntimeDetails";
import { SessionsPage, type CatalogProfile, type LiveSession } from "./components/SessionsPage";
import { RecipesPage } from "./components/RecipesPage";
import { NetworkPage } from "./components/NetworkPage";
import { RunHistory } from "./components/RunHistory";
import { readableAccent, type Accent } from "./appearance";
import { Opening } from "./components/Opening";

interface ActiveRun {
  runId: string;
  label: string;
  projectName: string;
  generation: number;
  commandLine: string;
  directory: string;
  profileId?: string;
  profileRevision?: number;
  port?: number;
}

type Theme = "paper" | "carbon" | "system";

interface SavedView {
  name: string;
  query: string;
  group: string | null;
  layout: "list" | "grid";
}

function readViews(): SavedView[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem("benchport.views") ?? "[]");
    return Array.isArray(stored)
      ? stored.filter(
          (item): item is SavedView =>
            item &&
            typeof item.name === "string" &&
            typeof item.query === "string" &&
            (item.group === null || typeof item.group === "string") &&
            (item.layout === "list" || item.layout === "grid"),
        )
      : [];
  } catch {
    return [];
  }
}

export function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem("benchport.theme");
    return stored === "paper" || stored === "system" ? stored : "carbon";
  });
  const [accent, setAccent] = useState<Accent>(() => {
    const stored = localStorage.getItem("benchport.accent");
    return stored === "cobalt" || stored === "berry" || stored === "custom" ? stored : "default";
  });
  const [customAccent, setCustomAccent] = useState(() => {
    const stored = localStorage.getItem("benchport.customAccent");
    return stored && /^#[0-9a-f]{6}$/i.test(stored) ? stored : "#d28558";
  });
  const { ask, dialog } = useDecision();
  const [archived, setArchive] = useState<Project[]>([]);
  const [pendingCleanup, setPendingCleanup] = useState(0);
  const preparingProfile = useRef<string>();
  const [version, setVersion] = useState("");
  const [home, setHome] = useState<Page>(() =>
    localStorage.getItem("benchport.home") === "projects" ? "projects" : "sessions",
  );
  const [page, setPage] = useState<Page>(home);
  const [palette, setPalette] = useState<"all" | "favorites">();
  const [suggestions, setSuggestions] = useState(0);
  const navigation = useRouteMarker(page);
  const libraryMotion = useListMotion<HTMLUListElement>(":scope > li");
  const [menu, setMenu] = useState(false);
  const [filter, setFilter] = useState("all");
  const [compact, setCompact] = useState(() => localStorage.getItem("benchport.compact") === "true");
  const [large, setLarge] = useState(() => localStorage.getItem("benchport.large") === "true");
  const [privateMode, setPrivateMode] = useState(false);
  const [capture, setCapture] = useState(false);
  const [retain, setRetain] = useState(() => Number(localStorage.getItem("benchport.keep")) || 100);
  async function historySettings(privacy: boolean, count: number, context: boolean) {
    await historyOptions(privacy, count, context);
    setPrivateMode(privacy);
    setRetain(count);
    setCapture(context);
    localStorage.setItem("benchport.keep", String(count));
  }
  const [presentation, setPresentation] = useState(false);
  useEffect(() => {
    localStorage.setItem("benchport.home", home);
    localStorage.setItem("benchport.compact", String(compact));
    localStorage.setItem("benchport.large", String(large));
    document.documentElement.dataset.large = String(large);
  }, [home, compact, large]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(false);
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        setIntro(false);
        setMenu(false);
        setPalette("all");
      }
    };
    window.addEventListener("keydown", shortcut);
    const off = listen("benchport://favorites", () => {
      if (!document.querySelector("dialog[open]")) {
        setIntro(false);
        setPalette("favorites");
      }
    });
    return () => {
      window.removeEventListener("keydown", shortcut);
      void off.then((dispose) => dispose());
    };
  }, []);
  const [intro, setIntro] = useState(() => localStorage.getItem("benchport.intro") !== "seen");
  const [reduceMotion, setReduceMotion] = useState(() => localStorage.getItem("benchport.reduceMotion") === "true");
  const motionDisabled = useMotionPreference(reduceMotion);
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const resolvedTheme = theme === "system" ? (systemDark ? "carbon" : "paper") : theme;
  const [wide, setWide] = useState(() => matchMedia("(min-width: 1050px)").matches);
  const [split, setSplit] = useState(false);
  const [combined, setCombined] = useState(false);
  const combinedBuffer = useRef<CombinedBuffer>({ rows: [], partial: new Map(), discarded: false });
  const pendingLines = useRef(new Map<string, string>());
  const [focusedRun, setFocusedRun] = useState<string>();
  const [lastPanelFocus, setLastPanelFocus] = useState<string>();
  const [secondRun, setSecondRun] = useState<string>();
  const [error, setError] = useState("");
  const startingLock = useRef(false);
  const launch = useRef<AbortController>();
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [stoppingSession, setStoppingSession] = useState(false);
  const [launchRequested, setLaunchRequested] = useState<string>();
  const [skipOptional, setSkipOptional] = useState<string>();
  const [preparingName, setPreparingName] = useState("");
  const [starting, setStarting] = useState(false);
  const selection = useRef(0);

  const replayButton = useRef<HTMLButtonElement>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState<Project | null>(null);
  const [commands, setCommands] = useState<CommandOption[]>([]);
  const [chosen, setChosen] = useState<string>("");
  const [resume, setResume] = useState<RunProfile>();
  const [profiles, setProfiles] = useState<RunProfile[]>([]);
  const [runs, setRuns] = useState<ActiveRun[]>([]);
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [views, setViews] = useState(readViews);
  const [viewName, setViewName] = useState("");
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [membership, setMembership] = useState<Record<string, string[]>>({});

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    localStorage.setItem("benchport.theme", theme);
    localStorage.setItem("benchport.reduceMotion", String(reduceMotion));
  }, [theme, resolvedTheme, reduceMotion]);

  useLayoutEffect(() => {
    const color = readableAccent(accent, customAccent, resolvedTheme);
    if (color) document.documentElement.style.setProperty("--accent", color);
    else document.documentElement.style.removeProperty("--accent");
    localStorage.setItem("benchport.accent", accent);
    localStorage.setItem("benchport.customAccent", customAccent);
  }, [accent, customAccent, resolvedTheme]);

  useEffect(() => {
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const windowWidth = matchMedia("(min-width: 1050px)");
    const onScheme = () => setSystemDark(scheme.matches);
    const onWidth = () => setWide(windowWidth.matches);
    scheme.addEventListener("change", onScheme);
    windowWidth.addEventListener("change", onWidth);
    return () => {
      scheme.removeEventListener("change", onScheme);
      windowWidth.removeEventListener("change", onWidth);
    };
  }, []);

  useEffect(() => {
    void appVersion()
      .then(setVersion)
      .catch((e) => setError(String(e)));
    void historyOptions(false, retain, false).catch((e) => setError(String(e)));
    void retryCleanup().catch((cause) => setError(String(cause)));
    void loadCatalog().catch((cause) => setError(String(cause)));
  }, []);

  function perform(action: () => Promise<unknown>) {
    setError("");
    void action().catch((cause) => setError(String(cause)));
  }

  function dismissIntro() {
    localStorage.setItem("benchport.intro", "seen");
    setIntro(false);
    requestAnimationFrame(() =>
      (page === "appearance"
        ? replayButton.current
        : document.querySelector<HTMLElement>(".nav [aria-current]")
      )?.focus(),
    );
  }

  async function loadCatalog() {
    const [projs, grps] = await Promise.all([listProjects(), listGroups()]);
    setProjects(projs);
    setArchive(await listArchived());
    setGroups(grps);
    setMembership(await allMemberships());
  }

  async function refreshMembership(projectId: string) {
    const ids = await projectGroups(projectId);
    setMembership((m) => ({ ...m, [projectId]: ids }));
  }

  async function newGroup() {
    const name = window.prompt("Group name");
    if (!name) return;
    await createGroup(name, null);
    setGroups(await listGroups());
  }

  async function dropGroup(group: Group) {
    await deleteGroup(group.id);
    if (groupFilter === group.id) setGroupFilter(null);
    await loadCatalog();
  }

  async function toggleMembership(project: Project, group: Group) {
    const inGroup = membership[project.id]?.includes(group.id);
    if (inGroup) {
      await removeProjectFromGroup(project.id, group.id);
    } else {
      await assignProjectToGroup(project.id, group.id);
    }
    await refreshMembership(project.id);
  }

  const activeGroup = groups.find((group) => group.id === groupFilter);
  const visibleGroups = new Set(groupFilter === null ? [] : [groupFilter]);
  for (let size = -1; size !== visibleGroups.size; ) {
    size = visibleGroups.size;
    for (const group of groups) if (group.parent && visibleGroups.has(group.parent)) visibleGroups.add(group.id);
  }
  function storeViews(items: SavedView[]) {
    localStorage.setItem("benchport.views", JSON.stringify(items));
    setViews(items);
  }
  const visibleProjects = projects.filter((p) => {
    const matchesQuery = p.name.toLowerCase().includes(query.toLowerCase());
    const matchesGroup = groupFilter === null || (membership[p.id]?.some((id) => visibleGroups.has(id)) ?? false);
    return matchesQuery && matchesGroup && (filter === "all" || p.origin_kind === filter);
  });

  function pickOrigin(kind: Project["origin_kind"]) {
    const mac = /Mac/i.test(navigator.platform);
    const windows = /Win/i.test(navigator.platform);
    return open({
      directory: kind === "folder" || (kind === "installed_app" && mac),
      multiple: false,
      title:
        kind === "folder"
          ? "Choose project folder"
          : kind === "portable"
            ? "Choose executable"
            : "Choose installed app",
      filters:
        kind === "installed_app" && !mac
          ? [{ name: "Installed application", extensions: windows ? ["lnk", "exe"] : ["desktop"] }]
          : undefined,
    });
  }

  async function addOrigin(kind: Project["origin_kind"], reveal = true) {
    const picked = await pickOrigin(kind);
    if (typeof picked !== "string") return;
    const existing = projects.find((item) => item.local_ref === picked && item.origin_kind === kind);
    if (existing) {
      if (reveal) await selectProject(existing);
      return existing;
    }
    const basename = picked.split(/[\\/]/).filter(Boolean).pop() || picked;
    const name = kind === "folder" ? basename : basename.replace(/\.(app|lnk|desktop|exe)$/i, "");
    const project = await addProject(picked, name, kind);
    setProjects((items) => [...items, project]);
    setMembership((items) => ({ ...items, [project.id]: [] }));
    if (reveal) await selectProject(project);
    return project;
  }

  function projectDirectory(project: Project) {
    if (project.origin_kind === "folder") return project.local_ref;
    const index = Math.max(project.local_ref.lastIndexOf("/"), project.local_ref.lastIndexOf("\\"));
    return index >= 0 ? project.local_ref.slice(0, index + 1) : ".";
  }

  async function selectProject(project: Project) {
    const request = ++selection.current;
    setSkipOptional(undefined);
    setSelected(project);
    setCommands([]);
    setChosen("");
    setProfiles([]);
    const [cmds, profs] = await Promise.all([
      project.origin_kind === "folder"
        ? detectCommands(project.local_ref)
        : Promise.resolve(
            project.origin_kind === "portable" ? [{ label: "Execute", command: project.local_ref, args: [] }] : [],
          ),
      listProfiles(project.id),
    ]);
    if (request !== selection.current) return;
    setCommands(cmds);
    setChosen(cmds[0]?.label ?? "");
    setProfiles(profs);
  }

  async function moveProject(project: Project) {
    const picked = await pickOrigin(project.origin_kind);
    if (typeof picked !== "string") return;
    const changes = await previewMove(project.id, picked);
    if (
      (await ask({
        title: "Relocate " + project.name + "?",
        sensitive: true,
        lines: [
          project.local_ref + " → " + picked,
          ...changes,
          "Moved profiles will recheck preparation and runtime paths. External folders stay in place.",
        ],
        accept: "Update paths",
      })) !== "accept"
    )
      return;
    await locateProject(project.id, picked);
    const updated = { ...project, local_ref: picked };
    setProjects((items) => items.map((item) => (item.id === project.id ? updated : item)));
    await selectProject(updated);
  }

  async function saveCurrentAsProfile() {
    if (!selected) return;
    const cmd = commands.find((c) => c.label === chosen);
    if (!cmd) return;
    const name = window.prompt("Profile name", cmd.label);
    if (!name) return;
    const projectSelection = selection.current;
    const profile = await saveProfile({
      projectId: selected.id,
      name,
      dir: projectDirectory(selected),
      command: cmd.command,
      args: cmd.args,
    });
    if (projectSelection !== selection.current) return;
    setProfiles((p) => [...p.filter((x) => x.id !== profile.id), profile]);
  }

  async function guardedStart(work: () => Promise<void>) {
    if (startingLock.current || stoppingSession) return;
    startingLock.current = true;
    launch.current = new AbortController();
    setStarting(true);
    setSkipOptional(undefined);
    try {
      await work();
    } finally {
      setPreparingName("");
      launch.current = undefined;
      startingLock.current = false;
      setStarting(false);
    }
  }

  async function spawnCommand(
    project: Project,
    label: string,
    command: string,
    args: string[],
    cwd: string,
    env?: Record<string, string>,
    readiness?: Readiness,
    profile?: RunProfile,
    sessionName?: string,
  ) {
    if (launch.current?.signal.aborted) throw new Error("Launch cancelled.");
    if (profile?.steps.length) {
      setPreparingName("Preparing " + profile.name);
      preparingProfile.current = profile.id;
      try {
        await prepareProfile(project.id, profile.id, !workOpening.current && skipOptional === profile.id);
      } finally {
        preparingProfile.current = undefined;
      }
    }
    if (launch.current?.signal.aborted) throw new Error("Launch cancelled.");
    const runId = await startRun({
      command,
      args,
      cwd,
      env,
      readiness,
      rows: 24,
      cols: 80,
      context: {
        session_name: sessionName,
        project_id: project.id,
        project: project.name,
        profile: label,
        profile_id: profile?.id,
      },
    });
    setRuns((items) => [
      ...items,
      {
        runId,
        label,
        projectName: project.name,
        generation: 0,
        commandLine: [command, ...args].join(" "),
        directory: cwd,
        profileId: profile?.id,
        profileRevision: profile?.revision,
        port: readiness?.port,
      },
    ]);
    setCombined(false);
    setFocusedRun(runId);
    setLastPanelFocus(runId);
    setPage("workspace");
    return runId;
  }

  async function startCommand(
    project: Project,
    label: string,
    command: string,
    args: string[],
    cwd: string,
    env?: Record<string, string>,
    readiness?: Readiness,
  ) {
    await guardedStart(async () => {
      await spawnCommand(project, label, command, args, cwd, env, readiness);
    });
  }

  async function catalogProfiles(): Promise<CatalogProfile[]> {
    const byId = new Map(projects.map((project) => [project.id, project]));
    return (await catalogSnapshot()).flatMap((profile) => {
      const project = byId.get(profile.project_id);
      return project ? [{ project, profile }] : [];
    });
  }

  async function waitForProvider(runId: string, row: CatalogProfile) {
    setPreparingName("Waiting for " + row.project.name + " · " + row.profile.name);
    for (let tries = 0; tries < 120; tries++) {
      if (launch.current?.signal.aborted) throw new Error("Launch cancelled.");
      const state = await getRunState(runId);
      if (state?.state === "completed" && !row.profile.readiness) return;
      if (state?.state === "running" && (!row.profile.readiness || (await runReadiness(runId))?.ready)) return;
      if (!state || state.state === "failed" || state.state === "stopped" || state.state === "completed") break;
      await new Promise((resolve) => window.setTimeout(resolve, 500));
    }
    throw new Error(row.project.name + " did not become ready. Review its output in Workspace or History.");
  }

  const workOpening = useRef(false);
  const [workBusy, setWorkBusy] = useState(false);
  const [workResults, setWorkResults] = useState<Record<string, Record<string, ItemResult>>>({});

  const [runStates, setRunStates] = useState<Record<string, string>>({});
  function rememberSession(id: string, name: string, ids: string[]) {
    setSessions((previous) => {
      const active = previous.find((s) => s.id === id);
      const runs = [...new Set([...(active?.runs ?? []), ...ids])];
      return [...previous.filter((s) => s.id !== id), { id, name, runs }];
    });
  }
  function updateStatus(runId: string, state: string) {
    setRunStates((previous) => ({ ...previous, [runId]: state }));
    if (state !== "running" && state !== "starting") {
      setWorkResults((previous) =>
        Object.fromEntries(
          Object.entries(previous).map(([session, results]) => [
            session,
            Object.fromEntries(
              Object.entries(results).map(([key, item]) => [
                key,
                item.runId === runId ? { ...item, status: state as ItemResult["status"] } : item,
              ]),
            ),
          ]),
        ),
      );
    }
  }
  function forgetRun(id: string) {
    setSessions((prev) =>
      prev.map((s) => ({ ...s, runs: s.runs.filter((r) => r !== id) })).filter((s) => s.runs.length),
    );
    setRunStates((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
  }

  async function openWorkSession(session: SavedSession, requested?: string[]) {
    if (!requested) {
      const active = sessions.find((s) => s.id === session.id && s.runs.some((id) => runStates[id] === "running"));
      const [issues, catalog] = await Promise.all([checkSession(session.id), catalogProfiles()]);
      const available = session.items.filter((i) => !issues[i.id]);
      const lines = session.items.map((i) => {
        const run = catalog.find((c) => c.profile.id === i.value);
        const where = run
          ? run.project.name + " · " + run.profile.dir + " · " + [run.profile.command, ...run.profile.args].join(" ")
          : i.kind === "installed_app"
            ? projects.find((p) => p.id === i.value)?.name
            : i.value;
        return (
          (issues[i.id] ? "[!] " : i.waits_for ? "[~] " : "[+] ") +
          i.label +
          " · " +
          (issues[i.id] || where || "Unbound")
        );
      });
      if (!available.length) {
        setError("Nothing ready. Edit " + session.name + " to restore the missing items.");
        return;
      }
      const answer = await ask({
        title: session.name + " · " + available.length + "/" + session.items.length + " available",
        sensitive: true,
        lines: [...lines, "Only managed runs can be stopped here. External apps receive an open request."],
        accept: active
          ? "Return to workspace"
          : available.length === session.items.length
            ? "Open all"
            : "Open available",
        alternate: active ? "Reopen available items" : undefined,
      });
      if (answer === "cancel") return;
      if (active && answer === "accept") {
        setFocusedRun(active.runs.find((id) => runStates[id] === "running") ?? active.runs[0]);
        setPage("workspace");
        return;
      }
      const recent = readIds("recent");
      localStorage.setItem(
        "benchport.recent",
        JSON.stringify([session.id, ...recent.filter((id) => id !== session.id)].slice(0, 8)),
      );
      return guardedStart(() =>
        dispatchSession(
          session,
          available.map((i) => i.id),
          catalog,
        ),
      );
    }
    return guardedStart(() => dispatchSession(session, requested));
  }

  async function dispatchSession(session: SavedSession, requested?: string[], snapshot?: CatalogProfile[]) {
    const signal = launch.current!.signal;

    workOpening.current = true;
    setWorkBusy(true);
    const record = (id: string, result: ItemResult) =>
      setWorkResults((previous) => ({
        ...previous,
        [session.id]: { ...previous[session.id], [id]: result },
      }));
    const selected = session.items.filter((item) => !requested || requested.includes(item.id));
    const started = new Map<string, string>();
    const pending = selected.filter((item) => item.waits_for);
    try {
      const catalog =
        snapshot ??
        (selected.some((item) => item.kind === "run_profile" || item.waits_for) ? await catalogProfiles() : []);
      for (const item of selected.filter((item) => !item.waits_for)) {
        if (signal.aborted) break;
        record(item.id, { status: "opening" });
        try {
          if (item.kind === "run_profile") {
            if (!catalog.some(({ profile }) => profile.id === item.value)) {
              record(item.id, { status: "blocked", detail: "Choose an available run profile in Edit." });
              continue;
            }
            await startSession({ name: session.name, profiles: [item.value] }, started, catalog);
            if (!started.has(item.value)) throw new Error("The run did not start.");
            record(item.id, { status: "running", runId: started.get(item.value) });
          } else {
            if (!item.value) {
              record(item.id, { status: "blocked", detail: "Choose a local resource in Edit." });
              continue;
            }
            await openSessionItem(session.id, item.id);
            record(item.id, { status: "dispatched" });
          }
        } catch (cause) {
          record(item.id, { status: "failed", detail: String(cause) });
        }
      }
      await Promise.all(
        pending.map(async (item) => {
          if (signal.aborted) return;
          const provider = session.items.find((candidate) => candidate.id === item.waits_for);
          const row = catalog.find(({ profile }) => profile.id === provider?.value);
          let runId = row && started.get(row.profile.id);
          if (row && !runId) {
            for (const candidate of runs.filter(
              (run) => run.profileId === row.profile.id && run.profileRevision === row.profile.revision,
            )) {
              if ((await getRunState(candidate.runId))?.state === "running") {
                runId = candidate.runId;
                break;
              }
            }
          }
          if (!row || !runId || !row.profile.readiness) {
            record(item.id, {
              status: "blocked",
              detail: "Start the linked profile with a readiness check configured.",
            });
            return;
          }
          record(item.id, { status: "opening", detail: "Waiting for readiness" });
          try {
            await waitForProvider(runId, row);
            if (signal.aborted) throw new Error("Launch cancelled.");
            await openSessionItem(session.id, item.id);
            record(item.id, { status: "dispatched" });
          } catch (cause) {
            record(item.id, { status: "failed", detail: String(cause) });
          }
        }),
      );
    } finally {
      if (signal.aborted) setError("Launch cancelled. No more items will open. Already started items remain open.");
      if (started.size) {
        const ids = [...new Set(started.values())];
        rememberSession(session.id, session.name, ids);
        setPage("workspace");
        setFocusedRun(ids[ids.length - 1]);
        setLastPanelFocus(ids[ids.length - 1]);
        setCombined(false);
      }
      setPreparingName("");

      workOpening.current = false;
      setWorkBusy(false);
    }
  }

  async function startSession(
    session: Pick<SavedSession, "name" | "profiles">,
    workTargets?: Map<string, string>,
    snapshot?: CatalogProfile[],
  ) {
    const execute = async () => {
      const catalog = snapshot ?? (await catalogProfiles());
      const order = await launchOrder(session.profiles);
      if (!order.length) throw new Error("Select at least one profile.");
      const rows = order.map((step) => ({
        step,
        row: catalog.find((item) => item.profile.id === step.profile),
      }));
      if (rows.some(({ row }) => !row)) throw new Error("A profile in this session no longer exists.");
      const targets = new Map<string, string>();
      const newRuns: string[] = [];
      const providers = new Set(order.flatMap((step) => step.waits_on));
      try {
        for (const { step, row } of rows) {
          if (!row) continue;
          if (launch.current?.signal.aborted) throw new Error("Launch cancelled.");
          const { project, profile } = row;
          let runId = workTargets?.get(profile.id);
          for (const candidate of runs.filter(
            (run) => run.profileId === profile.id && run.profileRevision === profile.revision,
          )) {
            if (runId) break;
            const state = await getRunState(candidate.runId);
            if (state?.state === "running" || state?.state === "starting") {
              runId = candidate.runId;
              break;
            }
          }
          if (!runId) {
            runId = await spawnCommand(
              project,
              profile.name,
              profile.command,
              profile.args,
              profile.dir,
              profile.env,
              profile.readiness ?? undefined,
              profile,
              workTargets ? session.name : undefined,
            );
            newRuns.push(runId);
          }
          targets.set(step.profile, runId);
          if (providers.has(step.profile)) await waitForProvider(runId, row);
        }
      } catch (cause) {
        if (!launch.current?.signal.aborted) await Promise.allSettled(newRuns.map(stopRun));
        else if (workTargets) for (const [profile, run] of targets) workTargets.set(profile, run);
        throw cause;
      }
      if (workTargets) {
        for (const [profile, run] of targets) workTargets.set(profile, run);
        return;
      }
      const ids = [...targets.values()];
      rememberSession("profile:" + session.profiles.join(","), session.name, ids);
      setFocusedRun(ids[ids.length - 1]);
      setLastPanelFocus(ids[ids.length - 1]);
      setCombined(false);
      setPage("workspace");
    };
    return workTargets ? execute() : guardedStart(execute);
  }

  async function stopSession(session: LiveSession) {
    if (startingLock.current || stoppingSession) return;
    const others = sessions.filter((item) => item.id !== session.id);
    const shared = new Set(others.flatMap((item) => item.runs));
    const live = session.runs.filter((id) => !runStates[id] || ["running", "starting"].includes(runStates[id]));
    const exclusive = live.filter((runId) => !shared.has(runId));
    const names = runs.filter((run) => exclusive.includes(run.runId)).map((run) => run.projectName + " · " + run.label);
    if (
      !window.confirm(
        names.length
          ? "Stop " +
              session.name +
              "?\n\n" +
              names.join("\n") +
              (exclusive.length < live.length ? "\n\nShared runs will stay active." : "")
          : "Close " + session.name + "? Its shared runs will stay active.",
      )
    )
      return;
    setStoppingSession(true);
    try {
      const outcomes = await Promise.allSettled(exclusive.map(stopRun));
      const errors = outcomes.filter((result): result is PromiseRejectedResult => result.status === "rejected");
      if (errors.length) throw new Error(errors.map((item) => String(item.reason)).join("\n"));
      exclusive.forEach((id) => updateStatus(id, "stopped"));
      setSessions(others);
    } finally {
      setStoppingSession(false);
    }
  }

  function confirmRunImpact(item: ActiveRun, action: "Stop" | "Restart") {
    const associated = sessions.filter((session) => session.runs.includes(item.runId));
    if (associated.length === 0) return true;
    return window.confirm(
      action +
        " " +
        item.projectName +
        "?\n\nAffected sessions:\n" +
        associated.map((session) => session.name).join("\n"),
    );
  }

  async function retryCleanup() {
    setPendingCleanup(await cleanupCredentials());
  }

  async function remove(project: Project, profile?: RunProfile) {
    const targets = profile ? [profile] : await listProfiles(project.id);
    const ids = targets.map((item) => item.id);
    const [saved, credentials, dependencies] = await Promise.all([
      listSessions(),
      countCredentials(ids),
      listDependencies(),
    ]);
    const linked = saved.filter((s) =>
      s.items.some((i) =>
        i.kind === "run_profile"
          ? ids.includes(i.value)
          : !profile && ((i.kind === "installed_app" && i.value === project.id) || i.app === project.id),
      ),
    );
    const links = dependencies.filter(
      (dep) => ids.includes(dep.provider_profile) || ids.includes(dep.consumer_profile),
    );
    const name = profile?.name ?? project.name;
    const choice = await ask({
      title: "Remove " + name + "?",
      danger: true,
      accept: "Delete permanently",
      alternate: profile ? undefined : "Archive instead",
      lines: [
        targets.length + " profiles · " + credentials + " credential sets · " + links.length + " dependencies",
        linked.length ? "Sessions to repair · " + linked.map((s) => s.name).join(", ") : "No linked sessions.",
        "Permanent deletion removes configuration and credentials. Files on disk stay untouched.",
        ...(!profile ? ["Archive keeps settings and links for later restoration."] : []),
      ],
    });
    if (choice === "cancel") return;
    if (choice === "alternate") {
      await setArchived(project.id, true);
      setArchive((items) => [...items, project]);
    } else if (profile) {
      await deleteProfile(profile.id);
      setProfiles((items) => items.filter((item) => item.id !== profile.id));
    } else await removeProject(project.id);
    if (!profile) {
      setProjects((items) => items.filter((item) => item.id !== project.id));
      if (selected?.id === project.id) {
        selection.current++;
        setSelected(null);
        setCommands([]);
        setProfiles([]);
      }
    }
    if (choice === "accept") await retryCleanup();
  }

  function trimCombinedOutput() {
    const buffer = combinedBuffer.current;
    const excess = buffer.rows.length - 4000;
    if (excess > 0) {
      buffer.rows.splice(0, excess);
      buffer.discarded = true;
    }
  }

  function captureOutput(run: ActiveRun, event: OutputEvent) {
    const source = run.runId + ":" + run.generation;
    const previous = pendingLines.current.get(source) ?? "";
    const lines = (previous + event.text).split("\n");
    const tail = (lines.pop() ?? "").slice(-8192);
    pendingLines.current.set(source, tail);
    const buffer = combinedBuffer.current;
    function row(line: string, key: string) {
      return {
        key,
        runId: run.runId,
        label: run.projectName + " · " + run.label,
        time: event.timestamp_ms,
        text: line
          .replace(/\x1b\][^\x07]*?(?:\x07|\x1b\\)/g, "")
          .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
          .split(/\r(?!$)/)
          .pop()!
          .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
          .slice(-8192),
      };
    }
    lines.forEach((line, index) => buffer.rows.push(row(line, source + ":" + event.seq + ":" + index)));
    const partial = row(tail, source + ":partial:" + event.seq);
    if (partial.text) buffer.partial.set(source, partial);
    else buffer.partial.delete(source);
    trimCombinedOutput();
  }

  function archivePartialOutput(run: ActiveRun) {
    const source = run.runId + ":" + run.generation;
    const buffer = combinedBuffer.current;
    const partial = buffer.partial.get(source);
    if (partial) buffer.rows.push(partial);
    buffer.partial.delete(source);
    pendingLines.current.delete(source);
    trimCombinedOutput();
  }

  const hasSessionOutput = runs.length > 0 || combinedBuffer.current.rows.length > 0;
  const currentRun = runs.find((item) => item.runId === focusedRun) ?? runs[0];
  const otherRuns = runs.filter((item) => item.runId !== currentRun?.runId);
  const companion = otherRuns.find((item) => item.runId === secondRun) ?? otherRuns[0];
  const showSplit = split && wide && !!companion;
  const narrowRun = split && !wide && lastPanelFocus === companion?.runId ? companion : currentRun;
  const focusedSession = sessions.find(
    (s) => s.runs.includes((showSplit ? currentRun : narrowRun)?.runId) && !s.id.startsWith("profile:"),
  );
  const chosenCommand = commands.find((command) => command.label === chosen);

  return (
    <>
      {dialog}
      {palette && (
        <Palette
          favoritesOnly={palette === "favorites"}
          projects={projects}
          close={() => setPalette(undefined)}
          onPage={setPage}
          onOpen={(s) => perform(() => openWorkSession(s))}
          onProject={(p) => {
            setGroupFilter(null);
            setQuery("");
            setFilter("all");
            setPage("projects");
            perform(() => selectProject(p));
          }}
        />
      )}
      <div className="app" hidden={intro} data-menu={menu} data-compact={compact} data-presenting={presentation}>
        <aside className="sidebar">
          <div className="brand">
            <span className="mark" aria-hidden="true">
              {"11110100011000111110100011000111110".split("").map((dot, index) => (
                <i key={index} className={dot === "1" ? "lit" : undefined} />
              ))}
            </span>{" "}
            Benchport
          </div>
          <button className="quick" onClick={() => setPalette("all")}>
            Quick switch <kbd>Ctrl K</kbd>
          </button>
          <nav ref={navigation} aria-label="Benchport" className="nav">
            {routes.map((route) => (
              <button
                key={route}
                aria-current={page === route ? "page" : undefined}
                onClick={() => {
                  setMenu(false);
                  setPage(route);
                }}
              >
                <Icon page={route} />
                {pages[route][0]}
                {page === route && <span className="route-marker" aria-hidden="true" />}
              </button>
            ))}
          </nav>
          {page === "projects" && (
            <>
              <h3 className="eyebrow">Groups</h3>
              <div className="nav">
                <button
                  aria-pressed={groupFilter === null}
                  onClick={() => {
                    setGroupFilter(null);
                    setPage("projects");
                  }}
                >
                  All projects
                </button>
                {groups.map((group) => (
                  <div className="group-row" key={group.id}>
                    <button
                      aria-pressed={groupFilter === group.id}
                      onClick={() => {
                        setGroupFilter(group.id);
                        setPage("projects");
                      }}
                    >
                      {group.parent && <span aria-hidden="true">↳</span>}
                      {group.color && (
                        <span className="group-color" aria-hidden="true" style={{ background: group.color }} />
                      )}
                      {group.icon && <span aria-hidden="true">{group.icon}</span>}
                      {group.name}
                    </button>
                    <button
                      className="icon-only"
                      aria-label={"Delete group " + group.name}
                      onClick={() => perform(() => dropGroup(group))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
                <button onClick={() => perform(newGroup)}>+ New group</button>
              </div>
            </>
          )}
          <div className="nav quit">
            <button onClick={() => perform(quitBenchport)}>Quit Benchport</button>
          </div>
          <div className="host">
            <span aria-hidden="true">▪</span> My workstation
          </div>
        </aside>

        <main className="main">
          <div className="window-path eyebrow">
            <button className="menu-toggle" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              {menu ? "× Close" : "☰ Menu"}
            </button>
            <span className="route-label" key={page}>
              Benchport &nbsp;/&nbsp; {pages[page][0]}
            </span>
            <span className="host-label">
              {privateMode ? "[ OUTPUT OFF ]" : presentation ? "[ PRESENTING ]" : "[ LOCAL ]"}
            </span>
            <button className="quick-mini" onClick={() => setPalette("all")}>
              Ctrl K
            </button>
          </div>
          {starting && (
            <div className="notice" role="status" data-working>
              {preparingName || "Opening"}…
              <button
                onClick={() => {
                  launch.current?.abort();
                  setPreparingName("Cancelling launch");
                  if (preparingProfile.current)
                    void cancelPreparation(preparingProfile.current).catch((cause) => setError(String(cause)));
                }}
              >
                Cancel launch
              </button>
            </div>
          )}
          {error && (
            <div className="notice" role="alert">
              {error} <button onClick={() => setError("")}>Dismiss</button>
            </div>
          )}
          <section className="page library" hidden={page !== "projects"}>
            <header className="page-head">
              <h1>Library</h1>
              <details className="add-menu">
                <summary>+ Add resource{suggestions > 0 && <span> · {suggestions} suggested</span>}</summary>
                <div className="row wrap">
                  <button className="primary" onClick={() => perform(() => addOrigin("folder"))}>
                    <FolderPlus size={16} /> Add folder
                  </button>
                  <button onClick={() => perform(() => addOrigin("installed_app"))}>Add installed app</button>
                  <button onClick={() => perform(() => addOrigin("portable"))}>Add executable</button>
                  <ImportProjects
                    onSuggestions={setSuggestions}
                    projects={projects}
                    onImport={async (candidates) => {
                      for (const candidate of candidates) {
                        const item = await addProject(candidate.path, candidate.name);
                        setProjects((items) => [...items, item]);
                        setMembership((items) => ({ ...items, [item.id]: [] }));
                      }
                    }}
                  />
                </div>
              </details>
            </header>
            {pendingCleanup > 0 && (
              <div role="alert" className="notice">
                {pendingCleanup} credential sets could not be removed. Unlock your credential store.
                <button onClick={() => perform(retryCleanup)}>Retry cleanup</button>
              </div>
            )}
            {archived.length > 0 && (
              <details className="profile-editor">
                <summary>Archived · {archived.length}</summary>
                {archived.map((item) => (
                  <div className="row wrap" key={item.id}>
                    {item.name}
                    <button
                      onClick={() =>
                        perform(async () => {
                          await setArchived(item.id, false);
                          await loadCatalog();
                        })
                      }
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </details>
            )}

            {activeGroup && (
              <GroupEditor
                key={activeGroup.id}
                group={activeGroup}
                groups={groups}
                onSave={(group) =>
                  perform(async () => {
                    await updateGroup(group);
                    setGroups(await listGroups());
                  })
                }
                onFavorite={() =>
                  perform(async () => {
                    const session = (await listSessions()).find((item) => item.id === activeGroup.favorite_session);
                    if (!session) throw new Error("This group has no available favorite session.");
                    await openWorkSession(session);
                  })
                }
              />
            )}

            {visibleProjects.length === 0 && (
              <p className="muted">
                {projects.length
                  ? "No projects match the current search or group."
                  : "Add a project folder to start a local run."}
              </p>
            )}
            {projects.length > 0 && (
              <div className="row wrap library-controls">
                <input
                  className="project-search"
                  type="search"
                  aria-label="Search projects"
                  placeholder="Search projects…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <label>
                  Show{" "}
                  <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                    <option value="all">All resources</option>
                    <option value="folder">Projects</option>
                    <option value="installed_app">Apps</option>
                    <option value="portable">Executables</option>
                  </select>
                </label>
                <button
                  aria-pressed={layout === "list"}
                  onClick={() => {
                    if (layout !== "list") libraryMotion.measure();
                    setLayout("list");
                  }}
                >
                  List
                </button>
                <button
                  aria-pressed={layout === "grid"}
                  onClick={() => {
                    if (layout !== "grid") libraryMotion.measure();
                    setLayout("grid");
                  }}
                >
                  Grid
                </button>
                <details>
                  <summary>Saved views</summary>
                  <div className="row wrap">
                    <input
                      aria-label="View name"
                      value={viewName}
                      onChange={(event) => setViewName(event.target.value)}
                    />
                    <button
                      disabled={!viewName.trim()}
                      onClick={() => {
                        const name = viewName.trim();
                        storeViews([
                          ...views.filter((view) => view.name !== name),
                          { name, query, group: groupFilter, layout },
                        ]);
                        setViewName("");
                      }}
                    >
                      Save view
                    </button>
                  </div>
                  {views.map((view) => (
                    <div className="row wrap" key={view.name}>
                      <button
                        onClick={() => {
                          setQuery(view.query);
                          libraryMotion.measure();
                          setLayout(view.layout);
                          setGroupFilter(groups.some((group) => group.id === view.group) ? view.group : null);
                        }}
                      >
                        {view.name}
                      </button>
                      <button
                        aria-label={"Remove view " + view.name}
                        onClick={() => storeViews(views.filter((item) => item.name !== view.name))}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </details>
              </div>
            )}
            <div className={"library-body" + (selected ? " has-detail" : "")}>
              <ul ref={libraryMotion.container} className={"list" + (layout === "grid" ? " project-grid" : "")}>
                {visibleProjects.map((project) => (
                  <li className={selected?.id === project.id ? "selected" : ""} key={project.id}>
                    <div className="group-row">
                      <button
                        className="project-link"
                        onClick={() => perform(() => selectProject(project))}
                        aria-pressed={selected?.id === project.id}
                      >
                        <span className="project-mark" aria-hidden="true">
                          {project.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span>
                          {project.name}
                          <small className="resource-kind">
                            {project.origin_kind === "folder"
                              ? "Project folder"
                              : project.origin_kind === "portable"
                                ? "Executable"
                                : "Installed app"}
                          </small>
                        </span>
                      </button>
                      <button
                        className="icon-only"
                        aria-label={"Remove " + project.name + " from catalog"}
                        onClick={() => perform(() => remove(project))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {selected && (
                <section className="project-details" aria-label={selected.name} key={selected.id}>
                  <div className="page-head">
                    <h2>{selected.name}</h2>
                    <button onClick={() => perform(() => moveProject(selected))}>
                      {selected.origin_kind === "folder" ? "Locate folder" : "Locate app file"}
                    </button>
                  </div>
                  <p className="mono path">{selected.local_ref}</p>
                  {selected.origin_kind === "installed_app" ? (
                    <div className="row wrap">
                      <button
                        className="primary"
                        onClick={() =>
                          perform(async () => {
                            setLaunchRequested(undefined);
                            await openInstalledApp(selected.id);
                            setLaunchRequested(selected.id);
                          })
                        }
                      >
                        Open installed app
                      </button>
                      {launchRequested === selected.id && (
                        <span role="status">Launch requested on this workstation</span>
                      )}
                    </div>
                  ) : (
                    <div className="row wrap">
                      <select
                        aria-label="Discovered command"
                        value={chosen}
                        onChange={(event) => setChosen(event.target.value)}
                      >
                        {!commands.length && <option value="">No command selected</option>}
                        {commands.map((command) => (
                          <option key={command.label}>{command.label}</option>
                        ))}
                      </select>
                      <button
                        className="primary"
                        disabled={!chosenCommand || starting}
                        onClick={() => {
                          if (chosenCommand)
                            perform(() =>
                              startCommand(
                                selected,
                                chosenCommand.label,
                                chosenCommand.command,
                                chosenCommand.args,
                                projectDirectory(selected),
                              ),
                            );
                        }}
                      >
                        <Play size={15} /> Start
                      </button>
                      <button disabled={!chosenCommand} onClick={() => perform(saveCurrentAsProfile)}>
                        Save as profile
                      </button>
                    </div>
                  )}
                  {chosenCommand && (
                    <p className="mono path">
                      {chosenCommand.command} {chosenCommand.args.join(" ")}
                    </p>
                  )}
                  {selected.origin_kind !== "installed_app" && (
                    <ProfileEditor
                      key={selected.id}
                      directory={projectDirectory(selected)}
                      busy={starting}
                      onRun={(label, command, args, directory, readiness, env) =>
                        perform(() => startCommand(selected, label, command, args, directory, env, readiness))
                      }
                      onSave={(name, command, args, dir, readiness, steps, env, secretEnv) =>
                        perform(async () => {
                          const request = selection.current;
                          const profile = await saveProfile({
                            projectId: selected.id,
                            name,
                            command,
                            args,
                            dir,
                            readiness,
                            steps,
                            env,
                            secretEnv,
                          });
                          if (request === selection.current)
                            setProfiles((items) => [...items.filter((p) => p.id !== profile.id), profile]);
                        })
                      }
                    />
                  )}
                  {selected.origin_kind === "folder" && (
                    <RuntimeDetails key={selected.local_ref} directory={selected.local_ref} />
                  )}
                  {profiles.length > 0 && <h3>Saved profiles</h3>}
                  {profiles.map((profile) => (
                    <div className="row profile" key={profile.id}>
                      <p className="profile-cwd mono path">{profile.dir}</p>
                      <button
                        disabled={starting}
                        onClick={() =>
                          perform(() =>
                            startSession({ name: selected.name + " · " + profile.name, profiles: [profile.id] }),
                          )
                        }
                      >
                        <Play size={14} /> {profile.name}
                      </button>
                      <code className="path">
                        {profile.command} {profile.args.join(" ")}
                      </code>
                      {profile.steps.some((step) => !step.required) && (
                        <label className="row">
                          <input
                            type="checkbox"
                            disabled={starting}
                            checked={skipOptional === profile.id}
                            onChange={(event) => setSkipOptional(event.target.checked ? profile.id : undefined)}
                          />{" "}
                          Skip optional steps once
                        </label>
                      )}
                      {profile.steps.length > 0 && (
                        <details>
                          <summary>Preparation plan</summary>
                          <ol>
                            {profile.steps.map((step) => (
                              <li key={step.id}>
                                <code>
                                  {step.command} {step.args.join(" ")}
                                </code>
                                {" · " +
                                  step.condition.replace(/_/g, " ") +
                                  (step.required ? " · Required" : " · Optional")}
                              </li>
                            ))}
                          </ol>
                        </details>
                      )}
                      <RuntimeDetails
                        key={profile.dir}
                        profileId={profile.id}
                        directory={profile.dir}
                        env={profile.env}
                      />
                      {selected.origin_kind === "folder" && (
                        <button
                          onClick={() => {
                            setResume({ ...profile });
                            setPage("recipes");
                          }}
                        >
                          Runtime requirements
                        </button>
                      )}
                      <button
                        onClick={() =>
                          perform(async () => {
                            const path = await save({
                              title: "Export portable recipe",
                              defaultPath: "benchport-recipe.json",
                              filters: [{ name: "Recipe JSON", extensions: ["json"] }],
                            });
                            if (path) await exportRecipe(selected.id, profile.id, path);
                          })
                        }
                      >
                        Export recipe
                      </button>
                      <button
                        className="icon-only"
                        aria-label={"Delete profile " + profile.name}
                        onClick={() => perform(() => remove(selected, profile))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                  {groups.length > 0 && (
                    <fieldset className="memberships">
                      <legend>Groups</legend>
                      {groups.map((group) => (
                        <label className="row" key={group.id}>
                          <input
                            type="checkbox"
                            checked={membership[selected.id]?.includes(group.id) ?? false}
                            onChange={() => perform(() => toggleMembership(selected, group))}
                          />{" "}
                          {group.name}
                        </label>
                      ))}
                    </fieldset>
                  )}
                </section>
              )}
            </div>
          </section>

          <section className="page workspace" hidden={page !== "workspace"}>
            <header className="page-head">
              <div>
                <h1>Workspace</h1>
                <p className="muted">
                  {focusedSession
                    ? focusedSession.name + " · " + focusedSession.runs.length + " managed"
                    : "Local executions"}
                </p>
              </div>
              {hasSessionOutput && (
                <div className="row wrap" aria-label="Workspace layout">
                  <button
                    aria-pressed={!combined && !showSplit}
                    onClick={() => {
                      setCombined(false);
                      setSplit(false);
                    }}
                  >
                    Tabs
                  </button>
                  {!!companion && wide && (
                    <button
                      aria-pressed={!combined && showSplit}
                      onClick={() => {
                        setCombined(false);
                        setSplit(true);
                      }}
                    >
                      Split
                    </button>
                  )}
                  {runs.some((run) => run.port) && <button onClick={() => setPage("network")}>Share preview</button>}
                  <button aria-pressed={combined} onClick={() => setCombined(true)}>
                    Session output
                  </button>
                </div>
              )}
            </header>
            {runs.length === 0 ? (
              <div className="empty" hidden={combined}>
                <div>
                  <TerminalIcon size={28} />
                  <p>Start a project to open its terminal.</p>
                  <button onClick={() => setPage("projects")}>Browse projects</button>
                </div>
              </div>
            ) : (
              <>
                <div className="run-tabs" hidden={combined} aria-label="Execution panels">
                  {runs.map((item) => (
                    <button
                      key={item.runId}
                      aria-pressed={item.runId === (showSplit ? currentRun : narrowRun)?.runId}
                      onClick={() => {
                        setFocusedRun(item.runId);
                        setLastPanelFocus(item.runId);
                      }}
                    >
                      {item.projectName} <small>{item.label}</small>
                    </button>
                  ))}
                </div>
                {!combined && showSplit && otherRuns.length > 1 && (
                  <label className="companion">
                    Compare with{" "}
                    <select value={companion.runId} onChange={(event) => setSecondRun(event.target.value)}>
                      {otherRuns.map((item) => (
                        <option value={item.runId} key={item.runId}>
                          {item.projectName} · {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className={"run-grid" + (showSplit ? " split" : "")} hidden={combined}>
                  {runs.map((item) => {
                    const active = item.runId === (showSplit ? currentRun : narrowRun)?.runId;
                    const visible = active || (showSplit && item.runId === companion?.runId);
                    return (
                      <RunPanel
                        onStatus={(state) => updateStatus(item.runId, state)}
                        key={item.runId}
                        {...item}
                        visible={visible}
                        active={active}
                        workspaceVisible={page === "workspace" && !intro && !combined}
                        onFocus={() => setLastPanelFocus(item.runId)}
                        onOutputEvent={(event) => captureOutput(item, event)}
                        onOutputGap={() => {
                          combinedBuffer.current.discarded = true;
                        }}
                        onStop={async () => {
                          if (confirmRunImpact(item, "Stop")) await stopRun(item.runId);
                        }}
                        onRestart={async () => {
                          if (!confirmRunImpact(item, "Restart")) return;
                          await restartRun(item.runId);
                          updateStatus(item.runId, "running");
                          setWorkResults((previous) =>
                            Object.fromEntries(
                              Object.entries(previous).map(([session, results]) => [
                                session,
                                Object.fromEntries(
                                  Object.entries(results).map(([key, result]) => [
                                    key,
                                    result.runId === item.runId ? { ...result, status: "running" as const } : result,
                                  ]),
                                ),
                              ]),
                            ),
                          );
                          archivePartialOutput(item);
                          setRuns((items) =>
                            items.map((run) =>
                              run.runId === item.runId ? { ...run, generation: run.generation + 1 } : run,
                            ),
                          );
                        }}
                        onClose={() =>
                          perform(async () => {
                            await closeRun(item.runId);
                            forgetRun(item.runId);
                            archivePartialOutput(item);
                            setRuns((items) => items.filter((run) => run.runId !== item.runId));
                          })
                        }
                      />
                    );
                  })}
                </div>
              </>
            )}
            <CombinedOutput buffer={combinedBuffer} visible={combined && page === "workspace" && !intro} />
          </section>

          <SessionsPage
            visible={page === "sessions" && !intro}
            profiles={catalogProfiles}
            projects={projects}
            onAddApp={() => addOrigin("installed_app", false)}
            sessions={sessions.filter((s) =>
              s.runs.some((id) => !runStates[id] || ["starting", "running"].includes(runStates[id])),
            )}
            results={workResults}
            clearResults={(id) => setWorkResults((prev) => ({ ...prev, [id]: {} }))}
            busy={starting || stoppingSession || workBusy}
            onStart={(session, ids) => perform(() => openWorkSession(session, ids))}
            onStop={(session) => perform(() => stopSession(session))}
          />
          <RecipesPage
            resume={resume}
            projects={projects}
            visible={page === "recipes" && !intro}
            onImported={(profile, project) => {
              if (project) {
                setProjects((items) => (items.some((item) => item.id === project.id) ? items : [...items, project]));
              }
              if (profile.project_id === selected?.id) setProfiles((items) => [...items, profile]);
            }}
          />
          <NetworkPage
            presenting={presentation}
            visible={page === "network" && !intro}
            runs={runs.filter((r) => runStates[r.runId] === "running")}
          />
          <RunHistory visible={page === "runs" && !intro} />

          <section className="page" hidden={page !== "appearance"}>
            <header className="page-head">
              <h1>Preferences</h1>
            </header>
            <fieldset className="appearance-options">
              <legend>Desktop</legend>
              <div className="row wrap">
                <label>
                  Open on{" "}
                  <select value={home} onChange={(e) => setHome(e.target.value as Page)}>
                    <option value="sessions">Sessions</option>
                    <option value="projects">Library</option>
                  </select>
                </label>
                <label>
                  <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} /> Compact
                  controls
                </label>
                <label>
                  <input type="checkbox" checked={large} onChange={(e) => setLarge(e.target.checked)} /> Larger text
                </label>
              </div>
            </fieldset>
            <fieldset className="appearance-options">
              <legend>Privacy on this launch</legend>
              <label className="row">
                <input type="checkbox" checked={presentation} onChange={(e) => setPresentation(e.target.checked)} />{" "}
                Mask path fields and private previews
              </label>
              <p className="muted">Terminal output, logs, errors and system dialogs may still show sensitive text.</p>
              <label className="row">
                <input
                  type="checkbox"
                  checked={privateMode}
                  onChange={(e) => perform(() => historySettings(e.target.checked, retain, capture))}
                />{" "}
                Do not save output for new runs
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={capture}
                  onChange={(e) => perform(() => historySettings(privateMode, retain, e.target.checked))}
                />{" "}
                Capture Git and supported tool versions on launch
              </label>
              <label>
                Keep completed runs{" "}
                <select
                  value={retain}
                  onChange={(e) => perform(() => historySettings(privateMode, Number(e.target.value), capture))}
                >
                  {[10, 50, 100, 250, 500].map((count) => (
                    <option key={count}>{count}</option>
                  ))}
                </select>
              </label>
              <p className="muted">
                Retention is applied when a run finishes. Version capture runs read-only Git and tool version commands.
                Terminal output stays visible. Run metadata and previous logs remain in History.
              </p>
            </fieldset>
            <fieldset className="appearance-options">
              <legend>Theme</legend>
              <div className="row wrap">
                {(["paper", "carbon", "system"] as const).map((value) => (
                  <button key={value} aria-pressed={theme === value} onClick={() => setTheme(value)}>
                    {value[0].toUpperCase() + value.slice(1)}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset className="appearance-options">
              <legend>Accent</legend>
              <div className="row wrap">
                {(
                  [
                    ["default", "Rust / Copper"],
                    ["cobalt", "Cobalt"],
                    ["berry", "Berry"],
                    ["custom", "Custom"],
                  ] as const
                ).map(([value, label]) => (
                  <button key={value} aria-pressed={accent === value} onClick={() => setAccent(value)}>
                    {label}
                  </button>
                ))}
                {accent === "custom" && (
                  <input
                    type="color"
                    aria-label="Custom accent color"
                    value={customAccent}
                    onChange={(event) => setCustomAccent(event.target.value)}
                  />
                )}
              </div>
            </fieldset>
            <label className="row">
              <input
                type="checkbox"
                checked={reduceMotion}
                onChange={(event) => setReduceMotion(event.target.checked)}
              />{" "}
              Reduce motion
            </label>
            <p>
              <button ref={replayButton} onClick={() => setIntro(true)}>
                Replay ASCII opening
              </button>
            </p>
            <p className="mono muted">{version}</p>
          </section>
        </main>
      </div>
      {intro && <Opening theme={resolvedTheme} reduceMotion={motionDisabled} onClose={dismissIntro} />}
    </>
  );
}
