import { describe, expect, it } from 'vitest';
import type { Snippet } from '../src/core/types';
import { snippetForVideo, videoEmbed, videoIn } from '../src/core/video';

const ID = 'dQw4w9WgXcQ';
const snippet = (title: string, body: string, fields: Snippet['fields'] = []) => ({ title, body, fields }) as unknown as Snippet;

describe('a link to a video', () => {
  it('is known in all the ways it is copied', () => {
    for (const url of [`https://www.youtube.com/watch?v=${ID}&list=x`, `https://youtu.be/${ID}?si=abc`, `https://m.youtube.com/shorts/${ID}`, `https://www.youtube.com/live/${ID}`, ` https://www.youtube-nocookie.com/embed/${ID} `]) {
      expect(videoIn(url), url).toMatchObject({ service: 'YouTube', id: ID, start: 0 });
    }
    expect(videoIn(`https://youtu.be/${ID}?t=1m5s`)?.start).toBe(65);
    expect(videoIn(`https://youtu.be/${ID}?t=90`)?.start).toBe(90);
    expect(videoIn('https://vimeo.com/76979871')).toMatchObject({ service: 'Vimeo', id: '76979871' });
  });
  it('is nothing else', () => {
    for (const text of ['https://www.youtube.com/@someone', 'https://www.youtube.com/playlist?list=x', 'https://vimeo.com/about', 'https://vimeo.com/76979871/secret', `see https://youtu.be/${ID}`, 'https://notyoutube.com/watch?v=dQw4w9WgXcQ', `javascript:${ID}`]) {
      expect(videoIn(text), text).toBeNull();
    }
  });
  it('uses the snippet of the site, with the id or the address', () => {
    const video = videoIn(`https://youtu.be/${ID}`)!;
    const byId = snippet('Video player', '{{< youtube "[[&video]]" >}}', [{ name: 'video', title: 'Id of the video', type: 'string' }]);
    const byUrl = snippet('YouTube', '<YouTube url="[[url]]" ratio="[[ratio]]" />', [{ name: 'url', type: 'string' }, { name: 'ratio', type: 'string', default: '16/9' }]);
    expect(snippetForVideo(video, [snippet('Quote', '> [[a]]'), byId])).toEqual({ snippet: byId, values: { video: ID } });
    expect(snippetForVideo(video, [byUrl])?.values).toEqual({ url: video.url, ratio: '16/9' });
    // More to ask than the video.
    expect(snippetForVideo(video, [snippet('YouTube', '[[id]] [[caption]]')])).toBeNull();
  });
  it('has something that works without one', () => {
    const video = videoIn(`https://youtu.be/${ID}?t=5`)!;
    expect(videoEmbed(video, 'hugo')).toBe(`{{< youtube id="${ID}" start="5" >}}`);
    expect(videoEmbed(video, 'astro')).toContain(`src="https://www.youtube-nocookie.com/embed/${ID}?start=5"`);
  });
});
