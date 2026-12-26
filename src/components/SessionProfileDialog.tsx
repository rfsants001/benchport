import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { saveProfile, type CommandOption, type Project } from "../api";
import { diagnostic, t } from "../i18n";
import { projectCommands, projectDirectory } from "../projectCommands";
import { ProfileEditor } from "./ProfileEditor";
import type { CatalogProfile } from "./SessionsPage";
import "./SessionProfileDialog.css";

export function SessionProfileDialog({
  projects,
  inDraft,
  onAddFolder,
  onCreated,
  onCancel,
}: {
  projects: Project[];
  inDraft: boolean;
  onAddFolder: () => Promise<Project | undefined>;
  onCreated: (entry: CatalogProfile) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const options = projects.filter((item) => item.origin_kind !== "installed_app");
  const nameCount = new Map<string, number>();
  for (const item of options) nameCount.set(item.name, (nameCount.get(item.name) ?? 0) + 1);
  const [projectId, setProjectId] = useState(options.length === 1 ? options[0].id : "");
  const project = options.find((item) => item.id === projectId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(diagnostic(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="import-dialog session-profile-dialog"
      aria-labelledby="session-profile-heading"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <header className="session-section-head">
        <h2 id="session-profile-heading">{t("newRunProfile")}</h2>
        <button type="button" disabled={busy} onClick={onCancel}>
          {t("cancel")}
        </button>
      </header>
      {inDraft && <p>{t("sessionProfileHint")}</p>}
      <fieldset disabled={busy} className="session-profile-body" aria-busy={busy}>
        <div className="session-item-picker">
          <label>
            {t("sessionProfileProject")}
            <select
              value={projectId}
              title={project?.local_ref}
              onChange={(event) => {
                setError("");
                setProjectId(event.target.value);
              }}
            >
              <option value="" disabled>
                {t("chooseSessionProject")}
              </option>
              {options.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {nameCount.get(item.name) !== 1 ? " · " + item.local_ref : ""}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() =>
              perform(async () => {
                const added = await onAddFolder();
                if (added) setProjectId(added.id);
              })
            }
          >
            {t("addFolder")}
          </button>
        </div>
        {project && (
          <ProjectProfile
            key={project.id}
            project={project}
            busy={busy}
            inDraft={inDraft}
            onSave={(values) =>
              perform(async () => {
                const profile = await saveProfile({ ...values, projectId: project.id });
                onCreated({ project, profile });
              })
            }
          />
        )}
      </fieldset>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
    </dialog>
  );
}

function ProjectProfile({
  project,
  busy,
  inDraft,
  onSave,
}: {
  project: Project;
  busy: boolean;
  inDraft: boolean;
  onSave: (values: Omit<Parameters<typeof saveProfile>[0], "projectId">) => void;
}) {
  const [choices, setChoices] = useState<CommandOption[]>();
  const [warning, setWarning] = useState("");
  useEffect(() => {
    let active = true;
    void projectCommands(project)
      .then((commands) => {
        if (active) setChoices(commands);
      })
      .catch((cause) => {
        if (!active) return;
        setWarning(diagnostic(cause));
        setChoices([]);
      });
    return () => {
      active = false;
    };
  }, [project]);

  if (!choices) return <p role="status">{t("readingCommands")}</p>;
  return (
    <>
      {warning && (
        <p role="alert" className="notice">
          {warning}
        </p>
      )}
      <ProfileEditor
        directory={projectDirectory(project)}
        busy={busy}
        choices={choices}
        saveLabel={inDraft ? t("saveAndLinkProfile") : t("sessionProfileSave")}
        onSave={(name, command, args, dir, readiness, steps, env, secretEnv) =>
          onSave({ name, command, args, dir, readiness, steps, env, secretEnv })
        }
      />
    </>
  );
}
