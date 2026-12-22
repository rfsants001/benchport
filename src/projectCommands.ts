import { detectCommands, type CommandOption, type Project } from "./api";
import { t } from "./i18n";

export function projectDirectory(project: Project) {
  if (project.origin_kind === "folder") return project.local_ref;
  const index = Math.max(project.local_ref.lastIndexOf("/"), project.local_ref.lastIndexOf("\\"));
  return index >= 0 ? project.local_ref.slice(0, index + 1) : ".";
}

export async function projectCommands(project: Project): Promise<CommandOption[]> {
  if (project.origin_kind === "folder") return detectCommands(project.local_ref);
  if (project.origin_kind === "portable") return [{ label: t("execute"), command: project.local_ref, args: [] }];
  return [];
}
