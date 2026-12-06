use crate::{Id, Readiness, RunProfile, Step, StepCondition};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Recipe {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub runtimes: Vec<crate::runtime_recipe::Requirement>,
    pub name: String,
    pub stack: String,
    pub source: String,
    pub command: String,
    pub args: Vec<String>,
    pub steps: Vec<RecipeStep>,
    pub readiness: Option<Readiness>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RecipeStep {
    pub command: String,
    pub args: Vec<String>,
    pub files: Vec<String>,
    pub condition: StepCondition,
    pub required: bool,
}

fn portable(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    !value.contains('\0')
        && !lower.contains("file://")
        && !lower.contains("://")
        && !value.split(['=', ' ', '\t', '\n', '"', '\'']).any(|part| {
            let bytes = part.as_bytes();
            part.starts_with(['/', '\\', '~'])
                || (bytes.len() >= 3
                    && bytes[0].is_ascii_alphabetic()
                    && bytes[1] == b':'
                    && matches!(bytes[2], b'/' | b'\\'))
        })
}

impl Recipe {
    pub fn from_profile(profile: &RunProfile) -> Result<Self, String> {
        let context = Self {
            version: 1,
            runtimes: Vec::new(),
            name: profile.name.clone(),
            stack: "Custom".into(),
            source: "Exported from a local Benchport profile".into(),
            command: profile.command.clone(),
            args: profile.args.clone(),
            steps: profile
                .steps
                .iter()
                .map(|step| RecipeStep {
                    command: step.command.clone(),
                    args: step.args.clone(),
                    files: step.files.clone(),
                    condition: step.condition.clone(),
                    required: step.required,
                })
                .collect(),
            readiness: profile.readiness.clone(),
        };
        context.validate()?;
        let json = serde_json::to_string(&context).map_err(|error| error.to_string())?;
        for value in profile.env.values().filter(|value| !value.is_empty()) {
            let escaped = serde_json::to_string(value).map_err(|error| error.to_string())?;
            if json.contains(&escaped[1..escaped.len() - 1]) {
                return Err(
                    "A profile environment value appears in the recipe. Remove it before export."
                        .into(),
                );
            }
        }
        Ok(context)
    }

    pub fn validate(&self) -> Result<(), String> {
        if !matches!(self.version, 1 | 2) || (self.version == 1 && !self.runtimes.is_empty()) {
            return Err("This recipe version is unsupported.".into());
        }
        crate::runtime_recipe::Requirement::validate_all(&self.runtimes)?;
        if self.name.trim().is_empty() || self.command.trim().is_empty() || self.steps.len() > 20 {
            return Err(
                "A recipe needs a name, an executable and at most 20 preparation steps.".into(),
            );
        }
        let inputs = std::iter::once(&self.command)
            .chain(self.args.iter())
            .chain(self.steps.iter().flat_map(|step| {
                std::iter::once(&step.command)
                    .chain(step.args.iter())
                    .chain(step.files.iter())
            }));
        for input in inputs {
            if !portable(input) {
                return Err("Recipes must use portable commands and paths. Configure local values after import.".into());
            }
        }
        if let Some(check) = &self.readiness {
            check.validate()?;
        }
        for step in self.steps_as_profile() {
            crate::preparation::verify_step(&step)?;
        }
        Ok(())
    }

    fn steps_as_profile(&self) -> Vec<Step> {
        self.steps
            .iter()
            .enumerate()
            .map(|(position, step)| Step {
                id: Id::new(),
                position: position as u32,
                command: step.command.clone(),
                args: step.args.clone(),
                files: step.files.clone(),
                condition: step.condition.clone(),
                required: step.required,
            })
            .collect()
    }

    pub fn into_profile(self, project: Id, directory: String) -> Result<RunProfile, String> {
        self.validate()?;
        let steps = self.steps_as_profile();
        let mut profile = RunProfile::new(project, self.name, directory, self.command, self.args);
        profile.readiness = self.readiness;
        profile.steps = steps;
        Ok(profile)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_portable_configuration_without_environment_or_source_folder() {
        let mut profile = RunProfile::new(
            Id::new(),
            "Test",
            "/private/folder",
            "npm",
            vec!["test".into()],
        );
        profile.env.insert("API_KEY".into(), "test-secret".into());
        let recipe = Recipe::from_profile(&profile).unwrap();
        let contents = serde_json::to_string(&recipe).unwrap();
        assert!(!contents.contains("test-secret") && !contents.contains("/private/folder"));
        profile.args.push("test-secret".into());
        assert!(Recipe::from_profile(&profile).is_err());
        assert_eq!(
            recipe.into_profile(Id::new(), "/new".into()).unwrap().dir,
            "/new"
        );
    }
}
