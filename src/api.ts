import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface CommandOption {
  label: string;
  command: string;
  args: string[];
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

/** Subscribe to tagged process output. Returns an unlisten handle. */
export function onOutput(cb: (payload: OutputPayload) => void): Promise<UnlistenFn> {
  return listen<OutputPayload>("benchport://output", (e) => cb(e.payload));
}
