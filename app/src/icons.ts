// Line icons for each kind of drive. Stroke uses currentColor so they follow the theme.
import type { DriveKind } from "./drives";

const wrap = (body: string) =>
  `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const DRIVE_ICON: Record<DriveKind, string> = {
  sd_card: wrap('<path d="M7 2.5h7.5L19 7v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 2-1.5Z"/><path d="M9 2.8v4M12 2.8v4M15 3.5v3.3"/>'),
  usb_drive: wrap('<rect x="7" y="9" width="10" height="13" rx="2"/><path d="M9 9V3h6v6"/><path d="M10.5 5.5h.01M13.5 5.5h.01"/>'),
  external_drive: wrap('<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 14h.01M10 14h4"/>'),
  internal_drive: wrap('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  disk_image: wrap('<path d="M14 2.5H6.5A1.5 1.5 0 0 0 5 4v16a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 20V7.5Z"/><path d="M14 2.5v5h5"/><circle cx="12" cy="14" r="3"/>'),
};

export const REFRESH = wrap('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>').replace('width="28" height="28"', 'width="18" height="18"');
export const WARN = wrap('<path d="M12 3 2.5 20h19Z"/><path d="M12 10v4M12 17h.01"/>').replace('width="28" height="28"', 'width="16" height="16"');
