//! Stable identifiers.
//!
//! IDs are independent of a project's path or name (T01): renaming a project or
//! moving its folder must preserve identity. We use a UUID behind a typed
//! newtype so the domain never confuses, say, a profile id with a project id.

use serde::{Deserialize, Serialize};
use std::fmt;
use uuid::Uuid;

/// An opaque, path-independent identifier.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Id(String);

impl Id {
    /// Generate a fresh random identifier.
    pub fn new() -> Self {
        Id(Uuid::new_v4().to_string())
    }

    /// Wrap an existing string (e.g. when loading from persistence).
    pub fn from_string(s: impl Into<String>) -> Self {
        Id(s.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl Default for Id {
    fn default() -> Self {
        Self::new()
    }
}

impl fmt::Debug for Id {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Id({})", self.0)
    }
}

impl fmt::Display for Id {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_unique() {
        assert_ne!(Id::new(), Id::new());
    }

    #[test]
    fn id_roundtrips_through_string() {
        let id = Id::new();
        let again = Id::from_string(id.as_str());
        assert_eq!(id, again);
    }
}
