const PATHS = {
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="1.6"/><path d="M8 10.5V7.6a4 4 0 0 1 8 0v2.9"/><path d="M12 14.2v2.4"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="9.5" rx="1.6"/><path d="M8 10.5V7.6a4 4 0 0 1 7.6-1.7"/><path d="M12 14.2v2.4"/>',
  sim: '<path d="M6.5 3.5h7.8l3.7 3.9v11.6a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5Z"/><rect x="8.2" y="11" width="7" height="6" rx=".8"/><path d="M8.2 14h7M11.7 11v6"/>',
  email: '<rect x="3.5" y="5.5" width="17" height="13" rx="1.5"/><path d="m4.2 7 7.8 6 7.8-6"/>',
  family: '<path d="M4 11.2 12 4.6l8 6.6"/><path d="M6 10v9.4h12V10"/><path d="M12 17.2c-1.9-1.3-3-2.4-3-3.6a1.5 1.5 0 0 1 3-.5 1.5 1.5 0 0 1 3 .5c0 1.2-1.1 2.3-3 3.6Z"/>',
  bank: '<path d="M3.8 9.3 12 4.4l8.2 4.9Z"/><path d="M6 9.6v7.2M10 9.6v7.2M14 9.6v7.2M18 9.6v7.2M4 19.4h16"/>',
  phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="1.9"/><path d="M10.6 18.4h2.8"/>',
  helpline: '<path d="M6.6 4.2h2.7l1.5 4-1.9 1.4a11.5 11.5 0 0 0 5.4 5.4l1.4-1.9 4 1.5v2.7a1.7 1.7 0 0 1-1.8 1.7A15.4 15.4 0 0 1 4.9 6a1.7 1.7 0 0 1 1.7-1.8Z"/>',
  leaf: '<path d="M5.2 18.8C4.4 10.6 9.4 5 19 5c.4 9.4-5 14.6-12.6 12.8"/><path d="M4.4 20.4C7 15.6 10.4 12.2 14.6 9.9"/>',
  message: '<path d="M4 5.5h16v10.6H10.6L6.4 19.6v-3.5H4Z"/><path d="M8 9.4h8M8 12.3h5"/>',
  chat: '<path d="M12 4.6c4.7 0 8.4 3 8.4 6.9s-3.7 6.9-8.4 6.9a10 10 0 0 1-2.6-.4L5 20l1-3.5a6.3 6.3 0 0 1-2.4-5c0-3.9 3.7-6.9 8.4-6.9Z"/>',
  send: '<path d="M20.2 4.2 3.8 10.9l6.4 2.6 2.7 6.3Z"/><path d="m10.2 13.5 4-4"/>',
  card: '<rect x="3.2" y="5.8" width="17.6" height="12.4" rx="1.6"/><path d="M3.2 10h17.6M6.6 14.8h4"/>',
  pin: '<rect x="4.4" y="8" width="15.2" height="8" rx="1.4"/><path d="M8.2 12h.01M12 12h.01M15.8 12h.01" stroke-width="2.6"/>',
  dark: '<path d="M3.6 3.6 20.4 20.4"/><path d="M5 12.4a10 10 0 0 1 4-2.4M19 12.4a10 10 0 0 0-3.6-2.3M8.2 15.6a5.5 5.5 0 0 1 6-1.1"/><path d="M12 19h.01" stroke-width="2.6"/>',
  online: '<path d="M4 11.6a11.6 11.6 0 0 1 16 0M7.2 14.9a7 7 0 0 1 9.6 0"/><path d="M12 18.7h.01" stroke-width="2.8"/>',
  pause: '<path d="M8.4 5.4v13.2M15.6 5.4v13.2" stroke-width="2.6"/>',
  play: '<path d="M7.6 4.9v14.2L19 12Z" fill="currentColor"/>',
  sound: '<path d="M4.4 9.6h3.3L12 5.8v12.4l-4.3-3.8H4.4Z"/><path d="M15.2 9.2a4 4 0 0 1 0 5.6M17.8 6.8a7.4 7.4 0 0 1 0 10.4"/>',
  mute: '<path d="M4.4 9.6h3.3L12 5.8v12.4l-4.3-3.8H4.4Z"/><path d="m15.4 9.6 4.8 4.8M20.2 9.6l-4.8 4.8"/>',
  restart: '<path d="M5.4 12a6.7 6.7 0 1 0 2.2-5"/><path d="M7.9 3.6 7.4 7.3l3.7.4"/>',
  bus: '<rect x="4" y="4.4" width="16" height="12.8" rx="1.8"/><path d="M4 11.4h16M7.4 17.2v2.2M16.6 17.2v2.2"/><path d="M7.6 14.4h.01M16.4 14.4h.01" stroke-width="2.4"/>',
  tick: '<path d="m5 12.8 4.4 4.4L19 7.4" stroke-width="2.5"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18" stroke-width="2.4"/>',
  eye: '<path d="M2.8 12S6.2 6.2 12 6.2 21.2 12 21.2 12 17.8 17.8 12 17.8 2.8 12 2.8 12Z"/><circle cx="12" cy="12" r="2.7" fill="currentColor"/>',
  save: '<path d="M12 4.2v10.6M7.6 10.8 12 15.2l4.4-4.4M4.8 19.6h14.4"/>',
  shield: '<path d="M12 3.6 19 6v5.4c0 4.4-2.9 7.6-7 9-4.1-1.4-7-4.6-7-9V6Z"/><path d="m8.8 12 2.3 2.3 4.1-4.4"/>',
  paper: '<path d="M6 3.6h8.4L18.4 8v12.4H6Z"/><path d="M14 3.8V8.2h4.2M9 12.4h6.4M9 15.8h4.6"/>',
  moon: '<path d="M19.4 14.2A8 8 0 0 1 9.8 4.6a8 8 0 1 0 9.6 9.6Z"/>',
  rush: '<path d="M13.2 3.4 5.4 13.6h5.4l-1 7 8-10.4h-5.6Z"/>',
  run: '<circle cx="14.4" cy="4.8" r="1.8"/><path d="m7 9.4 4-2 3 2.2-2.2 4 3.4 2.6-.8 4.6M11.6 13.4l-1.6 3.4-4 .6M14 9.6l2 2.4h3"/>',
  hold: '<circle cx="12" cy="12" r="8.4"/><circle cx="12" cy="12" r="3.6" fill="currentColor"/>',
  arrow: '<path d="M5 12h13M13 6.6l5.6 5.4L13 17.4"/>',
  battery: '<rect x="3" y="7.6" width="16" height="8.8" rx="1.5"/><path d="M21.4 10.6v2.8" stroke-width="2.4"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function iconMarkup(name: IconName, size = 24): string {
  return `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}

export function icon(name: IconName, size = 24): SVGSVGElement {
  const holder = document.createElement("span");
  holder.innerHTML = iconMarkup(name, size);
  return holder.firstElementChild as SVGSVGElement;
}

/** A single key from a keyboard, drawn rather than typed. */
export function keycap(label: string, size = 34): string {
  const wide = label.length > 1;
  const w = wide ? 22 + label.length * 8.5 : 34;
  return `<svg class="keycap" viewBox="0 0 ${w} 36" width="${(w / 34) * size}" height="${(36 / 34) * size}" aria-hidden="true" focusable="false"><path d="M5 1.5h${w - 10}a3.5 3.5 0 0 1 3.5 3.5v25a4.5 4.5 0 0 1-4.5 4.5H6A4.5 4.5 0 0 1 1.5 30V5A3.5 3.5 0 0 1 5 1.5Z" fill="#0b1b2a" stroke="#9fb3c2" stroke-width="1.5"/><path d="M5.5 4h${w - 11}a2 2 0 0 1 2 2v19.5a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5V6a2 2 0 0 1 2-2Z" fill="#eaf0f4"/><text x="${w / 2}" y="21.5" text-anchor="middle" font-family="Mukta, sans-serif" font-weight="600" font-size="${wide ? 14 : 17}" fill="#1d1a16">${label}</text></svg>`;
}

const BOARD = `<svg class="board" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true" focusable="false">
<path class="board-shade" d="M8 9.5 296 7l1.5 47.5L10 57Z"/>
<path class="board-face" d="M3.5 4.5 291 3l2 47-288 2.5Z"/>
<path class="board-line" vector-effect="non-scaling-stroke" d="M3.5 4.5 291 3l2 47-288 2.5Z"/>
<path class="board-trim" vector-effect="non-scaling-stroke" d="M9 9.6 286 8.2l1.6 36.8L10.5 47.4Z"/>
</svg>`;

/** The one loud control on a screen: a hand-painted enamel board, same as the shop signs. */
export function signButton(label: string, name: IconName, onPress: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sign-btn";
  button.innerHTML = `${BOARD}<span class="sign-btn-face">${iconMarkup(name, 24)}<span class="sign-btn-label"></span></span>`;
  button.querySelector(".sign-btn-label")!.textContent = label;
  button.addEventListener("click", onPress);
  return button;
}

export function quietButton(label: string, name: IconName, onPress: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "quiet-btn";
  button.innerHTML = `${iconMarkup(name, 20)}<span></span>`;
  button.querySelector("span")!.textContent = label;
  button.addEventListener("click", () => onPress(button));
  return button;
}

/** A mode on the start screen: its name, and what makes it different. */
export function modeButton(label: string, note: string, name: IconName, onPress: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mode-btn";
  button.innerHTML = `${iconMarkup(name, 26)}<span><b></b><small></small></span>`;
  button.querySelector("b")!.textContent = label;
  button.querySelector("small")!.textContent = note;
  button.addEventListener("click", onPress);
  return button;
}

export function setQuiet(button: HTMLButtonElement, label: string, name: IconName): void {
  button.innerHTML = `${iconMarkup(name, 20)}<span></span>`;
  button.querySelector("span")!.textContent = label;
}

export function iconButton(name: IconName, label: string, onPress: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-btn";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = iconMarkup(name, 22);
  button.addEventListener("click", () => onPress(button));
  return button;
}
