// Feedback goes to GitHub as an issue, which someone reads over and sends there. The app only
// fills in the form: `.github/ISSUE_TEMPLATE` has the fields.

export type FeedbackKind = 'bug' | 'idea';

/** GitHub refuses a longer address. */
const LONGEST = 7500;

/** Where to send it, or null when the text is too long for that. */
export function feedbackUrl(kind: FeedbackKind, text: string, version: string): string | null {
  const what = text.trim();
  const first = what.split('\n')[0].trim();
  const title = first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first;
  const url = `https://github.com/estruyf/frontmatter-desktop/issues/new?${new URLSearchParams({ template: `${kind}.yml`, ...(title && { title, what }), version })}`;
  return url.length > LONGEST ? null : url;
}
