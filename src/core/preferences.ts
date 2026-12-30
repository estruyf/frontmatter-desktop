// How the app itself looks and works: for this person on this computer, not for a site.

import { CHANNELS, type UpdateChannel } from './updates';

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
  /** Look for a new version of the app by itself. */
  updates: (typeof SWITCH)[number];
  channel: UpdateChannel;
  /** Be counted as someone who uses the app; see `desktop/usage.ts`. */
  count: (typeof SWITCH)[number];
}

/** Whatever was given or saved, with the usual choice for what is missing or unknown. */
export function readPreferences(given: unknown, usual: Preferences = { theme: 'system', size: 'normal', autosave: 'on', updates: 'on', channel: 'stable', count: 'on' }): Preferences {
  const { theme, size, autosave, updates, channel, count } = (given && typeof given === 'object' ? given : {}) as Partial<Preferences>;
  return {
    theme: THEMES.includes(theme!) ? theme! : usual.theme,
    size: SIZES.includes(size!) ? size! : usual.size,
    autosave: SWITCH.includes(autosave!) ? autosave! : usual.autosave,
    updates: SWITCH.includes(updates!) ? updates! : usual.updates,
    channel: CHANNELS.includes(channel!) ? channel! : usual.channel,
    count: SWITCH.includes(count!) ? count! : usual.count,
  };
}
