//! The free 1 TB limit: how much each user has recovered so far.
//!
//! Kept in a small file in the app's data folder. Once the user signs in,
//! the app also saves it to their account, and the larger of the two wins,
//! so reinstalling G-Rescue doesn't reset it.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

/// 1 TB, counted the way drives are sold (1,000,000,000,000 bytes).
pub const FREE_LIMIT_BYTES: u64 = 1_000_000_000_000;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Usage {
    pub used_bytes: u64,
}

impl Usage {
    pub fn load(path: &Path) -> Usage {
        fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(path, serde_json::to_vec(self)?)
    }
    pub fn left_bytes(&self) -> u64 {
        FREE_LIMIT_BYTES.saturating_sub(self.used_bytes)
    }
    /// Takes the account's figure into account (never goes down).
    pub fn merge_remote(&mut self, remote_used: u64) {
        self.used_bytes = self.used_bytes.max(remote_used);
    }
}
