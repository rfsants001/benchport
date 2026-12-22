import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface CommandOption {
  label: string;
  command: string;
  args: string[];
}

export interface Project {
  id: string;
  origin_kind: "folder" | "installed_app" | "portable";
  local_ref: string;
  name: string;
  icon: string | null;
}

/** Load the persisted catalog (survives restarts). */
export function listProjects(): Promise<Project[]> {
  return invoke("list_projects");
}

/** Register and persist a project folder. */
export function addProject(
  path: string,
  name: string,
  originKind: Project["origin_kind"] = "folder",
): Promise<Project> {
  return invoke("add_project", { path, name, originKind });
}

export function openInstalledApp(id: string): Promise<void> {
  return invoke("open_installed_app", { id });
}

/** Remove a project from the catalog (its files are untouched). */
export function removeProject(id: string): Promise<void> {
  return invoke("remove_project", { id });
}

/** Repair a moved folder, preserving identity. */
export function locateProject(id: string, newRef: string): Promise<void> {
  return invoke("locate_project", { id, newRef });
}

export interface Readiness {
  port: number;
  marker: string;
  http_path: string | null;
  port_variable: string | null;
}

export interface ReadinessStatus {
  port: number;
  ready: boolean;
  method: string;
}

export function runReadiness(runId: string): Promise<ReadinessStatus | null> {
  return invoke("run_readiness", { runId });
}

export interface Step {
  id: string;
  position: number;
  command: string;
  args: string[];
  files: string[];
  condition: "always" | "first_run" | "file_changed" | "previous_succeeded";
  required: boolean;
}

export function prepareProfile(projectId: string, profileId: string, skipOptional: boolean): Promise<void> {
  return invoke("prepare_profile", { projectId, profileId, skipOptional });
}

export interface RunProfile {
  id: string;
  project_id: string;
  name: string;
  revision: number;
  dir: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  steps: Step[];
  readiness: Readiness | null;
}

/** List a project's saved run profiles. */
export function listProfiles(projectId: string): Promise<RunProfile[]> {
  return invoke("list_profiles", { projectId });
}

/** Save a named run profile for a project. */
export function saveProfile(args: {
  projectId: string;
  readiness?: Readiness;
  steps?: Step[];
  env?: Record<string, string>;
  secretEnv?: Record<string, string>;
  name: string;
  dir: string;
  command: string;
  args: string[];
}): Promise<RunProfile> {
  return invoke("save_profile", {
    projectId: args.projectId,
    readiness: args.readiness ?? null,
    steps: args.steps ?? null,
    env: args.env ?? null,
    secretEnv: args.secretEnv ?? null,
    name: args.name,
    dir: args.dir,
    command: args.command,
    args: args.args,
  });
}

/** Delete a saved run profile. */
export function deleteProfile(id: string): Promise<void> {
  return invoke("delete_profile", { id });
}

export interface Group {
  id: string;
  name: string;
  color: string | null;
  description: string;
  icon: string;
  parent: string | null;
  pinned: boolean;
  position: number;
  favorite_session: string | null;
}

export function listGroups(): Promise<Group[]> {
  return invoke("list_groups");
}

export function createGroup(name: string, color: string | null): Promise<Group> {
  return invoke("create_group", { name, color });
}

export const updateGroup = (group: Group) => invoke<void>("update_group", { group });

export function deleteGroup(id: string): Promise<void> {
  return invoke("delete_group", { id });
}

export function assignProjectToGroup(projectId: string, groupId: string): Promise<void> {
  return invoke("assign_project_to_group", { projectId, groupId });
}

export function removeProjectFromGroup(projectId: string, groupId: string): Promise<void> {
  return invoke("remove_project_from_group", { projectId, groupId });
}

/** The group ids a project belongs to. */
export function projectGroups(projectId: string): Promise<string[]> {
  return invoke("project_groups", { projectId });
}

export interface OutputEvent {
  seq: number;
  timestamp_ms: number;
  combined: boolean;
  text: string;
}

export interface OutputPayload {
  run_id: string;
  event: OutputEvent;
}

/** Discover runnable commands for a folder (no scripts are executed). */
export function detectCommands(path: string): Promise<CommandOption[]> {
  return invoke("detect_commands", { path });
}

export function startRun(args: {
  command: string;
  args: string[];
  cwd: string;
  rows: number;
  cols: number;
  env?: Record<string, string>;
  readiness?: Readiness;
  context?: { session_name?: string; project_id: string; project: string; profile: string; profile_id?: string };
}): Promise<string> {
  return invoke("start_run", { ...args, env: args.env ?? null, readiness: args.readiness ?? null });
}

export function stopRun(runId: string): Promise<void> {
  return invoke("stop_run", { runId });
}

export function restartRun(runId: string): Promise<void> {
  return invoke("restart_run", { runId });
}

export function sendInput(runId: string, data: string): Promise<void> {
  return invoke("send_input", { runId, data });
}

export function resizeRun(runId: string, rows: number, cols: number): Promise<void> {
  return invoke("resize_run", { runId, rows, cols });
}

export interface Sample {
  pid: number | null;
  cpu_percent: number;
  mem_bytes: number;
  available: boolean;
}

/** Sample CPU/memory for a run's process tree. */
export function sampleRun(runId: string): Promise<Sample | null> {
  return invoke("sample_run", { runId });
}

/** Subscribe to tagged process output. Returns an unlisten handle. */
export function onOutput(cb: (payload: OutputPayload) => void): Promise<UnlistenFn> {
  return listen<OutputPayload>("benchport://output", (e) => cb(e.payload));
}

export type RunState =
  | { state: "starting" | "running" | "stopped" }
  | { state: "completed" | "failed"; detail: { code: number | null } };

export function getRunState(runId: string): Promise<RunState | null> {
  return invoke("run_state", { runId });
}

export function replayOutput(runId: string): Promise<[OutputEvent[], boolean] | null> {
  return invoke("replay_output", { runId });
}

export interface Attempt {
  session_name: string | null;
  private: boolean;
  duration_ms: number | null;
  source: string | null;
  id: string;
  project_id: string;
  project: string;
  profile: string;
  command: string;
  directory: string;
  started_ms: number;
  status: string;
  exit_code: number | null;
  truncated: boolean;
}

export function listAttempts(): Promise<Attempt[]> {
  return invoke("list_attempts");
}

export function attemptOutput(id: string): Promise<string | null> {
  return invoke("attempt_output", { id });
}

export function quitBenchport(): Promise<void> {
  return invoke("quit_benchport");
}

export interface Candidate {
  path: string;
  name: string;
  root: boolean;
  manifests: string[];
}

export function scanProjectRoot(path: string): Promise<Candidate[]> {
  return invoke("scan_project_root", { path });
}

export type Provider = "netbird" | "zerotier" | "headscale";

export interface VpnStatus {
  availability: string;
  host_status: string | null;
  networks: { id: string; name: string; status: string; addresses: string[] }[];
  peers: { id: string; name: string; online: boolean | null; addresses: string[]; last_seen: string | null }[];
}

export function vpnStatus(provider: Provider): Promise<VpnStatus> {
  return invoke("vpn_status", { provider });
}

export function changeVpn(provider: Provider, connect: boolean, target: string): Promise<void> {
  return invoke("change_vpn", { provider, connect, target });
}

export interface RuntimeRequirement {
  id: string;
  version: string;
  install?: string | null;
}
export interface RecipeRuntimePlan {
  host: string;
  actions: {
    id: string;
    requirement: string;
    available: string | null;
    reuse: boolean;
    managers: string[];
    install: string | null;
  }[];
}
export const planRecipeRuntime = (dir: string, profileId: string, requirements: RuntimeRequirement[]) =>
  invoke<RecipeRuntimePlan>("plan_recipe_runtime", { dir, profileId, requirements });
export const applyRecipeRuntime = (
  dir: string,
  profileId: string,
  requirements: RuntimeRequirement[],
  choices: Record<string, string>,
) => invoke<RecipeRuntimePlan>("apply_recipe_runtime", { dir, profileId, requirements, choices });
export interface Recipe {
  runtimes?: RuntimeRequirement[];
  version: number;
  name: string;
  stack: string;
  source: string;
  command: string;
  args: string[];
  steps: Omit<Step, "id" | "position">[];
  readiness: Readiness | null;
}

export function inspectRecipe(path: string): Promise<Recipe> {
  return invoke("inspect_recipe", { path });
}
export const catalogSnapshot = () => invoke<RunProfile[]>("catalog_profiles");
export const allMemberships = () => invoke<Record<string, string[]>>("all_memberships");
export const recipeProject = (folder: string) => invoke<Project | null>("recipe_project", { folder });
export const requirementsFor = (profileId: string) =>
  invoke<RuntimeRequirement[]>("recipe_requirements", { profileId });
export const saveRequirements = (profileId: string, requirements: RuntimeRequirement[]) =>
  invoke<void>("save_requirements", { profileId, requirements });
export function exportRecipe(projectId: string, profileId: string, path: string): Promise<void> {
  return invoke("export_recipe", { projectId, profileId, path });
}

export type SessionKind = "installed_app" | "file" | "folder" | "url" | "run_profile";
export interface SessionItem {
  id: string;
  kind: SessionKind;
  value: string;
  label: string;
  app?: string | null;
  waits_for?: string | null;
  managed?: boolean;
}
export interface SavedSession {
  category: string;
  items: SessionItem[];
  id: string;
  name: string;
  profiles: string[];
}
export interface Dependency {
  consumer_profile: string;
  provider_profile: string;
}
export interface OrderedProfile {
  profile: string;
  waits_on: string[];
}
export const listDependencies = () => invoke<Dependency[]>("dependencies");
export const setDependencies = (consumer: string, providers: string[]) =>
  invoke<void>("set_dependencies", { consumer, providers });
export const launchOrder = (profiles: string[]) => invoke<OrderedProfile[]>("launch_order", { profiles });
export const listSessions = () => invoke<SavedSession[]>("list_sessions");
export const saveWorkSession = (draft: Pick<SavedSession, "name" | "category" | "items"> & { id?: string }) =>
  invoke<SavedSession>("save_work_session", {
    id: draft.id ?? null,
    name: draft.name,
    category: draft.category,
    items: draft.items,
  });
export interface SessionResource {
  launchId: string;
  itemId: string;
  kind: "external" | "link" | "window" | "closed" | "pending" | "ambiguous";
  source: string | null;
}
export const beginSession = (sessionId: string) => invoke<string>("begin_session", { sessionId });
export const endSession = (launchId: string) => invoke<void>("end_session", { launchId });
export const openSessionItem = (launchId: string, itemId: string) =>
  invoke<SessionResource>("open_session_item", { launchId, itemId });
export const sessionResources = () => invoke<SessionResource[]>("session_resources");
export const controlSessionItem = (launchId: string, itemId: string, action: "focus" | "detach" | "close") =>
  invoke<void>("control_session_item", { launchId, itemId, action });
export const inspectSessionFile = (path: string) =>
  invoke<
    Pick<SavedSession, "name" | "category" | "items"> & {
      hints?: Record<string, { relative?: string; app?: string; profile?: string }>;
    }
  >("inspect_session_file", { path });
export const exportWorkSession = (id: string, path: string, includeLinks: boolean, root?: string) =>
  invoke<void>("export_work_session", { id, path, includeLinks, root: root ?? null });
export const resolveRoot = (root: string, paths: Record<string, string>) =>
  invoke<Record<string, string>>("resolve_session_root", { root, paths });
export const checkSession = (id: string) => invoke<Record<string, string>>("session_checks", { id });
export const deleteSession = (id: string) => invoke<void>("delete_session", { id });

export interface RuntimeReport {
  project: { version: string; source: string } | null;
  tools: {
    name: string;
    key: string;
    executable: string | null;
    version: string | null;
    required: string | null;
    status: string;
    setup_version: string | null;
  }[];
  technologies: {
    name: string;
    required: string;
    installed: string | null;
    locked: string | null;
    needs_install: boolean;
  }[];
  setup_available: boolean;
  locked_npm: boolean;
}

export const inspectRuntime = (dir: string, env?: Record<string, string>, profileId?: string) =>
  invoke<RuntimeReport>("inspect_runtime", { dir, env: env ?? null, profileId: profileId ?? null });

export interface PreviewGrant {
  id: string;
  url: string;
  qr_svg: string;
  peer: string;
  expires_ms: number;
  front_run_id: string;
  api_run_id: string | null;
}

export const listPreviews = () => invoke<PreviewGrant[]>("list_previews");
export const revokePreview = (id: string) => invoke<void>("revoke_preview", { id });
export const grantPreview = (options: {
  provider: Provider;
  network_id: string;
  host: string;
  peer: string;
  front_run_id: string;
  api_run_id: string | null;
  minutes: number;
}) => invoke<PreviewGrant>("grant_preview", { options });

export const importRecipeFromFolder = (recipe: Recipe, folder: string, updateId?: string, copy = false) =>
  invoke<{ project: Project; profile: RunProfile }>("import_recipe_from_folder", {
    recipe,
    folder,
    updateId: updateId ?? null,
    copy,
  });

export const configureRuntime = (dir: string, env?: Record<string, string>, profileId?: string) =>
  invoke<RuntimeReport>("configure_runtime", { dir, env: env ?? null, profileId: profileId ?? null });

export const installLockedPackages = (dir: string, env?: Record<string, string>, profileId?: string) =>
  invoke<RuntimeReport>("install_locked_packages", { dir, env: env ?? null, profileId: profileId ?? null });

export const listArchived = () => invoke<Project[]>("list_archived");
export const setArchived = (id: string, archived: boolean) => invoke<void>("set_archived", { id, archived });
export const previewMove = (id: string, newRef: string) => invoke<string[]>("preview_move", { id, newRef });
export const countCredentials = (profiles: string[]) => invoke<number>("count_credentials", { profiles });
export const cleanupCredentials = () => invoke<number>("cleanup_credentials");
export const cancelPreparation = (profileId: string) => invoke<void>("cancel_preparation", { profileId });

export const closeRun = (runId: string) => invoke<void>("close_run", { runId });

export const historyOptions = (privacy: boolean, retain: number, context: boolean) =>
  invoke<void>("history_options", { private: privacy, retain, context });
export const appVersion = () => invoke<string>("app_version");

export interface ResourceTree {
  source: string;
  guest: string | null;
  roots: number[];
  readings: { pid: number; cpu: number; bytes: number }[];
}
export const monitorSnapshot = () => invoke<ResourceTree[]>("monitor_snapshot");
