// Asking other sites whether a page that is linked to is still there. Only when the person
// asks for it, or their site's settings do.

import { isIP } from 'node:net';

export type LinkState = 'ok' | 'gone' | 'unsure';

/** Addresses on this computer or its own network are not asked: a page can come from anyone. */
function isPublic(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host)) {
    return isIP(host) === 4 && !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host);
  }
  return host.includes('.') && !/\.(local|localhost|internal|lan|home|test)$/.test(host);
}

async function ask(address: string, method: 'HEAD' | 'GET'): Promise<number> {
  let url = new URL(address);
  for (let hops = 0; hops < 6; hops++) {
    if (!/^https?:$/.test(url.protocol) || !isPublic(url)) {
      return 0;
    }
    const res = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; link check)', accept: 'text/html,*/*' } });
    await res.body?.cancel().catch(() => {});
    const to = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !to) {
      return res.status;
    }
    url = new URL(to, url);
  }
  return 0;
}

export async function checkLink(address: string): Promise<LinkState> {
  try {
    if (!isPublic(new URL(address))) {
      return 'unsure';
    }
    let status = await ask(address, 'HEAD');
    if (status >= 400) {
      // Many servers only answer properly to the question a browser asks.
      status = await ask(address, 'GET');
    }
    // A site that turns programs away says nothing about the page.
    return status === 404 || status === 410 ? 'gone' : status >= 200 && status < 400 ? 'ok' : 'unsure';
  } catch (e) {
    const code = ((e as Error).cause as { code?: string } | undefined)?.code;
    return code === 'ENOTFOUND' ? 'gone' : 'unsure';
  }
}

export async function checkLinks(urls: string[]): Promise<Record<string, LinkState>> {
  const out: Record<string, LinkState> = {};
  const queue = [...new Set(urls)].slice(0, 200);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      out[url] = await checkLink(url);
    }
  }));
  return out;
}
