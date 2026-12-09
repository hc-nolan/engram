// The demo: one real 12-turn game replayed at speed, with the brain's recall for
// the current week shown beside it.
//
// The timeline is the *transcript*, not the raw event list: the rows below are
// built in the same order the importer writes them (refusals and turn-ends from
// the decisions, then the engine's events), so a citation like
// `italian-campaign-full-map--3#101` is an index into this array and clicking it
// seeks to the exact event it came from.

import { createMap } from './map.js';

const PLAYER = new URLSearchParams(location.search).get('player') ?? 'axis-01';
const SIDES = { Allied: '#5b8ff9', Axis: '#e08a4b' };

const el = (id) => document.getElementById(id);
const hexKey = (h) => (h ? `${h.q},${h.r}` : null);

const scene = await fetch('./data/scene.json').then((r) => r.json());
const record = await fetch('./data/game.json').then((r) => r.json());

// ---- rows, in the order the importer writes them --------------------------

function describeAction(action) {
  if (!action) return 'an action';
  switch (action.type) {
    case 'move': {
      const to = action.path?.[action.path.length - 1];
      return `move unit ${action.unit} to ${hexKey(to)}`;
    }
    case 'attack':
      return `attack unit ${action.target} with unit ${action.attacker}`;
    case 'airRecon':
      return `recon ${hexKey(action.target)} with squadron ${action.squadron}`;
    case 'bomb':
      return `bomb ${hexKey(action.target)} with squadron ${action.squadron}`;
    case 'endTurn':
      return 'end the turn';
    default:
      return String(action.type ?? 'an action').replace(/([A-Z])/g, ' $1').toLowerCase();
  }
}

function eventText(event) {
  const h = (v) => (v ? `${v.q},${v.r}` : '?');
  switch (event.type) {
    case 'convoy': return `Axis convoy delivered ${event.tons} tons`;
    case 'evaporation': return `${event.subject} lost ${event.amount} fuel to evaporation (${event.rate_percent}% a week)`;
    case 'pasta': return `${event.name}: ${event.note}`;
    case 'supply': return `${event.name} is ${event.status}`;
    case 'move': return `unit ${event.unit} moved ${h(event.from)}→${h(event.to)} (${event.mp_spent} mp, ${event.fuel_spent} fuel)`;
    case 'attack': return `unit ${event.attacker} attacked ${event.defender} → ${event.result} (losses ${event.attacker_losses}/${event.defender_losses})`;
    case 'retreat': return `unit ${event.unit} retreated ${h(event.from)}→${h(event.to)}`;
    case 'elimination': return `${event.name} was destroyed`;
    case 'airRecon': return `recon of ${h(event.target)} revealed ${event.revealed?.length ?? 0} units`;
    case 'bomb': return `bombing of ${h(event.target)} cost ${event.supply_hit} supply`;
    case 'airCombat': return `air combat: ${event.attacker} vs ${event.defender}`;
    case 'reinforcement': return `${event.name} arrived at ${h(event.hex)}`;
    case 'illegalAction': return `illegal action refused: ${event.error}`;
    case 'victory': return `${event.side} won`;
    case 'gameOver': return 'the game ended';
    default: return null;
  }
}

const rows = [];
{
  let seq = 0;
  for (const decision of record.decisions ?? []) {
    for (const rejected of decision.rejected ?? []) {
      rows.push({
        seq: seq++,
        kind: 'refusal',
        turn: decision.turn,
        side: decision.side,
        text: `${decision.side} tried ${describeAction(rejected.action)} and the rules refused it: ${rejected.error}`,
        payload: rejected,
      });
    }
    if (decision.ended_turn) {
      rows.push({
        seq: seq++,
        kind: 'turn',
        turn: decision.turn,
        side: decision.side,
        text: `${decision.side} ended the turn${decision.implicit ? ' (forced by the engine)' : ''}`,
      });
    }
  }
  for (const event of record.events ?? []) {
    const text = eventText(event);
    if (!text) continue;
    rows.push({ seq: seq++, kind: 'event', turn: event.turn ?? null, side: event.side ?? null, text, payload: event });
  }
}

// ---- state ---------------------------------------------------------------

const map = createMap(el('map'));
map.load(scene);

const startUnits = new Map(
  scene.units.map((u) => [u.id, { id: u.id, name: u.name, side: u.side, strength: u.strength, kind: u.kind, hex: u.hex }]),
);
let units = new Map();
let marks = [];
let applied = 0; // how many rows the map currently shows
let playing = true;
let speed = 4;
let accumulator = 0;
let lastFrame = performance.now();
const BASE_MS = 520; // one row per half second at 1x

function resetUnits() {
  units = new Map([...startUnits].map(([id, u]) => [id, { ...u }]));
  marks = [];
}

function unitHex(id) {
  return units.get(id)?.hex ?? null;
}

function mark(kind, hex, life = 1500) {
  if (!hex) return;
  marks.push({ kind, hex, born: performance.now(), life });
}

function applyRow(row) {
  const now = performance.now();
  if (row.kind === 'refusal') {
    const action = row.payload?.action;
    let hex = null;
    if (action?.type === 'move') hex = action.path?.[action.path.length - 1] ?? null;
    else if (action?.type === 'attack') hex = unitHex(action.target);
    else if (action?.type === 'airRecon' || action?.type === 'bomb') hex = action.target ?? null;
    mark('refusal', hex, 3000);
    return;
  }
  const event = row.payload;
  if (!event) return;
  switch (event.type) {
    case 'move':
    case 'retreat': {
      const unit = units.get(event.unit);
      if (unit && event.to) {
        unit.hex = event.to;
        unit.anim = { from: event.from ?? event.to, to: event.to, started: now, duration: Math.max(120, 380 / Math.min(speed, 8)) };
      }
      break;
    }
    case 'elimination': {
      const unit = units.get(event.unit);
      if (unit) {
        mark('attack', unit.hex);
        unit.hex = null;
      }
      break;
    }
    case 'reinforcement': {
      if (event.unit != null && event.hex) {
        units.set(event.unit, {
          id: event.unit,
          name: event.name ?? '?',
          side: event.side ?? 'Allied',
          strength: event.strength ?? 1,
          kind: event.kind ?? 'Infantry',
          hex: event.hex,
        });
        mark('arrival', event.hex);
      }
      break;
    }
    case 'attack': {
      mark('attack', unitHex(event.defender));
      break;
    }
    case 'bomb':
    case 'airRecon': {
      mark('attack', event.target ?? null);
      break;
    }
    default:
      break;
  }
}

/** Show the state at row `index`: replay from the opening roster, no animation. */
function seekTo(index) {
  const target = Math.max(0, Math.min(rows.length - 1, index));
  resetUnits();
  for (let i = 0; i <= target; i += 1) applyRow(rows[i]);
  for (const unit of units.values()) delete unit.anim;
  marks = marks.filter((m) => m.kind === 'refusal').slice(-3);
  applied = target + 1;
  el('scrub').value = String(target);
  render();
}

// ---- memory --------------------------------------------------------------

const session = `${(record.scenario ?? 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${record.seed ?? 0}`;
const memoryCache = new Map();
let memoryTurn = null;

function queryFor(turn, side) {
  // Shaped like the harness's own query ("turn N <side> <unit names>"), with the
  // units and hexes in play as entity keys.
  const recent = rows.slice(Math.max(0, applied - 24), applied);
  const names = [];
  const entities = [];
  for (const row of recent) {
    const event = row.payload;
    const action = row.payload?.action;
    for (const id of [event?.unit, event?.attacker, event?.defender, action?.unit, action?.attacker]) {
      if (id == null) continue;
      const unit = units.get(id);
      if (unit && !names.includes(unit.name)) names.push(unit.name);
      if (!entities.includes(`unit/${id}`)) entities.push(`unit/${id}`);
    }
    for (const hex of [event?.to, action?.path?.[action.path.length - 1]]) {
      if (hex && !entities.includes(`hex/${hex.q},${hex.r}`)) entities.push(`hex/${hex.q},${hex.r}`);
    }
  }
  return {
    query: [`turn ${turn}`, side ?? '', ...names.slice(0, 3)].filter(Boolean).join(' '),
    entities: entities.slice(0, 8),
  };
}

async function refreshMemory(turn, side) {
  if (turn == null) return;
  const key = `${turn}:${side}`;
  if (memoryCache.has(key)) return renderMemory(memoryCache.get(key), turn, side);
  memoryTurn = key;
  el('memory-sub').textContent = `recall for week ${turn}`;
  const { query, entities } = queryFor(turn, side);
  try {
    const response = await fetch(`/v1/${PLAYER}/recall`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, entities, session, limit: 6 }),
    });
    const recall = await response.json();
    if (memoryTurn !== key) return; // a seek outran this response
    memoryCache.set(key, recall);
    renderMemory(recall, turn, side);
  } catch (error) {
    el('memory-body').innerHTML = `<div class="placeholder">The brain is not answering: ${error.message}</div>`;
  }
}

function renderMemory(recall, turn, side) {
  const body = el('memory-body');
  el('stat-tokens').textContent = recall.approxTokens ? String(recall.approxTokens) : '0';
  if (!recall.block) {
    body.innerHTML = `<div class="placeholder">Nothing recalled for week ${turn}. The brain has no lesson that bears on this moment — and it says so instead of inventing one.</div>`;
    return;
  }
  // An episode is context, and one is enough: six of them would be a transcript.
  let episodes = 1;
  const pointers = (recall.pointers ?? []).filter((pointer) => {
    if (pointer.kind !== 'episode') return true;
    // Nearest-by-entity can surface last month's episode; the panel is about this
    // week, so an episode that is not this turn is not shown as this turn's.
    if (!String(pointer.text).startsWith(`Game-Turn ${turn}:`)) return false;
    episodes -= 1;
    return episodes >= 0;
  });
  const cards = pointers.map((pointer) => {
    const kind = pointer.kind ?? 'log';
    const citation = pointer.citation ?? '';
    const seq = Number(String(citation).split('#')[1]);
    const steps = kind === 'procedure' && pointer.steps?.length
      ? `<ol class="steps">${pointer.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`
      : '';
    const caveats = pointer.caveats?.length
      ? `<div class="caveats">caveats: ${pointer.caveats.map(escapeHtml).join(' · ')}</div>`
      : '';
    const jump = Number.isFinite(seq) && seq < rows.length
      ? `<button class="cite" data-seq="${seq}" title="${escapeHtml(citation)}">event #${seq} ↗</button>`
      : `<span class="cite">${escapeHtml(citation)}</span>`;
    return `<div class="card ${kind}">
      <div class="kind"><span>${kind}</span>${jump}</div>
      <div class="body">${escapeHtml(pointer.text)}</div>
      ${steps}${caveats}
    </div>`;
  });
  body.innerHTML = cards.join('') + learnedSection();
  for (const button of body.querySelectorAll('button.cite[data-seq]')) {
    button.addEventListener('click', () => seekTo(Number(button.dataset.seq)));
  }
}

/** The brain's whole derived layer: what it has worked out, not just what it recalled. */
let learnedHtml = '';
function learnedSection() {
  return learnedHtml;
}

async function loadLearned() {
  try {
    const graph = await fetch(`/v1/${PLAYER}/graph?limit=400`).then((r) => r.json());
    const order = ['procedure', 'doctrine', 'fact'];
    const derived = (graph.nodes ?? [])
      .filter((node) => order.includes(String(node.label).toLowerCase()) && !node.closed)
      .sort((a, b) => order.indexOf(a.label.toLowerCase()) - order.indexOf(b.label.toLowerCase()));
    if (derived.length === 0) return;
    learnedHtml = `<details class="learned">
      <summary>what it has worked out: ${derived.length} ${derived.length === 1 ? 'lesson' : 'lessons'}</summary>
      ${derived
        .map(
          (node) => `<div class="card ${String(node.label).toLowerCase()}">
            <div class="kind"><span>${escapeHtml(String(node.label).toLowerCase())}</span></div>
            <div class="body">${escapeHtml(node.text)}</div>
          </div>`,
        )
        .join('')}
    </details>`;
  } catch {
    /* the panel is still usable without it */
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

async function loadStats() {
  try {
    const stats = await fetch(`/v1/${PLAYER}/stats`).then((r) => r.json());
    el('stat-nodes').textContent = stats.nodes ?? '—';
    el('stat-edges').textContent = stats.relationships ?? '—';
    el('stat-events').textContent = stats.events ?? '—';
  } catch {
    /* the panel still works without the counters */
  }
}

// ---- chrome --------------------------------------------------------------

let follow = false;
let lastFrameTurn = null;
let lastFrameRow = 0;

/** Where the last few events happened: the camera goes there, not to the map. */
function followHexes() {
  const hexes = [];
  for (const row of rows.slice(Math.max(0, applied - 6), applied)) {
    const payload = row.payload;
    if (!payload) continue;
    const action = payload.action;
    if (payload.to) hexes.push(payload.to);
    else if (payload.hex) hexes.push(payload.hex);
    if (action?.path?.length) hexes.push(action.path[action.path.length - 1]);
    if (hexes.length >= 6) break;
  }
  // The units of whoever is acting, so the camera lands on the war the events
  // are about rather than on the patch of desert between two of them.
  const acting = rows[Math.max(0, applied - 1)]?.side;
  for (const unit of units.values()) {
    if (unit.hex && unit.side === acting) hexes.push(unit.hex);
  }
  return hexes;
}

function render() {
  const row = rows[Math.max(0, applied - 1)];
  const turn = row?.turn ?? 1;
  el('week').textContent = `week ${turn}/${record.horizon ?? scene.horizon}`;
  el('side').textContent = row?.side ?? '—';
  el('side').style.color = SIDES[row?.side] ?? 'var(--fg)';
  el('progress').textContent = `${applied}/${rows.length} events`;
  const hud = el('ticker');
  hud.textContent = row?.text ?? '—';
  hud.className = `hud-line ${row?.kind === 'refusal' ? 'refusal' : ''}`;
  el('scenario').textContent = `${scene.scenario} · seed ${record.seed} · ${record.winner ?? 'unfinished'}`;
  // A camera that follows the counters beats a camera that shows all of Libya:
  // at 2,000 hexes the war is a thin strip of coast.
  if (follow && (turn !== lastFrameTurn || applied - lastFrameRow > 12)) {
    lastFrameTurn = turn;
    lastFrameRow = applied;
    const busy = followHexes();
    if (busy.length > 0) map.frame(busy);
  }
  map.render({ units: [...units.values()], marks, clock: performance.now() });
  if (turn !== memoryTurn) {
    refreshMemory(turn, row?.side);
    banner(turn, row?.side);
  }
}

function tick(now) {
  const dt = now - lastFrame;
  lastFrame = now;
  if (playing) {
    accumulator += dt;
    const interval = BASE_MS / speed;
    let advanced = false;
    while (accumulator >= interval && applied < rows.length) {
      accumulator -= interval;
      applyRow(rows[applied]);
      applied += 1;
      advanced = true;
    }
    if (advanced && applied >= rows.length) setPlaying(false);
  }
  render();
  requestAnimationFrame(tick);
}

let bannerTimer = null;
/** A turn banner, so a replay at 8x still reads as a sequence of weeks. */
function banner(turn, side) {
  const node = el('banner');
  node.textContent = `WEEK ${turn} · ${side ?? ''}`;
  node.style.color = SIDES[side] ?? 'var(--fg)';
  node.classList.add('on');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => node.classList.remove('on'), 1400);
}

function setPlaying(next) {
  playing = next;
  el('play').textContent = playing ? '⏸' : '▶';
}

function buildSpeedButtons() {
  const wrap = el('speeds');
  for (const s of [1, 2, 4, 8, 16]) {
    const button = document.createElement('button');
    button.textContent = `${s}×`;
    button.className = s === speed ? 'on' : '';
    button.addEventListener('click', () => {
      speed = s;
      for (const other of wrap.children) other.className = other === button ? 'on' : '';
    });
    wrap.appendChild(button);
  }
}

window.addEventListener('resize', () => {
  if (!follow) map.fit();
});

el('play').addEventListener('click', () => setPlaying(!playing));
el('reset').addEventListener('click', () => {
  follow = !follow;
  el('reset').title = follow ? 'Following the action (click for the whole theatre)' : 'Whole theatre (click to follow the action)';
  el('reset').textContent = follow ? '⌖' : '⤢';
  if (follow) lastFrameTurn = null;
  if (!follow) map.fit();
});
el('scrub').max = String(rows.length - 1);
el('scrub').addEventListener('input', (e) => {
  setPlaying(false);
  seekTo(Number(e.target.value));
});
// A hook for the browser console and for screenshots taken by a script; nothing
// in the page reads it.
window.__demo = {
  get applied() { return applied; },
  get rows() { return rows.length; },
  get units() { return [...units.values()].filter((u) => u.hex).map((u) => ({ id: u.id, side: u.side, hex: u.hex })); },
  seek: seekTo,
  debug: () => map.debug(),
  map,
  marks: () => marks.map((m) => ({ kind: m.kind, hex: m.hex, born: Math.round(m.born) })),
  pause: () => setPlaying(false),
  speed: (s) => { speed = s; },
};

buildSpeedButtons();
loadStats();
loadLearned();
seekTo(0);
setPlaying(true);
requestAnimationFrame((now) => {
  lastFrame = now;
  tick(now);
});
