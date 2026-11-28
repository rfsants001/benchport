import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Play, Square, RotateCw, FolderPlus, Terminal as TerminalIcon } from "lucide-react";
import { detectCommands, restartRun, startRun, stopRun, type CommandOption } from "./api";
import { TerminalView } from "./components/TerminalView";

interface Project {
  path: string;
  name: string;
}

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
  const [run, setRun] = useState<ActiveRun | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  async function addFolder() {
    const picked = await open({ directory: true, multiple: false, title: "Add project folder" });
    if (typeof picked !== "string") return;
    const name = picked.split(/[\\/]/).filter(Boolean).pop() || picked;
    const project: Project = { path: picked, name };
    setProjects((p) => (p.some((x) => x.path === picked) ? p : [...p, project]));
    await selectProject(project);
  }

  async function selectProject(project: Project) {
    setSelected(project);
    const cmds = await detectCommands(project.path);
    setCommands(cmds);
    setChosen(cmds[0]?.label ?? "");
  }

  async function start() {
    if (!selected) return;
    const cmd = commands.find((c) => c.label === chosen);
    if (!cmd) return;
    const runId = await startRun({
      command: cmd.command,
      args: cmd.args,
      cwd: selected.path,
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

        <h3 style={{ margin: "16px 0 8px" }}>Projects</h3>
        {projects.length === 0 ? (
          <p className="muted">No projects yet. Add a folder to begin.</p>
        ) : (
          <ul className="list">
            {projects.map((p) => (
              <li
                key={p.path}
                className={selected?.path === p.path ? "selected" : ""}
                onClick={() => selectProject(p)}
                title={p.path}
              >
                {p.name}
              </li>
            ))}
          </ul>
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
                <button className="primary" onClick={start} disabled={!chosen}>
                  <Play size={16} /> Start
                </button>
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
