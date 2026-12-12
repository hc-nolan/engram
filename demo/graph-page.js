// The graph page's wiring: which player, which controls, and the graph itself.
//
// `graph.js` draws a graph into a host element and knows nothing about pages;
// this file is the page. Watching a game is not here: that belongs with the
// engine's own UI, next to the live match view.

import { createGraph } from './graph.js';

const params = new URLSearchParams(location.search);
const host = document.getElementById('graph-page');
const graph = createGraph(host);
const picker = document.getElementById('graph-player');
const count = host.querySelector('.graph-count');

let player = params.get('player') ?? '';

/**
 * With no player asked for, open the first brain that has a graph to show.
 * `players` is sorted by name, so the first entry is whatever was created first —
 * often a one-node stub a test wrote — and landing on an empty canvas makes the
 * page look broken when a real graph is one click away. Probing is capped: a
 * daemon with a hundred stubs should not be asked a hundred questions to draw one
 * page.
 */
async function firstWithGraph(players) {
  for (const candidate of players.slice(0, 8)) {
    const graph = await fetch(`/v1/${encodeURIComponent(candidate)}/graph?limit=50&focus=all`)
      .then((response) => response.json())
      .catch(() => null);
    if ((graph?.nodes ?? []).length > 0) return candidate;
  }
  return players[0] ?? '';
}

async function boot() {
  const players = await fetch('/v1/players')
    .then((response) => response.json())
    .then((body) => body.players ?? [])
    .catch(() => []);
  // The player a link asked for, or the first brain worth drawing. A graph of the
  // wrong memory is the failure this page exists to avoid, so the bar says whose
  // memory it is drawing.
  if (!players.includes(player)) player = await firstWithGraph(players);
  picker.innerHTML = players.map((name) => `<option>${name}</option>`).join('');
  if (player) picker.value = player;

  await graph.load(player);
  document.title = `Engram — ${player}'s memory`;
  // The bar's one line, on the page's own terms: the full sentence is a tooltip.
  if (count) count.title = count.textContent;
}

picker.addEventListener('change', async () => {
  player = picker.value;
  const url = new URL(location.href);
  url.searchParams.set('player', player);
  history.replaceState(null, '', url);
  await graph.load(player);
  document.title = `Engram — ${player}'s memory`;
  // The bar's one line, on the page's own terms: the full sentence is a tooltip.
  if (count) count.title = count.textContent;
});

document.getElementById('graph-fit').addEventListener('click', () => graph.fit());
document.getElementById('graph-reload').addEventListener('click', () => graph.load(player));

boot();
