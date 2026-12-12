// The belief graph: what the brain worked out, drawn as a picture instead of a
// list of notes.
//
// This used to be `src/inspector.ts` — one HTML string assembled in TypeScript,
// which meant the front end was two stacks: a generated page, and the replay's
// static files. It is a static page now (`graph.html`, wired by `graph-page.js`)
// in the same no-build stack as the replay, and this module is only the drawing.

const COLORS = {
  Fact: '--graph-fact',
  Procedure: '--graph-procedure',
  Doctrine: '--graph-doctrine',
  Episode: '--graph-episode',
  Entity: '--graph-entity',
  Session: '--graph-session',
  Player: '--graph-player',
};

const escapeHtml = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * `host` is the overlay element: an svg, its camera group, a detail pane and the
 * controls. Nothing here reaches outside it.
 */
export function createGraph(host) {
  const svg = host.querySelector('svg');
  const camera = host.querySelector('g');
  // The pane, not the aside: the aside also holds the legend, which a render
  // must not wipe.
  const detail = host.querySelector('.graph-detail-body') ?? host.querySelector('.graph-detail');
  const count = host.querySelector('.graph-count');
  const turns = host.querySelector('input[type="checkbox"]');
  let nodes = [];
  let edges = [];
  let view = { x: 0, y: 0, k: 1 };
  let drag = null;
  let frame = 0;
  let player = '';

  const colour = (label) =>
    getComputedStyle(document.documentElement).getPropertyValue(COLORS[label] || '--graph-muted').trim() || '#888';

  function toWorld(ev) {
    const rect = svg.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left - rect.width / 2) / view.k + view.x,
      y: (ev.clientY - rect.top - rect.height / 2) / view.k + view.y,
    };
  }

  async function load(nextPlayer) {
    if (nextPlayer) player = nextPlayer;
    if (!player) return;
    const focus = turns.checked ? 'all' : 'knowledge';
    const fetchGraph = (which) =>
      fetch(`/v1/${encodeURIComponent(player)}/graph?limit=250&focus=${which}`).then((response) => response.json());
    let data = await fetchGraph(focus);
    // A brain that has not worked anything out yet is not a broken graph. Ask for
    // the turns and say which picture this is, instead of drawing an empty canvas.
    let fellBack = false;
    if ((data.nodes ?? []).length === 0 && !turns.checked) {
      fellBack = true;
      data = await fetchGraph('all');
    }
    nodes = (data.nodes ?? []).map((node, index) => ({
      ...node,
      x: Math.cos(index * 2.399) * 120 + (Math.random() - 0.5) * 40,
      y: Math.sin(index * 2.399) * 120 + (Math.random() - 0.5) * 40,
      vx: 0,
      vy: 0,
    }));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    edges = (data.edges ?? []).filter((edge) => byId.has(edge.source) && byId.has(edge.target));
    const derived = nodes.filter((node) => ['Fact', 'Procedure', 'Doctrine'].includes(node.label)).length;
    // Short enough to stay on the bar's one line: the long version wrapped and
    // pushed the page's own controls onto a second row.
    const worked = derived ? `${derived} worked out` : 'nothing worked out yet, showing the turns';
    count.textContent = `${player} · ${worked} · ${nodes.length} nodes · ${edges.length} edges`;
    render();
    // Let the springs settle, then fit — and again while they are still
    // spreading, because a view fitted at 300ms is stale by 2s.
    for (const delay of [300, 1200, 2800]) setTimeout(fit, delay);
  }

  function render() {
    const ns = 'http://www.w3.org/2000/svg';
    camera.replaceChildren();
    for (const edge of edges) {
      const line = document.createElementNS(ns, 'line');
      line.setAttribute(
        'class',
        'graph-edge' + (edge.type === 'SUPERSEDES' ? ' supersedes' : edge.type === 'FROM' ? ' from' : ''),
      );
      camera.appendChild(line);
      edge.el = line;
    }
    for (const node of nodes) {
      const group = document.createElementNS(ns, 'g');
      group.setAttribute('class', node.closed ? 'graph-node closed' : 'graph-node');
      const circle = document.createElementNS(ns, 'circle');
      circle.setAttribute('r', node.label === 'Fact' || node.label === 'Procedure' ? 6 : 4);
      circle.setAttribute('fill', colour(node.label));
      circle.setAttribute('opacity', node.label === 'Episode' ? 0.45 : 0.95);
      const label = document.createElementNS(ns, 'text');
      label.textContent = (node.text || node.id).slice(0, 34);
      // Hover names a node whose label is hidden at this zoom.
      const title = document.createElementNS(ns, 'title');
      title.textContent = `${node.label}: ${node.text || node.id}`;
      label.setAttribute('dx', 8);
      label.setAttribute('dy', 3);
      // A transparent disc, so a 4px dot is not a 4px target.
      const hit = document.createElementNS(ns, 'circle');
      hit.setAttribute('r', 11);
      hit.setAttribute('fill', 'transparent');
      group.append(hit, circle, label, title);
      // A click is a press and a release in the same place. A `click` listener
      // does not work: the simulation moves every node each frame, so the element
      // under the cursor at release is often the background and the browser never
      // fires one. Track the gesture instead.
      group.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        drag = { node, ...toWorld(ev), moved: false, at: performance.now() };
      });
      camera.appendChild(group);
      node.el = group;
    }
    start();
  }

  function start() {
    if (frame) return;
    frame = requestAnimationFrame(tick);
  }

  function tick() {
    for (let pass = 0; pass < 2; pass += 1) {
      for (const a of nodes) {
        for (const b of nodes) {
          if (a === b) continue;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          // 12px apart is a pile of overlapping labels, so the close-range push
          // is much stronger than the inverse-square one that shapes the rest.
          const d2 = Math.max(36, dx * dx + dy * dy);
          const f = 2400 / d2;
          const push = (dx / Math.sqrt(d2)) * Math.min(2.5, 40 / Math.sqrt(d2)) + dx * f;
          const pushY = (dy / Math.sqrt(d2)) * Math.min(2.5, 40 / Math.sqrt(d2)) + dy * f;
          a.vx += push * 0.05;
          a.vy += pushY * 0.05;
        }
        a.vx -= a.x * 0.0016;
        a.vy -= a.y * 0.0016;
      }
      for (const edge of edges) {
        const a = nodes.find((node) => node.id === edge.source);
        const b = nodes.find((node) => node.id === edge.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.max(1, Math.hypot(dx, dy));
        const f = (d - 70) * 0.01;
        a.vx += (dx / d) * f;
        a.vy += (dy / d) * f;
        b.vx -= (dx / d) * f;
        b.vy -= (dy / d) * f;
      }
      for (const node of nodes) {
        if (drag && drag.node === node) {
          node.x = drag.x;
          node.y = drag.y;
          node.vx = 0;
          node.vy = 0;
          continue;
        }
        // A weak pull toward the middle. Repulsion alone pushes a 250-node store
        // thousands of pixels out, and a graph nobody can see is not a graph.
        node.vx -= node.x * 0.0012;
        node.vy -= node.y * 0.0012;
        node.vx *= 0.85;
        node.vy *= 0.85;
        node.x += node.vx;
        node.y += node.vy;
        // A soft fence: fitting twenty nodes spread over three screens makes every
        // label two pixels tall.
        const radius = Math.hypot(node.x, node.y);
        if (radius > 380) {
          node.x *= 380 / radius;
          node.y *= 380 / radius;
        }
      }
    }
    const rect = svg.getBoundingClientRect();
    camera.setAttribute(
      'transform',
      `translate(${rect.width / 2 + view.x * view.k},${rect.height / 2 + view.y * view.k}) scale(${view.k})`,
    );
    for (const edge of edges) {
      const a = nodes.find((node) => node.id === edge.source);
      const b = nodes.find((node) => node.id === edge.target);
      if (!a || !b) continue;
      edge.el.setAttribute('x1', a.x);
      edge.el.setAttribute('y1', a.y);
      edge.el.setAttribute('x2', b.x);
      edge.el.setAttribute('y2', b.y);
    }
    for (const node of nodes) node.el.setAttribute('transform', `translate(${node.x},${node.y})`);
    // Labels only where they can be read: a hundred overlapping names is a smear,
    // and the graph is a picture of structure before it is an index of text.
    const showLabels = nodes.length <= 60 || view.k >= 1.3;
    camera.classList.toggle('hide-labels', !showLabels);
    if (nodes.length === 0) {
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  function fit() {
    if (nodes.length === 0) return;
    const rect = svg.getBoundingClientRect();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      minX = Math.min(minX, node.x);
      maxX = Math.max(maxX, node.x);
      minY = Math.min(minY, node.y);
      maxY = Math.max(maxY, node.y);
    }
    const spanX = Math.max(80, maxX - minX + 80);
    const spanY = Math.max(80, maxY - minY + 80);
    view.k = Math.min(1.4, Math.max(0.55, Math.min(rect.width / spanX, rect.height / spanY)));
    view.x = -(minX + maxX) / 2;
    view.y = -(minY + maxY) / 2;
  }

  async function show(node) {
    const response = await fetch(`/v1/${encodeURIComponent(player)}/node?id=${encodeURIComponent(node.id)}`);
    const data = await response.json();
    const citations = (data.events ?? []).map((ev) => `#${ev.seq} [${ev.kind}] ${ev.text}`).join('\n');
    const status = data.closed
      ? '<span class="tag" style="border-color:var(--graph-doctrine)">superseded</span>'
      : '';
    detail.innerHTML =
      `<div><span class="tag" style="border-color:${colour(node.label)}">${escapeHtml(node.label)}</span>${status}</div>` +
      `<h3>${escapeHtml(node.text || node.id)}</h3>` +
      `<p class="muted">${escapeHtml(node.id)}</p>` +
      (citations ? `<h4>source events</h4><pre>${escapeHtml(citations)}</pre>` : '<p class="muted">no linked events</p>');
  }

  // ---- camera ----
  svg.addEventListener('pointerdown', (ev) => {
    drag = { pan: true, x: ev.clientX - view.x * view.k, y: ev.clientY - view.y * view.k };
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    if (drag.node) {
      const point = toWorld(ev);
      if (Math.hypot(point.x - drag.x, point.y - drag.y) > 3) drag.moved = true;
      drag.x = point.x;
      drag.y = point.y;
    } else if (drag.pan) {
      view.x = (ev.clientX - drag.x) / view.k;
      view.y = (ev.clientY - drag.y) / view.k;
    }
  });
  svg.addEventListener('pointerup', () => {
    // Select on a press that stayed put: the node is the thing the reader aimed
    // at, even if the simulation has since moved it a pixel.
    if (drag?.node && !drag.moved && performance.now() - drag.at < 800) show(drag.node);
    drag = null;
  });
  svg.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      view.k = Math.min(4, Math.max(0.2, view.k * (ev.deltaY < 0 ? 1.1 : 0.9)));
    },
    { passive: false },
  );
  turns?.addEventListener('change', () => load(player));

  return { load, fit };
}
