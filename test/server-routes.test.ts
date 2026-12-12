import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

/**
 * Engram's front end is one page — the belief graph — and it is static files in
 * `demo/` served by the same process as the API. Watching a game is the engine's
 * UI, not this one, so there is no record route and no replay to route to: a
 * request for one is a 404, and nothing outside `demo/` can be reached through an
 * asset name.
 */

const root = mkdtempSync(join(tmpdir(), 'engram-routes-'));
process.env.ENGRAM_ROOT = root;

test('the graph page at /, and nothing else on the front end', async () => {
  const { createEngramServer } = await import('../src/server.ts');
  const server = createEngramServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  const status = async (path: string) => (await fetch(`${base}${path}`)).status;
  try {
    // Every old doorway to the graph opens the graph.
    for (const path of ['/', '/index.html', '/graph', '/graph.html', '/memory', '/demo', '/demo/']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-type') ?? '', /text\/html/, path);
      const html = await response.text();
      assert.match(html, /graph-canvas/, `${path} is the graph page`);
    }

    // The page's own files, from either doorway.
    for (const path of ['/graph.js', '/graph-page.js', '/style.css']) {
      assert.equal(await status(path), 200, path);
      assert.equal(await status(`/demo${path}`), 200, `demo${path}`);
      const response = await fetch(`${base}${path}`);
      assert.match(response.headers.get('content-type') ?? '', /javascript|text\/css/, path);
    }

    // The API is not shadowed by the page's route.
    assert.equal(await status('/health'), 200);
    assert.equal(await status('/v1/players'), 200);

    // The replay page's data routes went with the replay page.
    for (const path of ['/data/records.json', '/data/game.json', '/data/scene.json', '/app.js', '/story.js']) {
      assert.equal(await status(path), 404, path);
    }

    // Unknown paths stay errors: a page for every typo hides broken links.
    assert.equal(await status('/nope'), 404);
    assert.equal(await status('/v1/nobody/stats'), 200); // an empty brain, not a 404
    // An asset name is looked up in `demo/`, never joined onto the filesystem.
    assert.equal(await status('/..%2F..%2Fpackage.json'), 404);
    assert.equal(await status('/demo/%2E%2E/%2E%2E/package.json'), 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
