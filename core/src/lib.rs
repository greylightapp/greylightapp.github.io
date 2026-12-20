//! G-Rescue core: everything the app does that is not the interface.

pub mod drives;
pub mod runner;
pub mod scan;
pub mod trim;

pub use drives::{list_drives, Drive, DriveKind, Volume};
