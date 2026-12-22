import type { ResourceTree, Sample, Group, SavedSession, Project } from "./api";

import type { LiveSession } from "./live";
export function resourceKeys(session: LiveSession) {
  return [
    ...session.runs.map((id) => "run:" + id),
    ...Object.values(session.results).flatMap((result) =>
      result.resource?.source && result.resource.kind !== "closed" ? [result.resource.source] : [],
    ),
  ];
}

type Source = { projectId: string; profileId?: string; runId: string };
export function groupIds(groups: Group[], id: string | null) {
  const ids = new Set(id === null ? [] : [id]);
  for (let n = -1; n !== ids.size; ) {
    n = ids.size;
    for (const child of groups) if (child.parent && ids.has(child.parent)) ids.add(child.id);
  }
  return ids;
}

export function scopes(
  projects: Project[],
  groups: Group[],
  membership: Record<string, string[]>,
  saved: SavedSession[],
  live: LiveSession[],
  runs: Source[],
) {
  const projectKeys = (id: string) => [
    "app:" + id,
    ...runs.filter((r) => r.projectId === id).map((r) => "run:" + r.runId),
  ];
  const options = [
    ...groups.map((g) => {
      const ids = groupIds(groups, g.id);
      return {
        id: "group:" + g.id,
        label: g.name,
        keys: projects.filter((p) => membership[p.id]?.some((x) => ids.has(x))).flatMap((p) => projectKeys(p.id)),
      };
    }),
    ...live.map((session) => ({
      id: "session:" + session.id,
      label: session.name + " · " + new Date(session.startedAt).toLocaleTimeString(),
      keys: resourceKeys(session),
    })),
    ...saved
      .filter((s) => !live.some((x) => x.original?.id === s.id))
      .map((s) => {
        const profiles = new Set([
          ...s.profiles,
          ...s.items.filter((i) => i.kind === "run_profile").map((i) => i.value),
        ]);
        return {
          id: "session:" + s.id,
          label: s.name,
          keys: [
            ...s.items.flatMap((i) =>
              i.kind === "installed_app" ? ["app:" + i.value] : i.kind === "file" && i.app ? ["app:" + i.app] : [],
            ),
            ...runs.filter((r) => r.profileId && profiles.has(r.profileId)).map((r) => "run:" + r.runId),
          ],
        };
      }),
    ...projects.map((p) => ({ id: "resource:" + p.id, label: p.name, keys: projectKeys(p.id) })),
  ];
  return options;
}

// A PID may occur below two matched executables, or below both a run and an
// installed application. Windows and each WSL distribution have separate PIDs.
export function summarize(trees: ResourceTree[]): Sample | null {
  const seen = new Set<string>();
  let cpu = 0,
    bytes = 0;
  for (const tree of trees)
    for (const process of tree.readings) {
      const key = (tree.guest ?? "") + ":" + process.pid;
      if (seen.has(key)) continue;
      seen.add(key);
      cpu += process.cpu;
      bytes += process.bytes;
    }
  return seen.size ? { pid: null, cpu_percent: cpu, mem_bytes: bytes, available: true } : null;
}
