// How the desktop app itself looks and works: for this person on this computer, not for a site.

export const THEMES = ['system', 'light', 'dark'] as const;
export const SIZES = ['small', 'normal', 'large', 'larger'] as const;
const SWITCH = ['on', 'off'] as const;

export interface Preferences {
  /** `system`: light or dark as the computer is. */
  theme: (typeof THEMES)[number];
  /** Of the text someone writes. */
  size: (typeof SIZES)[number];
  /** Write a page to the folder a moment after each change, instead of when someone asks. */
  autosave: (typeof SWITCH)[number];
}

/** Whatever was given or saved, with the usual choice for what is missing or unknown. */
export function readPreferences(given: unknown, usual: Preferences = { theme: 'system', size: 'normal', autosave: 'on' }): Preferences {
  const { theme, size, autosave } = (given && typeof given === 'object' ? given : {}) as Partial<Preferences>;
  return { theme: THEMES.includes(theme!) ? theme! : usual.theme, size: SIZES.includes(size!) ? size! : usual.size, autosave: SWITCH.includes(autosave!) ? autosave! : usual.autosave };
}
