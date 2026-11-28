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
export function addProject(path: string, name: string): Promise<Project> {
  return invoke("add_project", { path, name });
}

/** Remove a project from the catalog (its files are untouched). */
export function removeProject(id: string): Promise<void> {
  return invoke("remove_project", { id });
}

/** Repair a moved folder, preserving identity. */
export function locateProject(id: string, newRef: string): Promise<void> {
  return invoke("locate_project", { id, newRef });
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
  steps: unknown[];
}

/** List a project's saved run profiles. */
export function listProfiles(projectId: string): Promise<RunProfile[]> {
  return invoke("list_profiles", { projectId });
}

/** Save a named run profile for a project. */
export function saveProfile(args: {
  projectId: string;
  name: string;
  dir: string;
  command: string;
  args: string[];
}): Promise<RunProfile> {
  return invoke("save_profile", {
    projectId: args.projectId,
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
}

export function listGroups(): Promise<Group[]> {
  return invoke("list_groups");
}

export function createGroup(name: string, color: string | null): Promise<Group> {
  return invoke("create_group", { name, color });
}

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
}): Promise<string> {
  return invoke("start_run", { ...args, env: null });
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
