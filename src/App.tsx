import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Play, Square, RotateCw, FolderPlus, Terminal as TerminalIcon, Trash2 } from "lucide-react";
import {
  addProject,
  assignProjectToGroup,
  createGroup,
  deleteGroup,
  deleteProfile,
  detectCommands,
  listGroups,
  listProfiles,
  listProjects,
  projectGroups,
  removeProject,
  removeProjectFromGroup,
  restartRun,
  sampleRun,
  saveProfile,
  startRun,
  stopRun,
  type CommandOption,
  type Group,
  type Project,
  type RunProfile,
  type Sample,
} from "./api";
import { TerminalView } from "./components/TerminalView";

interface ActiveRun {
  runId: string;
  label: string;
  projectName: string;
  state: "running" | "stopped";
}

type Theme = "paper" | "carbon";

export function App() {
  const [theme, setTheme] = useState<Theme>("carbon");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState<Project | null>(null);
  const [commands, setCommands] = useState<CommandOption[]>([]);
  const [chosen, setChosen] = useState<string>("");
  const [profiles, setProfiles] = useState<RunProfile[]>([]);
  const [run, setRun] = useState<ActiveRun | null>(null);
  const [sample, setSample] = useState<Sample | null>(null);
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [membership, setMembership] = useState<Record<string, string[]>>({});

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  // Poll per-process metrics while a run is active (~1s, P06/P12).
  useEffect(() => {
    if (!run || run.state !== "running") {
      setSample(null);
      return;
    }
    let alive = true;
    const tick = () => {
      sampleRun(run.runId)
        .then((s) => {
          if (alive) setSample(s);
        })
        .catch(() => {});
    };
    tick();
    const h = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(h);
    };
  }, [run]);

  // Load the persisted catalog + groups on startup (P20 continuity, P03).
  useEffect(() => {
    void loadCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadCatalog() {
    const [projs, grps] = await Promise.all([listProjects(), listGroups()]);
    setProjects(projs);
    setGroups(grps);
    const entries = await Promise.all(
      projs.map(async (p) => [p.id, await projectGroups(p.id)] as const),
    );
    setMembership(Object.fromEntries(entries));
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

  async function dropGroup(group: Group, e: React.MouseEvent) {
    e.stopPropagation();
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

  const visibleProjects = projects.filter((p) => {
    const matchesQuery = p.name.toLowerCase().includes(query.toLowerCase());
    const matchesGroup = groupFilter === null || (membership[p.id]?.includes(groupFilter) ?? false);
    return matchesQuery && matchesGroup;
  });

  async function addFolder() {
    const picked = await open({ directory: true, multiple: false, title: "Add project folder" });
    if (typeof picked !== "string") return;
    if (projects.some((x) => x.local_ref === picked)) return;
    const name = picked.split(/[\\/]/).filter(Boolean).pop() || picked;
    const project = await addProject(picked, name);
    setProjects((p) => [...p, project]);
    setMembership((m) => ({ ...m, [project.id]: [] }));
    await selectProject(project);
  }

  async function selectProject(project: Project) {
    setSelected(project);
    const [cmds, profs] = await Promise.all([
      detectCommands(project.local_ref),
      listProfiles(project.id),
    ]);
    setCommands(cmds);
    setChosen(cmds[0]?.label ?? "");
    setProfiles(profs);
  }

  async function saveCurrentAsProfile() {
    if (!selected) return;
    const cmd = commands.find((c) => c.label === chosen);
    if (!cmd) return;
    const name = window.prompt("Profile name", cmd.label);
    if (!name) return;
    const profile = await saveProfile({
      projectId: selected.id,
      name,
      dir: selected.local_ref,
      command: cmd.command,
      args: cmd.args,
    });
    setProfiles((p) => [...p.filter((x) => x.id !== profile.id), profile]);
  }

  async function startProfile(profile: RunProfile) {
    const runId = await startRun({
      command: profile.command,
      args: profile.args,
      cwd: profile.dir,
      rows: 24,
      cols: 80,
    });
    setRun({
      runId,
      label: profile.name,
      projectName: selected?.name ?? profile.name,
      state: "running",
    });
  }

  async function removeProfile(profile: RunProfile, e: React.MouseEvent) {
    e.stopPropagation();
    await deleteProfile(profile.id);
    setProfiles((p) => p.filter((x) => x.id !== profile.id));
  }

  async function remove(project: Project, e: React.MouseEvent) {
    e.stopPropagation();
    await removeProject(project.id);
    setProjects((p) => p.filter((x) => x.id !== project.id));
    if (selected?.id === project.id) {
      setSelected(null);
      setCommands([]);
      setProfiles([]);
    }
  }

  async function start() {
    if (!selected) return;
    const cmd = commands.find((c) => c.label === chosen);
    if (!cmd) return;
    const runId = await startRun({
      command: cmd.command,
      args: cmd.args,
      cwd: selected.local_ref,
      rows: 24,
      cols: 80,
    });
    setRun({ runId, label: cmd.label, projectName: selected.name, state: "running" });
  }

  async function stop() {
    if (!run) return;
    await stopRun(run.runId);
    setRun({ ...run, state: "stopped" });
  }

  async function restart() {
    if (!run) return;
    await restartRun(run.runId);
    setRun({ ...run, state: "running" });
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="mark">[B]</span> Benchport
        </div>

        <button className="primary" onClick={addFolder} style={{ width: "100%", justifyContent: "center" }}>
          <FolderPlus size={16} /> Add project folder
        </button>

        <div className="row" style={{ margin: "16px 0 8px", justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Projects</h3>
          <button className="icon-only" onClick={newGroup} title="New group">
            + Group
          </button>
        </div>

        {projects.length > 0 && (
          <input
            type="search"
            placeholder="Search projects…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: "100%", marginBottom: 8 }}
            aria-label="Search projects"
          />
        )}

        {groups.length > 0 && (
          <div className="row" style={{ flexWrap: "wrap", marginBottom: 8 }}>
            <button
              className={groupFilter === null ? "primary" : "icon-only"}
              onClick={() => setGroupFilter(null)}
            >
              All
            </button>
            {groups.map((g) => (
              <button
                key={g.id}
                className={groupFilter === g.id ? "primary" : "icon-only"}
                onClick={() => setGroupFilter(g.id)}
                title={`Filter by ${g.name}`}
                style={g.color ? { borderColor: g.color } : undefined}
              >
                {g.name}
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => dropGroup(g, e)}
                  title={`Delete group ${g.name}`}
                  style={{ marginLeft: 4, opacity: 0.6 }}
                >
                  ×
                </span>
              </button>
            ))}
          </div>
        )}

        {projects.length === 0 ? (
          <p className="muted">No projects yet. Add a folder to begin.</p>
        ) : visibleProjects.length === 0 ? (
          <p className="muted">No projects match the current search or group.</p>
        ) : (
          <ul className="list">
            {visibleProjects.map((p) => (
              <li
                key={p.id}
                className={selected?.id === p.id ? "selected" : ""}
                onClick={() => selectProject(p)}
                title={p.local_ref}
              >
                <span className="row" style={{ justifyContent: "space-between" }}>
                  <span>{p.name}</span>
                  <button
                    className="icon-only"
                    onClick={(e) => remove(p, e)}
                    title={`Remove ${p.name} from the catalog`}
                    aria-label={`Remove ${p.name} from the catalog`}
                  >
                    <Trash2 size={14} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}

        {selected && groups.length > 0 && (
          <>
            <h3 style={{ margin: "16px 0 8px" }}>Groups of {selected.name}</h3>
            <ul className="list">
              {groups.map((g) => (
                <li key={g.id}>
                  <label className="row" style={{ cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={membership[selected.id]?.includes(g.id) ?? false}
                      onChange={() => toggleMembership(selected, g)}
                    />
                    {g.name}
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}

        {selected && profiles.length > 0 && (
          <>
            <h3 style={{ margin: "16px 0 8px" }}>Saved profiles</h3>
            <ul className="list">
              {profiles.map((pr) => (
                <li key={pr.id} title={`${pr.command} ${pr.args.join(" ")}`}>
                  <span className="row" style={{ justifyContent: "space-between" }}>
                    <button
                      className="icon-only"
                      onClick={() => startProfile(pr)}
                      disabled={!!run}
                      title={`Start ${pr.name}`}
                      style={{ flex: 1, justifyContent: "flex-start" }}
                    >
                      <Play size={14} /> {pr.name}
                    </button>
                    <button
                      className="icon-only"
                      onClick={(e) => removeProfile(pr, e)}
                      title={`Delete profile ${pr.name}`}
                      aria-label={`Delete profile ${pr.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        <div className="theme-toggle" style={{ marginTop: 24 }}>
          <label className="muted" style={{ display: "block", marginBottom: 4 }}>
            Appearance
          </label>
          <div className="row">
            <button className={theme === "paper" ? "primary" : ""} onClick={() => setTheme("paper")}>
              Paper
            </button>
            <button className={theme === "carbon" ? "primary" : ""} onClick={() => setTheme("carbon")}>
              Carbon
            </button>
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="panel-head">
          {selected ? (
            <>
              <strong>{selected.name}</strong>
              <select value={chosen} onChange={(e) => setChosen(e.target.value)} disabled={!!run}>
                {commands.map((c) => (
                  <option key={c.label} value={c.label}>
                    {c.label}
                  </option>
                ))}
              </select>
              {!run ? (
                <>
                  <button className="primary" onClick={start} disabled={!chosen}>
                    <Play size={16} /> Start
                  </button>
                  <button onClick={saveCurrentAsProfile} disabled={!chosen} title="Save this command as a profile">
                    Save as profile
                  </button>
                </>
              ) : (
                <>
                  <span className={`state-badge ${run.state}`}>{run.state}</span>
                  <button className="danger" onClick={stop} disabled={run.state === "stopped"}>
                    <Square size={16} /> Stop {run.projectName}
                  </button>
                  <button onClick={restart}>
                    <RotateCw size={16} /> Restart
                  </button>
                  <button onClick={() => setRun(null)} title="Close this run">
                    New run
                  </button>
                  <span className="muted" style={{ marginLeft: "auto" }} title="Process tree CPU and memory">
                    {run.state !== "running"
                      ? ""
                      : !sample || !sample.available
                        ? "metrics unavailable"
                        : `CPU ${sample.cpu_percent.toFixed(0)}% · RAM ${(sample.mem_bytes / 1048576).toFixed(0)} MB${sample.pid ? ` · PID ${sample.pid}` : ""}`}
                  </span>
                </>
              )}
            </>
          ) : (
            <span className="muted">Select or add a project</span>
          )}
        </div>

        {run ? (
          <div className="terminal-wrap">
            <TerminalView key={run.runId} runId={run.runId} />
          </div>
        ) : (
          <div className="empty">
            <div>
              <TerminalIcon size={32} />
              <p>Pick a command and press Start to open a managed terminal.</p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
