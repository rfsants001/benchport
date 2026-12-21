//! Only tauri-utils uses this adapter. Expose the original procedural macro,
//! and fail at compile time if a consumer ever needs the full serde_with API.
pub use serde_with_macros::skip_serializing_none;
