use crate::{build_plan, Dependency, Id, PlanStep, Store, StoreError};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, Serialize, Deserialize)]
pub struct SavedSession {
    pub id: Id,
    pub name: String,
    pub profiles: Vec<Id>,
}

impl Store {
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
            let ids = profiles
                .query_map([&id], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            result.push(SavedSession {
                id: Id::from_string(id),
                name,
                profiles: ids.into_iter().map(Id::from_string).collect(),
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
