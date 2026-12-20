//! G-Rescue core: everything the app does that is not the interface.
//!
//! Week 1 holds drive detection. Scans, previews and recovery follow.

pub mod drives;

pub use drives::{list_drives, Drive, DriveKind, Volume};
