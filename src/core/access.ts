// Who may use the app: GitHub logins in ALLOWED_USERS, separated by commas, spaces or lines.

/** `*` lets everyone in. Without a list, that is only so on your own computer: online it
 *  would let strangers start machines at the owner's cost. */
export function isAllowed(list: string | undefined, login: string, local: boolean): boolean {
  const names = (list ?? '').toLowerCase().split(/[\s,]+/).map((n) => n.replace(/^@/, '')).filter(Boolean);
  return names.length === 0 ? local : names.includes('*') || names.includes(login.toLowerCase());
}

/** Where to go instead when someone comes in without encryption; null on their own computer. */
export function secureUrl(address: string): string | null {
  const url = new URL(address);
  if (url.protocol !== 'http:' || /^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(url.hostname)) {
    return null;
  }
  url.protocol = 'https:';
  return url.href;
}
