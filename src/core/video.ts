// A link to a video that is pasted becomes a player: with the site's own snippet when there is
// one for it, and else with what the site understands without one.

import { snippetDefaults, snippetFields } from './snippets';
import type { Snippet } from './types';

export interface Video {
  service: 'YouTube' | 'Vimeo';
  id: string;
  url: string;
  /** Seconds to start at. */
  start: number;
}

const seconds = (t: string | null) => {
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t ?? '') ?? [];
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
};

/** The video a text is the address of, when it is that and nothing else. */
export function videoIn(text: string): Video | null {
  const url = text.trim();
  if (/\s/.test(url) || !/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    return null;
  }
  const { hostname, pathname, searchParams, hash } = new URL(url);
  const host = hostname.replace(/^(www|m|music)\./, '');
  const [first, second] = pathname.split('/').filter(Boolean);
  if (host === 'youtu.be' || /^youtube(-nocookie)?\.com$/.test(host)) {
    const id = host === 'youtu.be' ? first : first === 'watch' ? searchParams.get('v') : /^(shorts|embed|live)$/.test(first ?? '') ? second : null;
    return id && /^[\w-]{11}$/.test(id) ? { service: 'YouTube', id, url, start: seconds(searchParams.get('t') ?? searchParams.get('start')) } : null;
  }
  const id = host === 'vimeo.com' ? first : host === 'player.vimeo.com' && first === 'video' ? second : null;
  // A second part belongs to a video that is not public, which its number alone does not show.
  return id && /^\d+$/.test(id) && (host !== 'vimeo.com' || !second) ? { service: 'Vimeo', id, url, start: seconds(/^#t=(.+)/.exec(hash)?.[1] ?? null) } : null;
}

/** The snippet of the site for such a video, filled in. Only when nothing else has to be asked. */
export function snippetForVideo(video: Video, snippets: Snippet[]): { snippet: Snippet; values: Record<string, string> } | null {
  for (const snippet of snippets) {
    if (snippet.isMediaSnippet || !new RegExp(video.service, 'i').test(`${snippet.title} ${snippet.body}`)) {
      continue;
    }
    const values = snippetDefaults(snippet, '');
    const open = snippetFields(snippet).filter((f) => !values[f.name]);
    if (open.length !== 1) {
      continue;
    }
    const [{ name, title }] = open;
    const wantsUrl = /url|link|address|href|src/i.test(`${name} ${title ?? ''}`);
    return { snippet, values: { ...values, [name]: wantsUrl ? video.url : video.id } };
  }
  return null;
}

/** Without a snippet: the shortcode Hugo has itself, or a frame any other site shows. */
export function videoEmbed({ service, id, start }: Video, framework?: string): string {
  if (framework === 'hugo') {
    return service === 'YouTube' ? (start ? `{{< youtube id="${id}" start="${start}" >}}` : `{{< youtube ${id} >}}`) : `{{< vimeo ${id} >}}`;
  }
  const src = service === 'YouTube' ? `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}` : `https://player.vimeo.com/video/${id}${start ? `#t=${start}s` : ''}`;
  // This is right in Markdown and in MDX.
  return `<iframe width="560" height="315" src="${src}" title="${service} video" allow="fullscreen; picture-in-picture"></iframe>`;
}
