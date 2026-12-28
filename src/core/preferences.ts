// How the desktop app itself looks: for this person on this computer, not for a site.

export const THEMES = ['system', 'light', 'dark'] as const;
export const SIZES = ['small', 'normal', 'large', 'larger'] as const;

export interface Preferences {
  /** `system`: light or dark as the computer is. */
  theme: (typeof THEMES)[number];
  /** Of the text someone writes. */
  size: (typeof SIZES)[number];
}

/** Whatever was given or saved, with the usual choice for what is missing or unknown. */
export function readPreferences(given: unknown, usual: Preferences = { theme: 'system', size: 'normal' }): Preferences {
  const { theme, size } = (given && typeof given === 'object' ? given : {}) as Partial<Preferences>;
  return { theme: THEMES.includes(theme!) ? theme! : usual.theme, size: SIZES.includes(size!) ? size! : usual.size };
}
