# G-Rescue

**Free data recovery for photographers, videographers and designers. By Greylight.**

G-Rescue finds lost photos, videos and design files on memory cards, USB drives
and hard drives, after they were deleted or the card was formatted. It is free,
it only reads the card (never writes to it), and your files never leave your
computer.

## Status

Version 0.1 is being built. Planned public release: early February 2027.

| Week | Work | State |
| --- | --- | --- |
| 1 | Project, app look, drive detection, robot tests | In progress |
| 2 | Quick scan and deep scan on Windows and Mac | Planned |
| 3 | Google sign-in, previews, filters, report, 1 TB counter | Planned |
| 4 | Installers, download page, admin website | Planned |
| 5 | Public beta | Planned |
| 6 | Version 1.0 | Planned |

## How it is built

- `core/` - the Rust recovery core (drive detection now; scans and recovery next)
- `app/` - the desktop app (Tauri 2: Rust shell + TypeScript interface)
- `tests/robot/` - robot tests that make virtual memory cards, lose files on them and check that G-Rescue gets every byte back

Recovery engines: [PhotoRec and TestDisk](https://www.cgsecurity.org/), [The Sleuth Kit](https://www.sleuthkit.org/).

## Licence

GPL-3.0-or-later. The G-Rescue name and logo belong to Greylight.
