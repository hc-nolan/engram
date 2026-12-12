import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

/**
 * One front end, two pages, served by the same process: `/` is the replay and
 * `/graph` is the belief graph, both static files in `demo/` (`/demo/…` still
 * works for older links). Routing is the whole of that change, so it gets a test
 * rather than a promise — in particular that `/v1/…` and `/health` still reach
 * the API, that a request for a record the daemon does not know is a 404 and not
 * a file read, and that nothing outside `demo/` can be reached through an asset.
 */

const root = mkdtempSync(join(tmpdir(), 'engram-routes-'));
process.env.ENGRAM_ROOT = root;

test('one page at /, and the demo tree reachable from there', async () => {
  const { createEngramServer } = await import('../src/server.ts');
  const server = createEngramServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  const status = async (path: string) => (await fetch(`${base}${path}`)).status;
  try {
    for (const path of ['/', '/index.html', '/demo', '/demo/']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-type') ?? '', /text\/html/, path);
      const html = await response.text();
      assert.match(html, /id="score"/, `${path} is the replay`);
      // The two pages point at each other rather than embedding one another.
      assert.match(html, /href="\/graph"/, `${path} links to the graph`);
    }
    for (const path of ['/graph', '/graph.html', '/memory']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200, path);
      const html = await response.text();
      assert.match(html, /graph-canvas/, `${path} is the graph page`);
      assert.match(html, /href="\/"/, `${path} links back to the game`);
      assert.doesNotMatch(html, /id="score"/, `${path} is not the replay`);
    }
    // The page's own files, from either doorway.
    for (const path of [
      '/app.js',
      '/story.js',
      '/commentary.js',
      '/graph.js',
      '/graph-page.js',
      '/map.js',
      '/charts.js',
      '/style.css',
    ]) {
      assert.equal(await status(path), 200, path);
      assert.equal(await status(`/demo${path}`), 200, `demo${path}`);
      const response = await fetch(`${base}${path}`);
      assert.match(response.headers.get('content-type') ?? '', /javascript|text\/css/, path);
    }
    // The generated data, and the static scene beside it.
    const records = await fetch(`${base}/data/records.json`).then((response) => response.json());
    assert.ok(Array.isArray(records.records), 'records.json is a list');
    assert.equal(await status('/data/scene.json'), 200);
    assert.equal(await status('/demo/data/scene.json'), 200);
    assert.equal(await status('/data/game.json'), 200);

    // The API is not shadowed by the page's route.
    assert.equal(await status('/health'), 200);
    assert.equal(await status('/v1/players'), 200);

    // Unknown paths stay errors: a page for every typo hides broken links.
    assert.equal(await status('/nope'), 404);
    assert.equal(await status('/v1/nobody/stats'), 200); // an empty brain, not a 404
    // A record id is looked up, never joined onto the filesystem.
    assert.equal(await status('/data/record/..%2F..%2Fpackage.json'), 404);
    assert.equal(await status('/data/record/%'), 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
