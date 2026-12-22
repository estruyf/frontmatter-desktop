/// <reference path="../.astro/types.d.ts" />

declare module 'cloudflare:workers' {
  export const env: {
    GITHUB_CLIENT_ID: string;
    GITHUB_CLIENT_SECRET: string;
    /** The app's name in its URL: github.com/apps/<slug>. */
    GITHUB_APP_SLUG: string;
    /** Who may use the app; see src/core/access.ts. */
    ALLOWED_USERS?: string;
    APP_BASE_URL?: string;
    /** Only for tests and GitHub Enterprise Server. */
    GITHUB_API_URL?: string;
    GITHUB_WEB_URL?: string;
    /** The runner in a container (production), or as a process on this computer. */
    RUNNER?: import('@cloudflare/workers-types').DurableObjectNamespace;
    RUNNER_URL?: string;
    RUNNER_KEY?: string;
    /** Makes images smaller for the lists. Without it, they show the originals. */
    IMAGES?: {
      input(bytes: ReadableStream): {
        transform(to: { width: number; fit: 'scale-down' }): { output(as: { format: 'image/webp'; quality: number; anim: boolean }): Promise<{ response(): Response }> };
      };
    };
    /** Sites are shown on `<name>.<PREVIEW_HOST>`, away from the app's own address. */
    PREVIEW_HOST?: string;
  };
}

/** Changes with every build. */
declare const __BUILD__: string;

declare namespace App {
  interface Locals {
    /** Lets the code editor add its styles under the Content Security Policy. */
    nonce: string;
  }
}
