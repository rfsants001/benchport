import { useEffect, useState } from "react";
import {
  getRunState,
  monitorSnapshot,
  sessionResources,
  stopRun,
  type ResourceTree,
  type SavedSession,
  type Sample,
  type SessionResource,
} from "./api";
import type { ItemResult } from "./components/WorkSessionEditor";
import { resourceKeys, summarize } from "./telemetry";
import { t } from "./i18n";

export type Frame = { at: number; rows: ResourceTree[]; error: boolean };
export type SessionAction = "stop" | "restart" | "terminal" | "close" | "focus" | "detach" | "open";
type Reading = { at: number; value: Sample | null };
export interface LiveSession {
  id: string;
  name: string;
  original?: SavedSession;
  startedAt: number;
  runs: string[];
  needs: Record<string, string[]>;
  results: Record<string, ItemResult>;
  activity: { at: number; label: string; message: string }[];
  samples: Reading[];
  guestSamples: Reading[];
}
export function createLaunch(id: string, name: string, original?: SavedSession): LiveSession {
  return {
    id,
    name,
    original,
    startedAt: Date.now(),
    runs: [],
    needs: {},
    results: {},
    activity: [],
    samples: [],
    guestSamples: [],
  };
}

export function logActivity(session: LiveSession, label: string, message: string): LiveSession {
  return { ...session, activity: [{ label, message, at: Date.now() }, ...session.activity.slice(0, 99)] };
}

export function itemState(result?: ItemResult) {
  if (!result) return t("notLaunched");
  if (result.detached) return t("detachedItem");
  if (result.resource) {
    const labels = {
      link: t("managedLink"),
      window: t("ownedWindow"),
      pending: t("waitingWindow"),
      ambiguous: t("unknownWindow"),
      external: t("externalItem"),
      closed: t("closedItem"),
    };
    return labels[result.resource.kind];
  }
  return {
    running: t("badge_running"),
    opening: t("openingLabel"),
    stopped: t("badge_stopped"),
    completed: t("badge_completed"),
    failed: t("badge_failed"),
    blocked: t("blocked"),
    dispatched: t("requestSent"),
  }[result.status];
}

export function recordItem(s: LiveSession, id: string, result: ItemResult) {
  const item = s.original?.items.find((i) => i.id === id);
  const updated = { ...s, results: { ...s.results, [id]: result } };
  if (itemState(s.results[id]) === itemState(result) && s.results[id]?.detail === result.detail) return updated;
  return logActivity(updated, item?.label ?? s.name, itemState(result));
}

export function resourceResult(resource: SessionResource): ItemResult {
  return {
    resource,
    openedAt: Date.now(),
    status: resource.kind === "closed" ? "stopped" : resource.kind === "external" ? "dispatched" : "running",
  };
}
export const canClose = (r?: ItemResult) => r?.resource?.kind === "window" || r?.resource?.kind === "link";
export function sessionRows(session: LiveSession, frame: Frame) {
  const keys = new Set(resourceKeys(session));
  return frame.rows.filter((row) => keys.has(row.source));
}

function tickSession(session: LiveSession, frame: Frame, status: SessionResource[]) {
  let next = session;
  for (const resource of status) {
    if (resource.launchId !== session.id) continue;
    const previous = session.results[resource.itemId];
    if (
      !previous?.resource ||
      (previous.openedAt ?? 0) > frame.at ||
      previous.detached ||
      previous.resource.kind === "closed" ||
      previous.resource.kind === resource.kind
    )
      continue;
    next = recordItem(next, resource.itemId, resourceResult(resource));
  }
  const rows = sessionRows(next, frame);
  const append = (points: Reading[], guest: boolean) => [
    ...points.slice(-35),
    { at: frame.at, value: summarize(rows.filter((r) => !!r.guest === guest)) },
  ];
  return { ...next, samples: append(next.samples, false), guestSamples: append(next.guestSamples, true) };
}

export function useLiveSessions(monitor: boolean, paused: boolean) {
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [frame, setFrame] = useState<Frame>({ at: 0, rows: [], error: false });
  const [selectedId, select] = useState<string>();
  const hasSessions = !!sessions.length;
  const enabled = monitor ? !paused : hasSessions;
  const track = sessions.some((s) =>
    Object.values(s.results).some((r) => r.resource && r.resource.kind !== "closed" && r.resource.kind !== "external"),
  );
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function sample() {
      const at = Date.now();
      const [snap, resources] = await Promise.allSettled([
        monitorSnapshot(),
        track ? sessionResources() : Promise.resolve([]),
      ]);
      if (!active) return;
      const next = {
        at,
        rows: snap.status === "fulfilled" ? snap.value : [],
        error: snap.status === "rejected" || resources.status === "rejected",
      };
      setFrame(next);
      if (hasSessions)
        setSessions((list) =>
          list.map((session) => tickSession(session, next, resources.status === "fulfilled" ? resources.value : [])),
        );
      timer = setTimeout(sample, Math.max(500, (document.hidden ? 10000 : 2000) - (Date.now() - at)));
    }
    void sample();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [enabled, hasSessions, track]);
  function change(id: string, update: (s: LiveSession) => LiveSession) {
    setSessions((list) => list.map((session) => (session.id === id ? update(session) : session)));
  }
  return { sessions, setSessions, frame, selectedId, select, change };
}

export function sharedRuns(session: LiveSession, all: LiveSession[]) {
  return new Set(all.filter((s) => s.id !== session.id).flatMap((s) => s.runs));
}

// Topologically sort by the actual run IDs from launch time. Profile links can change later.
export function shutdownOrder(session: LiveSession) {
  const order: string[] = [];
  const visited = new Set<string>();
  function visit(id: string) {
    if (visited.has(id)) return;
    visited.add(id);
    for (const parent of session.needs[id] ?? []) visit(parent);
    if (session.runs.includes(id)) order.push(id);
  }
  session.runs.forEach(visit);
  return order.reverse();
}
export const activeRun = (state?: string) => !state || state === "starting" || state === "running";

export async function stopConfirmed(id: string) {
  const initial = await getRunState(id);
  if (initial && activeRun(initial.state)) await stopRun(id);
  for (let i = 0; i < 24; i++) {
    const current = await getRunState(id);
    if (!current || !activeRun(current.state)) return current?.state ?? "stopped";
    await new Promise((resolve) => setTimeout(resolve, 125));
  }
  throw Error(t("stillRunning"));
}
