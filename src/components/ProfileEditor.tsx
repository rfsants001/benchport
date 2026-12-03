import { useState } from "react";
import type { Readiness, Step } from "../api";

export function ProfileEditor({ directory, busy, onRun, onSave }: {
  directory: string;
  busy: boolean;
  onRun: (name: string, command: string, args: string[], directory: string, readiness: Readiness | undefined, env: Record<string, string>) => void;
  onSave: (name: string, command: string, args: string[], directory: string, readiness: Readiness | undefined, steps: Step[], env: Record<string, string>, secrets: Record<string, string>) => void;
}) {
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [argumentsText, setArgumentsText] = useState("");
  const [workingDirectory, setWorkingDirectory] = useState(directory);
  const [variables, setVariables] = useState<{ id: string; key: string; value: string; secret: boolean }[]>([]);
  const env = Object.fromEntries(variables.filter((item) => !item.secret && item.key).map((item) => [item.key, item.value]));
  const secrets = Object.fromEntries(variables.filter((item) => item.secret && item.key).map((item) => [item.key, item.value]));
  const names = variables.map((item) => item.key);
  const validVariables = names.every((key) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) && new Set(names).size === names.length;
  function editVariable(id: string, updates: { key?: string; value?: string; secret?: boolean }) {
    setVariables((items) => items.map((item) => item.id === id ? { ...item, ...updates } : item));
  }
  const [steps, setSteps] = useState<Step[]>([]);
  function editStep(id: string, updates: Partial<Step>) {
    setSteps((items) => items.map((step) => step.id === id ? { ...step, ...updates } : step));
  }
  function changeOrder(index: number, offset: number) {
    setSteps((items) => {
      const reordered = [...items];
      [reordered[index], reordered[index + offset]] = [reordered[index + offset], reordered[index]];
      return reordered;
    });
  }
  const [port, setPort] = useState("");
  const [marker, setMarker] = useState("");
  const [httpPath, setHttpPath] = useState("");
  const [portVariable, setPortVariable] = useState("");
  const validPort = !port || (Number.isInteger(Number(port)) && Number(port) >= 1 && Number(port) <= 65535 && !!marker.trim());
  const readiness = port && validPort ? { port: Number(port), marker, http_path: httpPath || null, port_variable: portVariable || null } : undefined;
  const args = argumentsText.split(/\r?\n/).filter((arg) => arg !== "");
  const valid = !!command.trim() && !!workingDirectory.trim() && validPort && validVariables;
  return (
    <details className="profile-editor">
      <summary>Custom command</summary>
      <div className="profile-fields">
        <label>Profile name <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Develop" /></label>
        <label>Executable <input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="npm" /></label>
        <label>Working directory <input value={workingDirectory} onChange={(event) => setWorkingDirectory(event.target.value)} /></label>
        <label>Arguments, one per line <textarea rows={3} value={argumentsText} onChange={(event) => setArgumentsText(event.target.value)} /></label>
      </div>
      <fieldset>
        <legend>Readiness</legend>
        <div className="profile-fields">
          <label>Local port <input type="number" min="1" max="65535" value={port} onChange={(event) => setPort(event.target.value)} /></label>
          <label>Process output marker <input value={marker} onChange={(event) => setMarker(event.target.value)} placeholder="Listening on" /></label>
          <label>HTTP path (optional) <input value={httpPath} onChange={(event) => setHttpPath(event.target.value)} placeholder="/health" /></label>
          <label>Port variable (optional) <input value={portVariable} onChange={(event) => setPortVariable(event.target.value)} placeholder="PORT" /></label>
        </div>
      </fieldset>
      <fieldset className="preparation-editor">
        <legend>Environment</legend>
        {variables.map((item) => <div key={item.id} className="row wrap profile">
          <input aria-label="Variable name" placeholder="PATH" value={item.key} onChange={(event) => editVariable(item.id, { key: event.target.value })} />
          <input aria-label="Variable value" type={item.secret ? "password" : "text"} autoComplete="off" value={item.value} onChange={(event) => editVariable(item.id, { value: event.target.value })} />
          <label className="row"><input type="checkbox" checked={item.secret} onChange={(event) => editVariable(item.id, { secret: event.target.checked })} /> Store in system vault</label>
          <button onClick={() => setVariables((items) => items.filter((variable) => variable.id !== item.id))}>Remove variable</button>
        </div>)}
        <button onClick={() => setVariables((items) => [...items, { id: crypto.randomUUID(), key: "", value: "", secret: false }])}>Add variable</button>
      </fieldset>
      <fieldset className="preparation-editor">
        <legend>Preparation steps</legend>
        {steps.map((step, index) => (
          <div className="step-editor" key={step.id}>
            <div className="profile-fields">
              <label>Executable <input value={step.command} onChange={(event) => editStep(step.id, { command: event.target.value })} placeholder="npm" /></label>
              <label>Arguments, one per line <textarea rows={2} value={step.args.join("\n")} onChange={(event) => editStep(step.id, { args: event.target.value.split(/\r?\n/) })} /></label>
              <label>Run when <select value={step.condition} onChange={(event) => editStep(step.id, { condition: event.target.value as Step["condition"] })}>
                <option value="always">Always</option>
                <option value="first_run">First successful run</option>
                <option value="file_changed">An input file changes</option>
                <option value="previous_succeeded">Previous step succeeded</option>
              </select></label>
              {step.condition === "file_changed" && <label>Input paths, one per line <textarea rows={2} value={step.files.join("\n")} onChange={(event) => editStep(step.id, { files: event.target.value.split(/\r?\n/) })} /></label>}
            </div>
            <div className="row wrap">
              <label className="row"><input type="checkbox" checked={step.required} onChange={(event) => editStep(step.id, { required: event.target.checked })} /> Required</label>
              <button disabled={index === 0} onClick={() => changeOrder(index, -1)} aria-label={"Move step " + (index + 1) + " up"}>↑</button>
              <button disabled={index === steps.length - 1} onClick={() => changeOrder(index, 1)} aria-label={"Move step " + (index + 1) + " down"}>↓</button>
              <button onClick={() => setSteps((items) => items.filter((item) => item.id !== step.id))}>Remove step</button>
            </div>
          </div>
        ))}
        <button disabled={steps.length >= 20} onClick={() => setSteps((items) => [...items, {
          id: crypto.randomUUID(), position: items.length, command: "", args: [], files: [], condition: "always", required: true,
        }])}>Add step</button>
      </fieldset>
      <div className="row wrap">
        <button disabled={!valid || busy || steps.length > 0} onClick={() => onRun(name.trim() || command.trim(), command.trim(), args, workingDirectory.trim(), readiness, { ...env, ...secrets })}>Run command</button>
        <button disabled={!valid || !name.trim() || busy} onClick={() => onSave(name.trim(), command.trim(), args, workingDirectory.trim(), readiness, steps.map((step, position) => ({
          ...step, position, command: step.command.trim(), args: step.args.filter(Boolean), files: step.files.map((file) => file.trim()).filter(Boolean),
        })), env, secrets)}>Save custom profile</button>
      </div>
    </details>
  );
}
