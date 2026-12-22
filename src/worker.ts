// The Worker in production: the app, the containers sites run in, and the addresses those
// sites are shown on. In development the app runs without this file.

import { Container, switchPort } from '@cloudflare/containers';
import type { DurableObjectNamespace, ExecutionContext } from '@cloudflare/workers-types';
import { handle } from '@astrojs/cloudflare/handler';
import { secretName } from './server/session';

const PREVIEW_PORT = 8081;

export class SiteRunner extends Container {
  declare ctx: { container?: { running: boolean } };
  defaultPort = 8080;
  requiredPorts = [8080];
  /** Memory is billed while a container is awake. The app asks for the status every few
   *  seconds while its tab is visible, which keeps it up. */
  sleepAfter = '10m';
  enableInternet = true;

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const preview = request.headers.has('cf-container-target-port');
    // Looking must not start a machine; only opening the site does.
    if (!this.ctx.container?.running && (preview || !url.pathname.endsWith('/open'))) {
      if (preview) {
        return new Response('This site is not running. Start it in Front Matter.', { status: 503 });
      }
      return url.pathname.endsWith('/status')
        ? Response.json({ phase: 'new', error: null, version: null, server: { state: 'off', base: '/', error: null }, command: null, previewPort: null, last: 0, lines: [] })
        : Response.json({ error: 'Start the site first.' }, { status: 409 });
    }
    return super.fetch(request);
  }
}

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const { hostname } = new URL(request.url);
    if (env.PREVIEW_HOST && hostname.endsWith(`.${env.PREVIEW_HOST}`)) {
      const [id, key, ...rest] = hostname.slice(0, -env.PREVIEW_HOST.length - 1).split('-');
      if (rest.length > 0 || !/^[0-9a-f]{24}$/.test(id) || key !== (await secretName(`preview ${id}`, 24))) {
        return new Response('Unknown address.', { status: 404 });
      }
      return (await env.RUNNER.getByName(id).fetch(switchPort(request, PREVIEW_PORT) as never)) as unknown as Response;
    }
    return handle(request as never, env as never, context as never) as unknown as Promise<Response>;
  },
};

interface Env {
  RUNNER: DurableObjectNamespace;
  PREVIEW_HOST?: string;
}
