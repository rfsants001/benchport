import { readIds } from "./preferences";
import { useDecision } from "./components/Decision";
import {
  appVersion,
  beginSession,
  endSession,
  controlSessionItem,
  sessionResources,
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
import { useEffect, useRef, useState } from "react";
import { groupIds } from "./telemetry";
import { Appearance, useAppearance } from "./components/Appearance";
import { diagnostic, t, useLanguage } from "./i18n";
import { Monitor } from "./components/Monitor";
import { useListMotion, useRouteMarker } from "./motion";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { Icon, pageLabels, routes, Palette, type Page } from "./components/Navigation";
import { Play, FolderPlus, Terminal as TerminalIcon, Trash2 } from "lucide-react";
import {
  addProject,
  assignProjectToGroup,
  createGroup,
  deleteGroup,
  deleteProfile,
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
import { projectCommands, projectDirectory } from "./projectCommands";
import { ProfileEditor } from "./components/ProfileEditor";
import { GroupEditor } from "./components/GroupEditor";
import { RuntimeDetails } from "./components/RuntimeDetails";
import { SessionsPage, type CatalogProfile } from "./components/SessionsPage";
import {
  activeRun,
  canClose,
  createLaunch,
  logActivity,
  recordItem,
  resourceResult,
  sharedRuns,
  shutdownOrder,
  stopConfirmed,
  useLiveSessions,
  type LiveSession,
  type SessionAction,
} from "./live";
import { RecipesPage } from "./components/RecipesPage";
import { NetworkPage } from "./components/NetworkPage";
import { RunHistory } from "./components/RunHistory";
import { Opening } from "./components/Opening";

interface ActiveRun {
  projectId: string;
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
  useLanguage();
  const settings = useAppearance();
  const { compact, motionDisabled } = settings;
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
  const [privateMode, setPrivateMode] = useState(false);
  const [capture, setCapture] = useState(false);
  const [retain, setRetain] = useState(() => {
    const saved = Number(localStorage.getItem("benchport.keep"));
    return [10, 50, 100, 250, 500].includes(saved) ? saved : 100;
  });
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
  }, [home]);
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
  const [intro, setIntro] = useState(() => localStorage.getItem("benchport.tour.v2") !== "seen");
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
  const [monitorPaused, setMonitorPaused] = useState(false);
  const { sessions, setSessions, frame, selectedId, select, change } = useLiveSessions(
    page === "monitor",
    monitorPaused,
  );
  const [lastResults, setLastResults] = useState<Record<string, Record<string, ItemResult>>>({});
  const [sessionReport, setSessionReport] = useState("");
  const [recentActivity, setRecentActivity] = useState<Pick<LiveSession, "id" | "name" | "activity">[]>([]);
  const [returnSession, setReturnSession] = useState<string>();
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

  useEffect(() => {
    const windowWidth = matchMedia("(min-width: 1050px)");
    const onWidth = () => setWide(windowWidth.matches);
    windowWidth.addEventListener("change", onWidth);
    return () => {
      windowWidth.removeEventListener("change", onWidth);
    };
  }, []);

  useEffect(() => {
    void appVersion()
      .then(setVersion)
      .catch((e) => setError(diagnostic(e)));
    void historyOptions(false, retain, false).catch((e) => setError(diagnostic(e)));
    void retryCleanup().catch((cause) => setError(diagnostic(cause)));
    void loadCatalog().catch((cause) => setError(diagnostic(cause)));
  }, []);

  function perform(action: () => Promise<unknown>) {
    setError("");
    void action().catch((cause) => setError(diagnostic(cause)));
  }

  function dismissIntro() {
    localStorage.setItem("benchport.tour.v2", "seen");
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
    const name = window.prompt(t("groupName"));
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
  const visibleGroups = groupIds(groups, groupFilter);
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
          ? t("chooseProjectFolder")
          : kind === "portable"
            ? t("chooseExecutable")
            : t("chooseInstalledApp"),
      filters:
        kind === "installed_app" && !mac
          ? [{ name: t("installedApplication"), extensions: windows ? ["lnk", "exe"] : ["desktop"] }]
          : undefined,
    });
  }

  async function addApplications() {
    const mac = /Mac/i.test(navigator.platform);
    const picked = await open({
      title: t("chooseInstalledApps"),
      directory: mac,
      multiple: true,
      filters: mac
        ? undefined
        : [
            {
              name: t("installedApplications"),
              extensions: /Win/i.test(navigator.platform) ? ["exe", "lnk"] : ["desktop"],
            },
          ],
    });
    if (!picked) return;
    const normalize = (path: string) =>
      /Win/i.test(navigator.platform) ? path.replace(/\//g, "\\").toLowerCase() : path;
    const known = new Set(
      [...projects, ...archived].filter((p) => p.origin_kind === "installed_app").map((p) => normalize(p.local_ref)),
    );
    const added: Project[] = [];
    let skipped = 0,
      failed = 0;
    for (const path of Array.isArray(picked) ? picked : [picked]) {
      if (known.has(normalize(path))) {
        skipped++;
        continue;
      }
      const name = path
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.(app|lnk|desktop|exe)$/i, "");
      if (!name) {
        failed++;
        continue;
      }
      try {
        const item = await addProject(path, name, "installed_app");
        known.add(normalize(path));
        added.push(item);
        if (groupFilter) await assignProjectToGroup(item.id, groupFilter);
      } catch {
        failed++;
      }
    }
    await loadCatalog();
    setQuery("");
    setFilter("installed_app");
    if (added.length) await selectProject(added[0]);
    setBatch({ added: added.length, skipped, failed });
  }
  const [batch, setBatch] = useState<{ added: number; skipped: number; failed: number }>();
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

  async function selectProject(project: Project) {
    const request = ++selection.current;
    setSkipOptional(undefined);
    setSelected(project);
    setCommands([]);
    setChosen("");
    setProfiles([]);
    const [cmds, profs] = await Promise.all([projectCommands(project), listProfiles(project.id)]);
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
        title: t("relocate") + " " + project.name + "?",
        sensitive: true,
        lines: [project.local_ref + " → " + picked, ...changes, t("movedProfilesWillRecheckPreparationAndRuntime")],
        accept: t("updatePaths"),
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
    const name = window.prompt(t("profileName"), cmd.label);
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
    if (launch.current?.signal.aborted) throw new Error(t("launchCancelled"));
    if (profile?.steps.length) {
      setPreparingName(t("preparing") + " " + profile.name);
      preparingProfile.current = profile.id;
      try {
        await prepareProfile(project.id, profile.id, !workOpening.current && skipOptional === profile.id);
      } finally {
        preparingProfile.current = undefined;
      }
    }
    if (launch.current?.signal.aborted) throw new Error(t("launchCancelled"));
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
        projectId: project.id,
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
    if (!workOpening.current) setPage("workspace");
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
    setPreparingName(t("waitingFor") + " " + row.project.name + " · " + row.profile.name);
    for (let tries = 0; tries < 120; tries++) {
      if (launch.current?.signal.aborted) throw new Error(t("launchCancelled"));
      const state = await getRunState(runId);
      if (state?.state === "completed" && !row.profile.readiness) return;
      if (state?.state === "running" && (!row.profile.readiness || (await runReadiness(runId))?.ready)) return;
      if (!state || state.state === "failed" || state.state === "stopped" || state.state === "completed") break;
      await new Promise((resolve) => window.setTimeout(resolve, 500));
    }
    throw new Error(row.project.name + " " + t("didNotBecomeReadyReviewItsOutput"));
  }

  const workOpening = useRef(false);
  const [workBusy, setWorkBusy] = useState(false);
  const [runStates, setRunStates] = useState<Record<string, string>>({});
  function showSession(id?: string) {
    select(id);
    setPage("sessions");
  }
  function updateStatus(runId: string, state: string) {
    setRunStates((prev) => (prev[runId] === state ? prev : { ...prev, [runId]: state }));
    if (state === "starting") return;
    setSessions((list) =>
      list.map((s) => {
        if (!s.runs.includes(runId)) return s;
        let next = s;
        for (const [id, result] of Object.entries(s.results)) {
          if (result.runId === runId && result.status !== state)
            next = recordItem(next, id, { runId, status: state as ItemResult["status"] });
        }
        return next;
      }),
    );
  }
  function forgetRun(id: string) {
    setSessions((list) =>
      list.map((s) => ({ ...s, runs: s.runs.filter((r) => r !== id) })).filter((s) => s.original || s.runs.length),
    );
    setRunStates((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
  }
  async function openWorkSession(session: SavedSession, requested?: string[]) {
    if (!requested || presentation) {
      const active = !requested && sessions.find((s) => s.original?.id === session.id);
      const [issues, catalog] = await Promise.all([checkSession(session.id), catalogProfiles()]);
      const selection = requested ? session.items.filter((i) => requested.includes(i.id)) : session.items;
      const available = selection.filter((i) => !issues[i.id]);
      const lines = selection.map((i) => {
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
          (diagnostic(issues[i.id] || "") || where || t("unbound"))
        );
      });
      if (!available.length) {
        setError(t("nothingReadyEdit") + " " + session.name + " " + t("toRestoreTheMissingItems"));
        return;
      }
      const answer = await ask({
        title: session.name + " · " + available.length + "/" + selection.length + " " + t("available"),
        sensitive: true,
        lines: [...lines, t("sessionControlHint")],
        accept: active
          ? t("viewSession")
          : requested
            ? t("openItem")
            : available.length === selection.length
              ? t("openAll")
              : t("openAvailable"),
        alternate: active ? t("anotherLaunch") : undefined,
      });
      if (answer === "cancel") return;
      if (active && answer === "accept") {
        showSession(active.id);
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

  async function dispatchSession(
    session: SavedSession,
    requested?: string[],
    snapshot?: CatalogProfile[],
    existing?: LiveSession,
  ) {
    const signal = launch.current!.signal;
    const launchId = existing?.id ?? (await beginSession(session.id));
    if (!existing) {
      const next = logActivity(createLaunch(launchId, session.name, session), session.name, t("openingLabel"));
      setLastResults((previous) => ({ ...previous, [session.id]: {} }));
      setSessions((list) => [...list, next]);
    }
    setSessionReport("");
    showSession(launchId);

    workOpening.current = true;
    setWorkBusy(true);
    const record = (id: string, result: ItemResult) => change(launchId, (s) => recordItem(s, id, result));
    const needs: Record<string, string[]> = {};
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
              record(item.id, { status: "blocked", detail: t("chooseAnAvailableRunProfileInEdit") });
              continue;
            }
            await startSession({ name: session.name, profiles: [item.value] }, started, catalog, needs);
            if (!started.has(item.value)) throw new Error(t("theRunDidNotStart"));
            record(item.id, { status: "running", runId: started.get(item.value) });
          } else {
            if (!item.value) {
              record(item.id, { status: "blocked", detail: t("chooseALocalResourceInEdit") });
              continue;
            }
            record(item.id, resourceResult(await openSessionItem(launchId, item.id)));
          }
        } catch (cause) {
          record(item.id, { status: "failed", detail: diagnostic(cause) });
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
              detail: t("startTheLinkedProfileWithAReadiness"),
            });
            return;
          }
          record(item.id, { status: "opening", detail: t("waitingForReadiness") });
          try {
            await waitForProvider(runId, row);
            if (signal.aborted) throw new Error(t("launchCancelled"));
            record(item.id, resourceResult(await openSessionItem(launchId, item.id)));
          } catch (cause) {
            record(item.id, { status: "failed", detail: diagnostic(cause) });
          }
        }),
      );
    } finally {
      if (signal.aborted) setError(t("launchCancelledNoMoreItemsWillOpen"));
      change(launchId, (s) => {
        const next = { ...s, runs: [...new Set([...s.runs, ...started.values()])], needs: { ...s.needs, ...needs } };
        return signal.aborted ? logActivity(next, s.name, t("launchCancelled")) : next;
      });
      setPreparingName("");

      workOpening.current = false;
      setWorkBusy(false);
    }
  }

  async function startSession(
    session: Pick<SavedSession, "name" | "profiles">,
    workTargets?: Map<string, string>,
    snapshot?: CatalogProfile[],
    needs: Record<string, string[]> = {},
  ) {
    const execute = async () => {
      const catalog = snapshot ?? (await catalogProfiles());
      const order = await launchOrder(session.profiles);
      if (!order.length) throw new Error(t("selectAtLeastOneProfile"));
      const rows = order.map((step) => ({
        step,
        row: catalog.find((item) => item.profile.id === step.profile),
      }));
      if (rows.some(({ row }) => !row)) throw new Error(t("aProfileInThisSessionNoLonger"));
      const targets = new Map<string, string>();
      const newRuns: string[] = [];
      const providers = new Set(order.flatMap((step) => step.waits_on));
      try {
        for (const { step, row } of rows) {
          if (!row) continue;
          if (launch.current?.signal.aborted) throw new Error(t("launchCancelled"));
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
          needs[runId] = step.waits_on.map((profileId) => targets.get(profileId)).filter((id): id is string => !!id);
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
      const id = "profile:" + session.profiles.join(",");
      const entry = { ...createLaunch(id, session.name), runs: ids, needs };
      setSessions((list) => [...list.filter((s) => s.id !== id), entry]);
      setFocusedRun(ids[ids.length - 1]);
      setLastPanelFocus(ids[ids.length - 1]);
      setCombined(false);
      setPage("workspace");
    };
    return workTargets ? execute() : guardedStart(execute);
  }

  async function restartActive(item: ActiveRun) {
    await restartRun(item.runId);
    updateStatus(item.runId, "running");
    archivePartialOutput(item);
    setRuns((items) =>
      items.map((run) => (run.runId === item.runId ? { ...run, generation: run.generation + 1 } : run)),
    );
  }

  function resourceUpdate(session: LiveSession, id: string, result: ItemResult) {
    change(session.id, (s) => recordItem(s, id, result));
  }

  async function closeResource(session: LiveSession, id: string) {
    await controlSessionItem(session.id, id, "close");
    for (let i = 0; i < 16; i++) {
      await new Promise((resolve) => setTimeout(resolve, 180));
      const resource = (await sessionResources()).find((row) => row.launchId === session.id && row.itemId === id);
      if (resource?.kind === "closed") {
        resourceUpdate(session, id, resourceResult(resource));
        return;
      }
    }
    throw new Error(t("waitingForApp"));
  }

  async function actOnItem(session: LiveSession, action: SessionAction, id: string) {
    const run = runs.find((r) => r.runId === id);
    if (action === "terminal" && run) {
      setReturnSession(session.id);
      setFocusedRun(id);
      setLastPanelFocus(id);
      setCombined(false);
      setSplit(false);
      setPage("workspace");
      return;
    }
    if (stoppingSession || startingLock.current) return;
    const item = session.original?.items.find((i) => i.id === id);
    if (action === "open" && session.original && item) {
      const saved = session.original;
      return guardedStart(() => dispatchSession(saved, [id], undefined, session));
    }
    setStoppingSession(true);
    try {
      if (action === "stop" || action === "restart") {
        if (!run || !session.runs.includes(id)) return;
        const shared = sharedRuns(session, sessions).has(id);
        const dependent = sessions.some(
          (s) =>
            (!shared || action !== "stop" || s.id === session.id) &&
            s.runs.some((other) => s.needs[other]?.includes(id) && activeRun(runStates[other])),
        );
        if (dependent) throw new Error(t("activeDependents"));
        if (shared && action === "stop") {
          change(session.id, (s) => {
            let next = { ...s, runs: s.runs.filter((r) => r !== id) };
            for (const [key, result] of Object.entries(s.results))
              if (result.runId === id) next = recordItem(next, key, { detached: true, status: "stopped" });
            return next;
          });
          return;
        }
        if (shared && !confirmRunImpact(run, t("restart"))) return;
        if (action === "restart") await restartActive(run);
        else updateStatus(id, await stopConfirmed(id));
        change(session.id, (s) => logActivity(s, run.label, action === "restart" ? t("restart") : t("badge_stopped")));
      } else if (item) {
        if (action === "close") await closeResource(session, id);
        else if (action === "detach" || action === "focus") {
          await controlSessionItem(session.id, id, action);
          if (action === "detach") resourceUpdate(session, id, { status: "stopped", detached: true });
        }
      }
    } catch (cause) {
      change(session.id, (s) => logActivity(s, item?.label ?? run?.label ?? s.name, diagnostic(cause)));
      throw cause;
    } finally {
      setStoppingSession(false);
    }
  }

  async function stopSession(session: LiveSession) {
    if (startingLock.current || stoppingSession) return;
    const shared = sharedRuns(session, sessions);
    const live = shutdownOrder(session).filter((id) => activeRun(runStates[id]));
    const name = (id: string) => runs.find((r) => r.runId === id)?.label ?? session.name;
    const items = (session.original?.items ?? []).filter((item) => {
      const result = session.results[item.id];
      return result?.resource && !result.detached && result.resource.kind !== "closed";
    });
    const lines = [
      ...live.map((id) => (shared.has(id) ? t("keepShared") : t("stop")) + " · " + name(id)),
      ...items.map(
        (item) => (canClose(session.results[item.id]) ? t("close") : t("keepExternal")) + " · " + item.label,
      ),
    ];
    if (
      (await ask({
        title: session.name,
        lines: lines.length ? lines : [t("endTracking")],
        accept: t("stopSession"),
        sensitive: true,
      })) !== "accept"
    )
      return;
    setStoppingSession(true);
    const errors: string[] = [];
    const retained = new Set<string>(shared);
    const final = { ...session.results };
    try {
      for (const id of live) {
        if ([...retained].some((child) => session.needs[child]?.includes(id))) retained.add(id);
        if (retained.has(id)) continue;
        try {
          const state = await stopConfirmed(id);
          updateStatus(id, state);
          for (const [key, result] of Object.entries(final))
            if (result.runId === id) final[key] = { ...result, status: state as ItemResult["status"] };
        } catch (e) {
          retained.add(id);
          errors.push(name(id) + " · " + diagnostic(e));
        }
      }
      await Promise.all(
        items.map(async (item) => {
          try {
            if (canClose(session.results[item.id])) await closeResource(session, item.id);
            else await controlSessionItem(session.id, item.id, "detach");
            final[item.id] = { status: "stopped", detached: !canClose(session.results[item.id]) };
            resourceUpdate(session, item.id, final[item.id]);
          } catch (e) {
            errors.push(item.label + " · " + diagnostic(e));
          }
        }),
      );
      if (errors.length) {
        change(session.id, (s) => logActivity(s, session.name, errors.join(" · ")));
        throw new Error(errors.join(" · "));
      }
      if (session.original) {
        await endSession(session.id);
        const savedId = session.original.id;
        for (const [key, result] of Object.entries(final))
          if (result.runId && retained.has(result.runId)) final[key] = { status: "stopped", detached: true };
        setLastResults((previous) => ({ ...previous, [savedId]: final }));
      }
      let finished = session;
      for (const [key, result] of Object.entries(final)) finished = recordItem(finished, key, result);
      const { id, name: label, activity } = logActivity(finished, session.name, t("sessionEnded"));
      setRecentActivity((previous) => [{ id, name: label, activity }, ...previous.slice(0, 9)]);
      setSessions((list) => list.filter((s) => s.id !== session.id));
      select(undefined);
      setSessionReport(
        session.name +
          " · " +
          t("sessionEnded") +
          " · " +
          t("preservedItems") +
          " " +
          (live.filter((id) => retained.has(id)).length + items.filter((i) => !canClose(session.results[i.id])).length),
      );
    } finally {
      setStoppingSession(false);
    }
  }

  function confirmRunImpact(item: ActiveRun, action: string) {
    const associated = sessions.filter((session) => session.runs.includes(item.runId));
    if (associated.length === 0) return true;
    return window.confirm(
      action +
        " " +
        item.projectName +
        t("affectedSessions") +
        "\n" +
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
      title: t("remove") + " " + name + "?",
      danger: true,
      accept: t("deletePermanently"),
      alternate: profile ? undefined : t("archiveInstead"),
      lines: [
        targets.length +
          " " +
          t("profiles") +
          " · " +
          credentials +
          " " +
          t("credentialSets") +
          " " +
          links.length +
          " " +
          t("dependencies"),
        linked.length ? t("sessionsToRepair") + " " + linked.map((s) => s.name).join(", ") : t("noLinkedSessions"),
        t("permanentDeletionRemovesConfigurationAndCredentialsFiles"),
        ...(!profile ? [t("archiveKeepsSettingsAndLinksForLater")] : []),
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
            {t("benchport")}
          </div>
          <button className="quick" onClick={() => setPalette("all")}>
            {t("quickSwitch") + " "}
            <kbd>{t("ctrlK")}</kbd>
          </button>
          <nav ref={navigation} aria-label={t("benchport")} className="nav">
            {routes.map((route) => (
              <button
                key={route}
                aria-current={page === route ? "page" : undefined}
                onClick={() => {
                  setMenu(false);
                  if (page === "sessions" && route === "sessions") select(undefined);
                  setPage(route);
                }}
              >
                <Icon page={route} />
                {pageLabels()[route][0]}
                {page === route && <span className="route-marker" aria-hidden="true" />}
              </button>
            ))}
          </nav>
          {page === "projects" && (
            <>
              <h3 className="eyebrow">{t("groups")}</h3>
              <div className="nav">
                <button
                  aria-pressed={groupFilter === null}
                  onClick={() => {
                    setGroupFilter(null);
                    setPage("projects");
                  }}
                >
                  {t("allProjects")}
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
                      aria-label={t("deleteGroup") + " " + group.name}
                      onClick={() => perform(() => dropGroup(group))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
                <button onClick={() => perform(newGroup)}>{t("newGroup")}</button>
              </div>
            </>
          )}
          <div className="nav quit">
            <button onClick={() => perform(quitBenchport)}>{t("quitBenchport")}</button>
          </div>
          <div className="host">
            <span aria-hidden="true">▪</span>
            {" " + t("myWorkstation")}
          </div>
        </aside>

        <main className="main">
          <div className="window-path eyebrow">
            <button className="menu-toggle" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              {menu ? t("closeLabel") : t("menu")}
            </button>
            <span className="route-label" key={page}>
              {t("benchportLabel") + "  "}
              {pageLabels()[page][0]}
            </span>
            <span className="host-label">
              {privateMode ? t("outputOff") : presentation ? t("presenting") : t("local")}
            </span>
            <button className="quick-mini" onClick={() => setPalette("all")}>
              {t("ctrlK")}
            </button>
          </div>
          {starting && (
            <div className="notice" role="status" data-working>
              {preparingName || t("opening")}…
              <button
                onClick={() => {
                  launch.current?.abort();
                  setPreparingName(t("cancellingLaunch"));
                  if (preparingProfile.current)
                    void cancelPreparation(preparingProfile.current).catch((cause) => setError(diagnostic(cause)));
                }}
              >
                {t("cancelLaunch")}
              </button>
            </div>
          )}
          {error && (
            <div className="notice" role="alert">
              {diagnostic(error)} <button onClick={() => setError("")}>{t("dismiss")}</button>
            </div>
          )}
          <section className="page library" hidden={page !== "projects"}>
            <header className="page-head">
              <h1>{t("library")}</h1>
              <details className="add-menu">
                <summary>
                  {t("addResource")}
                  {suggestions > 0 && (
                    <span>
                      {" "}
                      · {suggestions}
                      {" " + t("suggested")}
                    </span>
                  )}
                </summary>
                <div className="row wrap">
                  <button className="primary" onClick={() => perform(() => addOrigin("folder"))}>
                    <FolderPlus size={16} />
                    {" " + t("addFolder")}
                  </button>
                  <button onClick={() => perform(() => addOrigin("installed_app"))}>{t("addInstalledApp")}</button>
                  <button onClick={() => perform(() => addOrigin("portable"))}>{t("addExecutable")}</button>
                  <button onClick={() => perform(addApplications)}>{t("addMultipleApps")}</button>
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
            {batch && (
              <div className="notice" role="status">
                <span>
                  {t("added") + " "}
                  {batch.added}
                  {" " + t("skipped") + " "}
                  {batch.skipped}
                  {" " + t("errors") + " "}
                  {batch.failed}
                </span>
                <button onClick={() => setBatch(undefined)}>{t("dismiss")}</button>
              </div>
            )}
            {pendingCleanup > 0 && (
              <div role="alert" className="notice">
                {pendingCleanup}
                {" " + t("credentialSetsCouldNotBeRemovedUnlock")}
                <button onClick={() => perform(retryCleanup)}>{t("retryCleanup")}</button>
              </div>
            )}
            {archived.length > 0 && (
              <details className="profile-editor">
                <summary>
                  {t("archived") + " "}
                  {archived.length}
                </summary>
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
                      {t("restore")}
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
                    if (!session) throw new Error(t("thisGroupHasNoAvailableFavoriteSession"));
                    await openWorkSession(session);
                  })
                }
              />
            )}

            {visibleProjects.length === 0 && (
              <p className="muted">
                {projects.length ? t("noProjectsMatchTheCurrentSearchOr") : t("addAProjectFolderToStartA")}
              </p>
            )}
            {projects.length > 0 && (
              <div className="row wrap library-controls">
                <input
                  className="project-search"
                  type="search"
                  aria-label={t("searchProjects")}
                  placeholder={t("searchProjectsLabel")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <label>
                  {t("show")}{" "}
                  <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                    <option value="all">{t("allResources")}</option>
                    <option value="folder">{t("projects")}</option>
                    <option value="installed_app">{t("apps")}</option>
                    <option value="portable">{t("executables")}</option>
                  </select>
                </label>
                <button
                  aria-pressed={layout === "list"}
                  onClick={() => {
                    if (layout !== "list") libraryMotion.measure();
                    setLayout("list");
                  }}
                >
                  {t("list")}
                </button>
                <button
                  aria-pressed={layout === "grid"}
                  onClick={() => {
                    if (layout !== "grid") libraryMotion.measure();
                    setLayout("grid");
                  }}
                >
                  {t("grid")}
                </button>
                <details>
                  <summary>{t("savedViews")}</summary>
                  <div className="row wrap">
                    <input
                      aria-label={t("viewName")}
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
                      {t("saveView")}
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
                        aria-label={t("removeView") + " " + view.name}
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
                              ? t("projectFolder")
                              : project.origin_kind === "portable"
                                ? t("executable")
                                : t("installedApp")}
                          </small>
                        </span>
                      </button>
                      <button
                        className="icon-only"
                        aria-label={t("remove") + " " + project.name + " " + t("fromCatalog")}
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
                      {selected.origin_kind === "folder" ? t("locateFolder") : t("locateAppFile")}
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
                        {t("openInstalledApp")}
                      </button>
                      {launchRequested === selected.id && (
                        <span role="status">{t("launchRequestedOnThisWorkstation")}</span>
                      )}
                    </div>
                  ) : (
                    <div className="row wrap">
                      <select
                        aria-label={t("discoveredCommand")}
                        value={chosen}
                        onChange={(event) => setChosen(event.target.value)}
                      >
                        {!commands.length && <option value="">{t("noCommandSelected")}</option>}
                        {commands.map((command) => (
                          <option key={command.label} value={command.label}>
                            {diagnostic(command.label)}
                          </option>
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
                        <Play size={15} />
                        {" " + t("start")}
                      </button>
                      <button disabled={!chosenCommand} onClick={() => perform(saveCurrentAsProfile)}>
                        {t("saveAsProfile")}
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
                  {profiles.length > 0 && <h3>{t("savedProfiles")}</h3>}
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
                          {t("skipOptionalStepsOnce")}
                        </label>
                      )}
                      {profile.steps.length > 0 && (
                        <details>
                          <summary>{t("preparationPlan")}</summary>
                          <ol>
                            {profile.steps.map((step) => (
                              <li key={step.id}>
                                <code>
                                  {step.command} {step.args.join(" ")}
                                </code>
                                {" · " +
                                  {
                                    always: t("always"),
                                    first_run: t("firstSuccessfulRun"),
                                    file_changed: t("anInputFileChanges"),
                                    previous_succeeded: t("previousStepSucceeded"),
                                  }[step.condition] +
                                  (step.required ? " " + t("required") : " " + t("optional"))}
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
                          {t("runtimeRequirements")}
                        </button>
                      )}
                      <button
                        onClick={() =>
                          perform(async () => {
                            const path = await save({
                              title: t("exportPortableRecipe"),
                              defaultPath: "benchport-recipe.json",
                              filters: [{ name: t("recipeJson"), extensions: ["json"] }],
                            });
                            if (path) await exportRecipe(selected.id, profile.id, path);
                          })
                        }
                      >
                        {t("exportRecipe")}
                      </button>
                      <button
                        className="icon-only"
                        aria-label={t("deleteProfile") + " " + profile.name}
                        onClick={() => perform(() => remove(selected, profile))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                  {groups.length > 0 && (
                    <fieldset className="memberships">
                      <legend>{t("groups")}</legend>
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
                <h1>{t("workspace")}</h1>
                {returnSession && sessions.some((s) => s.id === returnSession) && (
                  <button onClick={() => showSession(returnSession)}>
                    <span aria-hidden="true">← </span>
                    {t("backToSession")}
                  </button>
                )}
                <p className="muted">
                  {focusedSession
                    ? focusedSession.name + " · " + focusedSession.runs.length + " " + t("managed")
                    : t("localExecutions")}
                </p>
              </div>
              {hasSessionOutput && (
                <div className="row wrap" aria-label={t("workspaceLayout")}>
                  <button
                    aria-pressed={!combined && !showSplit}
                    onClick={() => {
                      setCombined(false);
                      setSplit(false);
                    }}
                  >
                    {t("tabs")}
                  </button>
                  {!!companion && wide && (
                    <button
                      aria-pressed={!combined && showSplit}
                      onClick={() => {
                        setCombined(false);
                        setSplit(true);
                      }}
                    >
                      {t("split")}
                    </button>
                  )}
                  {runs.some((run) => run.port) && (
                    <button onClick={() => setPage("network")}>{t("sharePreview")}</button>
                  )}
                  <button aria-pressed={combined} onClick={() => setCombined(true)}>
                    {t("sessionOutput")}
                  </button>
                </div>
              )}
            </header>
            {runs.length === 0 ? (
              <div className="empty" hidden={combined}>
                <div>
                  <TerminalIcon size={28} />
                  <p>{t("startAProjectToOpenItsTerminal")}</p>
                  <button onClick={() => setPage("projects")}>{t("browseProjects")}</button>
                </div>
              </div>
            ) : (
              <>
                <div className="run-tabs" hidden={combined} aria-label={t("executionPanels")}>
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
                    {t("compareWith")}{" "}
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
                          if (confirmRunImpact(item, t("stop"))) await stopRun(item.runId);
                        }}
                        onRestart={async () => {
                          if (!confirmRunImpact(item, t("restart"))) return;
                          await restartActive(item);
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
            onAddFolder={() => addOrigin("folder", false)}
            onProfileCreated={({ profile }) => {
              if (profile.project_id === selected?.id)
                setProfiles((items) => [...items.filter((item) => item.id !== profile.id), profile]);
            }}
            sessions={sessions}
            live={{
              frame,
              selectedId,
              select: showSession,
              runStates,
              runs,
              report: sessionReport,
              recentActivity,
              onItem: (session, action, id) => perform(() => actOnItem(session, action, id)),
            }}
            results={lastResults}
            clearResults={(id) => setLastResults((prev) => ({ ...prev, [id]: {} }))}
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
          {page === "monitor" && !intro && (
            <Monitor
              frame={frame}
              paused={monitorPaused}
              setPaused={setMonitorPaused}
              projects={projects}
              sessions={sessions}
              groups={groups}
              membership={membership}
              runs={runs}
            />
          )}
          <RunHistory visible={page === "runs" && !intro} />

          <section className="page" hidden={page !== "appearance"}>
            <header className="page-head">
              <h1>{t("preferences")}</h1>
            </header>
            <Appearance settings={settings} home={home} setHome={setHome} />
            <fieldset className="appearance-options privacy">
              <legend>{t("privacyOnThisLaunch")}</legend>
              <label className="row">
                <input type="checkbox" checked={presentation} onChange={(e) => setPresentation(e.target.checked)} />{" "}
                {t("maskPathFieldsAndPrivatePreviews")}
              </label>
              <p className="muted">{t("terminalOutputLogsErrorsAndSystemDialogs")}</p>
              <label className="row">
                <input
                  type="checkbox"
                  checked={privateMode}
                  onChange={(e) => perform(() => historySettings(e.target.checked, retain, capture))}
                />{" "}
                {t("doNotSaveOutputForNewRuns")}
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={capture}
                  onChange={(e) => perform(() => historySettings(privateMode, retain, e.target.checked))}
                />{" "}
                {t("captureGitAndSupportedToolVersionsOn")}
              </label>
              <label>
                {t("keepCompletedRuns")}{" "}
                <select
                  value={retain}
                  onChange={(e) => perform(() => historySettings(privateMode, Number(e.target.value), capture))}
                >
                  {[10, 50, 100, 250, 500].map((count) => (
                    <option key={count}>{count}</option>
                  ))}
                </select>
              </label>
              <p className="muted">{t("retentionIsAppliedWhenARunFinishes")}</p>
            </fieldset>

            <p>
              <button ref={replayButton} onClick={() => setIntro(true)}>
                {t("replayWelcomeTour")}
              </button>
            </p>
            <p className="mono muted">{version}</p>
          </section>
        </main>
      </div>
      {intro && (
        <Opening
          reduceMotion={motionDisabled}
          onClose={dismissIntro}
          onVisit={(p) => {
            setPage(p);
            dismissIntro();
          }}
        />
      )}
    </>
  );
}
