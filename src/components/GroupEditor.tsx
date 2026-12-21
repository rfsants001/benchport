import { t } from "../i18n";
import { useEffect, useState } from "react";
import { listSessions, type Group, type SavedSession } from "../api";

export function GroupEditor({
  group,
  groups,
  onSave,
  onFavorite,
}: {
  group: Group;
  groups: Group[];
  onSave: (group: Group) => void;
  onFavorite: () => void;
}) {
  const [draft, setDraft] = useState(group);
  const [sessions, setSessions] = useState<SavedSession[]>([]);
  useEffect(() => {
    setDraft(group);
    let current = true;
    void listSessions()
      .then((items) => {
        if (current) setSessions(items);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [group]);
  const change = (changes: Partial<Group>) => setDraft((item) => ({ ...item, ...changes }));
  return (
    <section className="project-details group-editor">
      <div className="page-head">
        <div>
          <h2>
            {group.icon ? group.icon + " " : ""}
            {group.name}
          </h2>
          {group.description && <p>{group.description}</p>}
        </div>
        {group.favorite_session && (
          <button className="primary" onClick={onFavorite}>
            {t("startFavoriteSession")}
          </button>
        )}
      </div>
      <details>
        <summary>{t("editGroup")}</summary>
        <div className="profile-fields">
          <label>
            {t("name") + " "}
            <input value={draft.name} onChange={(event) => change({ name: event.target.value })} />
          </label>
          <label>
            {t("description") + " "}
            <input value={draft.description} onChange={(event) => change({ description: event.target.value })} />
          </label>
          <label>
            {t("icon") + " "}
            <input value={draft.icon} maxLength={8} onChange={(event) => change({ icon: event.target.value })} />
          </label>
          <label>
            {t("color") + " "}
            <input
              type="color"
              value={draft.color ?? "#a07150"}
              onChange={(event) => change({ color: event.target.value })}
            />
          </label>
          <label>
            {t("parentGroup") + " "}
            <select value={draft.parent ?? ""} onChange={(event) => change({ parent: event.target.value || null })}>
              <option value="">{t("none")}</option>
              {groups
                .filter((entry) => entry.id !== group.id)
                .map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t("sidebarOrder") + " "}
            <input
              type="number"
              value={draft.position}
              onChange={(event) => change({ position: Number(event.target.value) })}
            />
          </label>
          <label>
            {t("favoriteSession") + " "}
            <select
              value={draft.favorite_session ?? ""}
              onChange={(event) => change({ favorite_session: event.target.value || null })}
            >
              <option value="">{t("none")}</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="row">
          <input
            type="checkbox"
            checked={draft.pinned}
            onChange={(event) => change({ pinned: event.target.checked })}
          />
          {" " + t("pinToTop")}
        </label>
        <button disabled={!draft.name.trim()} onClick={() => onSave({ ...draft, name: draft.name.trim() })}>
          {t("saveGroup")}
        </button>
      </details>
    </section>
  );
}
