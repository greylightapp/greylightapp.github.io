// The G-Rescue mark: a G drawn as one stroke from grey into light,
// its bar ending in a point of light (the file brought back).
let uid = 0;

export function mark(size: number, theme: "dark" | "light" = "dark"): string {
  const id = `gr${uid++}`;
  const stops =
    theme === "dark"
      ? '<stop offset="0" stop-color="#4A4A50"/><stop offset="0.55" stop-color="#A9A9AF"/><stop offset="1" stop-color="#F4F4F6"/>'
      : '<stop offset="0" stop-color="#B4B4BA"/><stop offset="0.5" stop-color="#6A6A70"/><stop offset="1" stop-color="#141416"/>';
  const dot = theme === "dark" ? "#FFFFFF" : "#141416";
  const glow = theme === "dark" ? ["0.9", "0.25"] : ["0.35", "0.1"];
  return `<svg viewBox="0 0 200 200" width="${size}" height="${size}" aria-hidden="true" focusable="false">
<defs><linearGradient id="g${id}" x1="30" y1="40" x2="170" y2="150" gradientUnits="userSpaceOnUse">${stops}</linearGradient>
<radialGradient id="w${id}" cx="104" cy="100" r="34" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="${dot}" stop-opacity="${glow[0]}"/><stop offset="0.35" stop-color="${dot}" stop-opacity="${glow[1]}"/><stop offset="1" stop-color="${dot}" stop-opacity="0"/></radialGradient></defs>
<circle cx="104" cy="100" r="34" fill="url(#w${id})"/>
<path d="M141.49 53.93 A62 62 0 1 0 162 100 L108 100" fill="none" stroke="url(#g${id})" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="104" cy="100" r="9" fill="${dot}"/></svg>`;
}
