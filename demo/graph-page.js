// The graph page's wiring: which player, which controls, and the graph itself.
//
// `graph.js` draws a graph into a host element and knows nothing about pages;
// this file is the page. It is a separate page from the replay on purpose — two
// documents, one stack, no router.

import { createGraph } from './graph.js';

const params = new URLSearchParams(location.search);
const host = document.getElementById('graph-page');
const graph = createGraph(host);
const picker = document.getElementById('graph-player');
const back = document.getElementById('graph-back');
const count = host.querySelector('.graph-count');

let player = params.get('player') ?? '';

async function boot() {
  const players = await fetch('/v1/players')
    .then((response) => response.json())
    .then((body) => body.players ?? [])
    .catch(() => []);
  // The player the replay was showing, if it named one, or the first brain on
  // this daemon. A graph of the wrong memory is the failure this page exists to
  // avoid, so it says whose memory it is drawing.
  if (!players.includes(player)) player = players[0] ?? player;
  picker.innerHTML = players.map((name) => `<option>${name}</option>`).join('');
  if (player) picker.value = player;

  await graph.load(player);
  document.title = `Engram — ${player}'s memory`;
  // The bar's one line, on the page's own terms: the full sentence is a tooltip.
  if (count) count.title = count.textContent;
  // Coming back should land on the game, not on a blank replay.
  back.href = params.get('game') ? `/?game=${encodeURIComponent(params.get('game'))}` : '/';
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
