use crate::{build_plan, Dependency, Id, PlanStep, Store, StoreError};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, Serialize, Deserialize)]
pub struct SavedSession {
    pub id: Id,
    pub name: String,
    pub profiles: Vec<Id>,
    pub category: String,
    pub items: Vec<SessionItem>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct SessionItem {
    pub id: Id,
    pub label: String,
    #[serde(flatten)]
    pub target: SessionTarget,
    #[serde(default)]
    pub waits_for: Option<Id>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SessionTarget {
    InstalledApp {
        value: String,
    },
    File {
        value: String,
        app: Option<String>,
    },
    Folder {
        value: String,
    },
    Url {
        value: String,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        managed: bool,
    },
    RunProfile {
        value: String,
    },
}

impl SessionTarget {
    pub fn value(&self) -> &str {
        match self {
            Self::InstalledApp { value }
            | Self::File { value, .. }
            | Self::Folder { value }
            | Self::Url { value, .. }
            | Self::RunProfile { value } => value,
        }
    }

    pub fn unbound(&mut self) {
        match self {
            Self::InstalledApp { value } | Self::Folder { value } | Self::RunProfile { value } => {
                value.clear()
            }
            Self::File { value, app } => {
                value.clear();
                *app = None;
            }
            Self::Url { .. } => {}
        }
    }
}

pub fn validate_composition(
    name: &str,
    category: &str,
    items: &[SessionItem],
) -> Result<(), String> {
    if name.trim().is_empty()
        || name.len() > 240
        || items.len() > 100
        || ![
            "design",
            "video",
            "development",
            "management",
            "marketing",
            "photography",
            "audio",
            "writing",
            "study",
            "personal",
            "streaming",
            "research",
            "data",
            "games",
            "other",
        ]
        .contains(&category)
    {
        return Err("Enter a session name, choose a category and use at most 100 items.".into());
    }
    let mut seen = BTreeSet::new();
    for item in items {
        if item.id.as_str().is_empty()
            || item.id.as_str().len() > 128
            || !seen.insert(&item.id)
            || item.label.trim().is_empty()
            || item.label.len() > 240
            || item.target.value().len() > 8192
            || item.target.value().contains('\0')
        {
            return Err("Session items need unique IDs, names and valid targets.".into());
        }
        if let Some(provider) = &item.waits_for {
            if !matches!(item.target, SessionTarget::Url { .. })
                || !items.iter().any(|candidate| {
                    &candidate.id == provider
                        && matches!(candidate.target, SessionTarget::RunProfile { .. })
                })
            {
                return Err("A web link can wait only for a run profile in this session.".into());
            }
        }
    }
    Ok(())
}

fn linked_profiles(items: &[SessionItem]) -> Vec<Id> {
    items
        .iter()
        .filter_map(|item| match &item.target {
            SessionTarget::RunProfile { value } if !value.is_empty() => {
                Some(Id::from_string(value))
            }
            _ => None,
        })
        .collect()
}

impl Store {
    pub fn save_composition(
        &self,
        id: Option<Id>,
        name: String,
        category: String,
        items: Vec<SessionItem>,
    ) -> Result<SavedSession, StoreError> {
        validate_composition(&name, &category, &items).map_err(StoreError::Db)?;
        let mut conn = self.history_conn();
        let tx = conn.transaction()?;
        let id = match id {
            Some(id) => {
                if tx.execute(
                    "UPDATE saved_sessions SET name=?2 WHERE id=?1",
                    params![id.as_str(), name.trim()],
                )? == 0
                {
                    return Err(StoreError::Db("Session no longer exists.".into()));
                }
                id
            }
            None => {
                let id = Id::new();
                tx.execute(
                    "INSERT INTO saved_sessions(id, name) VALUES(?1,?2)",
                    params![id.as_str(), name.trim()],
                )?;
                id
            }
        };
        let json = serde_json::to_string(&items).map_err(|err| StoreError::Db(err.to_string()))?;
        tx.execute(
            "INSERT INTO session_compositions(session_id,category,items) VALUES(?1,?2,?3)
          ON CONFLICT(session_id) DO UPDATE SET category=excluded.category,items=excluded.items",
            params![id.as_str(), category, json],
        )?;
        tx.commit()?;
        Ok(SavedSession {
            id,
            name: name.trim().into(),
            profiles: linked_profiles(&items),
            category,
            items,
        })
    }

    pub fn dependencies(&self) -> Result<Vec<Dependency>, StoreError> {
        let conn = self.history_conn();
        let mut query = conn.prepare(
            "SELECT consumer, provider FROM profile_dependencies ORDER BY consumer, provider",
        )?;
        let mapped = query.query_map([], |row| {
            Ok(Dependency {
                consumer_profile: Id::from_string(row.get::<_, String>(0)?),
                provider_profile: Id::from_string(row.get::<_, String>(1)?),
                condition: "configured".into(),
            })
        })?;
        Ok(mapped.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn set_dependencies(&self, consumer: Id, providers: Vec<Id>) -> Result<(), StoreError> {
        let mut conn = self.history_conn();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM profile_dependencies WHERE consumer = ?1",
            [consumer.as_str()],
        )?;
        for provider in providers.into_iter().collect::<BTreeSet<_>>() {
            tx.execute(
                "INSERT INTO profile_dependencies(consumer, provider) VALUES(?1,?2)",
                params![consumer.as_str(), provider.as_str()],
            )?;
        }
        let mut query = tx.prepare(
            "SELECT consumer, provider FROM profile_dependencies ORDER BY consumer, provider",
        )?;
        let links = query
            .query_map([], |row| {
                Ok(Dependency {
                    consumer_profile: Id::from_string(row.get::<_, String>(0)?),
                    provider_profile: Id::from_string(row.get::<_, String>(1)?),
                    condition: "configured".into(),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let nodes: Vec<_> = links
            .iter()
            .map(|edge| edge.consumer_profile.clone())
            .collect();
        build_plan(&nodes, &links, &BTreeSet::new())
            .map_err(|error| StoreError::Db(error.to_string()))?;
        drop(query);
        tx.commit()?;
        Ok(())
    }

    pub fn launch_order(&self, profiles: &[Id]) -> Result<Vec<PlanStep>, StoreError> {
        build_plan(profiles, &self.dependencies()?, &BTreeSet::new())
            .map_err(|error| StoreError::Db(error.to_string()))
    }

    pub fn save_session(
        &self,
        name: String,
        profiles: Vec<Id>,
    ) -> Result<SavedSession, StoreError> {
        let profiles: Vec<_> = profiles
            .into_iter()
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        if name.trim().is_empty() || profiles.is_empty() {
            return Err(StoreError::Db(
                "Name the session and select profiles.".into(),
            ));
        }
        let session = SavedSession {
            id: Id::new(),
            name,
            profiles,
            category: "development".into(),
            items: Vec::new(),
        };
        let mut conn = self.history_conn();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO saved_sessions(id, name) VALUES(?1,?2)",
            params![session.id.as_str(), session.name],
        )?;
        for profile in &session.profiles {
            tx.execute(
                "INSERT INTO session_profiles(session_id, profile_id) VALUES(?1,?2)",
                params![session.id.as_str(), profile.as_str()],
            )?;
        }
        tx.commit()?;
        Ok(session)
    }

    pub fn sessions(&self) -> Result<Vec<SavedSession>, StoreError> {
        let conn = self.history_conn();
        let mut sessions = conn.prepare("SELECT id, name FROM saved_sessions ORDER BY name, id")?;
        let rows = sessions.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut profiles = conn.prepare(
            "SELECT profile_id FROM session_profiles WHERE session_id = ?1 ORDER BY profile_id",
        )?;
        let mut result = Vec::new();
        for row in rows {
            let (id, name) = row?;
            let composition = conn
                .query_row(
                    "SELECT category, items FROM session_compositions WHERE session_id=?1",
                    [&id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()?;
            if let Some((category, json)) = composition {
                let items: Vec<SessionItem> =
                    serde_json::from_str(&json).map_err(|err| StoreError::Db(err.to_string()))?;
                result.push(SavedSession {
                    id: Id::from_string(id),
                    name,
                    profiles: linked_profiles(&items),
                    category,
                    items,
                });
                continue;
            }
            let ids = profiles
                .query_map([&id], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            result.push(SavedSession {
                id: Id::from_string(id),
                name,
                profiles: ids.iter().map(Id::from_string).collect(),
                category: "development".into(),
                items: ids
                    .into_iter()
                    .map(|value| SessionItem {
                        id: Id::from_string(&value),
                        label: "Run profile".into(),
                        target: SessionTarget::RunProfile { value },
                        waits_for: None,
                    })
                    .collect(),
            });
        }
        Ok(result)
    }

    pub fn delete_session(&self, id: &Id) -> Result<(), StoreError> {
        self.history_conn()
            .execute("DELETE FROM saved_sessions WHERE id = ?1", [id.as_str()])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{OriginKind, Project, RunProfile};

    #[test]
    fn composition_roundtrips_and_keeps_order_and_links() {
        let store = Store::open_in_memory().unwrap();
        let provider = Id::new();
        let profile = Id::new();
        let items = vec![
            SessionItem {
                id: Id::new(),
                label: "Preview".into(),
                target: SessionTarget::Url {
                    value: "http://localhost:5173".into(),
                    managed: false,
                },
                waits_for: Some(provider.clone()),
            },
            SessionItem {
                id: provider.clone(),
                label: "Development".into(),
                target: SessionTarget::RunProfile {
                    value: profile.to_string(),
                },
                waits_for: None,
            },
        ];
        let session = store
            .save_composition(None, "Work".into(), "design".into(), items)
            .unwrap();
        let loaded = store.sessions().unwrap().pop().unwrap();
        assert_eq!(loaded.id, session.id);
        assert_eq!(loaded.category, "design");
        assert_eq!(loaded.profiles, vec![profile]);
        assert_eq!(loaded.items[0].waits_for, Some(provider));
        assert!(store
            .save_composition(
                Some(session.id),
                "Work".into(),
                "design".into(),
                vec![loaded.items[0].clone()]
            )
            .is_err());
        assert_eq!(store.sessions().unwrap()[0].items.len(), 2);
    }

    #[test]
    fn cyclic_edit_rolls_back_and_deleting_a_profile_removes_only_its_links() {
        let store = Store::open_in_memory().unwrap();
        let project = Project::new(OriginKind::Folder, ".", "Project");
        store.upsert_project(&project).unwrap();
        let front = RunProfile::new(project.id.clone(), "Front", ".", "node", Vec::new());
        let api = RunProfile::new(project.id, "API", ".", "node", Vec::new());
        store.upsert_profile(&front).unwrap();
        store.upsert_profile(&api).unwrap();
        store
            .set_dependencies(front.id.clone(), vec![api.id.clone()])
            .unwrap();
        assert!(store
            .set_dependencies(api.id.clone(), vec![front.id.clone()])
            .is_err());
        assert_eq!(store.dependencies().unwrap().len(), 1);
        let session = store
            .save_session("Both".into(), vec![api.id.clone(), front.id.clone()])
            .unwrap();
        assert_eq!(session.profiles.len(), 2);
        store.delete_profile(&api.id).unwrap();
        assert!(store.dependencies().unwrap().is_empty());
        assert_eq!(store.sessions().unwrap()[0].profiles, vec![front.id]);
    }
}
