// Everything a broadcast can say about one record, derived once.
//
// The rule this file exists to keep: a number on the screen is a number the
// record holds. Positions come from the engine's own move events, supply from
// its supply events, orders from the decisions the players actually submitted —
// so any sentence the commentary writes can be checked against the log. Nothing
// here invents a plan the players never declared: their *intent* is the
// destination of the last order they gave a unit, which is the only standing
// goal the record carries.

const hexKey = (h) => (h ? `${h.q},${h.r}` : null);

/** The engine's error codes, in the words a viewer needs. */
export const REFUSAL_REASONS = {
  InvalidTarget: 'the target hex is already occupied',
  ImpassableHex: 'the route crosses impassable ground',
  NotEnoughMovement: 'it did not have the movement points',
  NotAirUnit: 'that unit is not an air unit',
  EliminatedUnit: 'that unit had already been destroyed',
  PathDiscontinuous: 'the path was not a continuous route',
  UnknownUnit: 'that unit does not exist',
  OutOfSupply: 'the unit was out of supply',
  OutOfWater: 'the unit had no water',
  OutOfFuel: 'the unit was out of fuel',
  OutOfAmmo: 'the unit was out of ammunition',
  NotYourUnit: 'that unit belongs to the other side',
  NotYourTurn: 'it was not that side’s turn',
  UnseenUnit: 'the unit was not visible',
  UnseenTarget: 'the target was not visible',
  GameOver: 'the game was already over',
  UnknownHex: 'that hex is not on the map',
  EmptyPath: 'the order named no destination',
  NotAdjacent: 'the target was not adjacent',
  NotInRange: 'the target was out of range',
  NoMissions: 'the squadron had no missions left',
  AlreadyAttacked: 'that unit had already attacked',
  CannotRetreat: 'it had nowhere to retreat to',
  Engaged: 'the unit was engaged',
};

/** `InvalidTarget: hex is occupied` → code, plus the engine's own numbers. */
export function splitError(error) {
  const text = String(error ?? '');
  const at = text.indexOf(':');
  if (at < 0) return { code: text.trim() || 'Refused', detail: '' };
  return { code: text.slice(0, at).trim(), detail: text.slice(at + 1).trim() };
}

const DESTINATION_VERBS = { attack: 'attack', airRecon: 'recon', bomb: 'bomb' };

function describeOrder(action, units, places) {
  if (!action) return 'an order';
  const unit = action.unit ?? action.attacker ?? action.squadron;
  const name = units.get(unit)?.name;
  const who = unit == null ? 'a unit' : `unit ${unit}${name ? ` (${name})` : ''}`;
  switch (action.type) {
    case 'move': {
      const to = action.path?.[action.path.length - 1];
      return `${who} was ordered to move to ${places.get(hexKey(to)) ?? hexKey(to) ?? 'somewhere'}`;
    }
    case 'attack': {
      const target = units.get(action.target)?.name;
      return `${who} was ordered to attack ${action.target == null ? 'a target' : `unit ${action.target}${target ? ` (${target})` : ''}`}`;
    }
    case 'airRecon':
      return `${who} was ordered to reconnoitre ${places.get(hexKey(action.target)) ?? hexKey(action.target) ?? 'a hex'}`;
    case 'bomb':
      return `${who} was ordered to bomb ${places.get(hexKey(action.target)) ?? hexKey(action.target) ?? 'a hex'}`;
    default: {
      const verb = DESTINATION_VERBS[action.type] ?? String(action.type);
      return `${who} was ordered to ${verb}`;
    }
  }
}

/** One refusal, in a sentence: what was asked for and why the rules said no. */
export function refusalText({ action, error }, units, places) {
  const { code, detail } = splitError(error);
  const reason = REFUSAL_REASONS[code] ?? 'the rules refused it';
  const because = detail && /\d/.test(detail) ? ` (${detail})` : '';
  return `${describeOrder(action, units, places)}; ${reason}${because}`;
}

// ---- places: what a viewer calls a hex ------------------------------------

/** Objective, depot and named-hex labels, so a goal reads as `→ Tobruk`. */
export function placeNames(scene) {
  const names = new Map();
  for (const cell of scene?.map?.hexes ?? []) {
    if (cell.name) names.set(hexKey(cell.hex), cell.name);
  }
  for (const depot of scene?.depots ?? []) {
    if (depot.name) names.set(hexKey(depot.hex), depot.name);
  }
  for (const objective of scene?.objectives ?? []) {
    if (objective.name) names.set(hexKey(objective.hex), objective.name);
  }
  return names;
}

// ---- rows: the timeline the page plays ------------------------------------

/**
 * The transcript the page plays, in the order the importer writes it: refusals
 * and turn-ends from the decisions, then the engine's events.
 *
 * `illegalAction` events are dropped because every one of them is also a
 * rejection on the decision that submitted it — drawing both put each refusal in
 * the feed twice, and made "14 refusals" read as 28.
 */
export function buildRows(record) {
  const rows = [];
  let seq = 0;
  for (const decision of record.decisions ?? []) {
    for (const rejected of decision.rejected ?? []) {
      rows.push({
        seq: seq++,
        kind: 'refusal',
        turn: decision.turn,
        side: decision.side,
        action: rejected.action,
        error: rejected.error,
        payload: rejected,
      });
    }
    if (decision.ended_turn) {
      rows.push({ seq: seq++, kind: 'turn', turn: decision.turn, side: decision.side, implicit: !!decision.implicit });
    }
  }
  for (const event of record.events ?? []) {
    if (event.type === 'illegalAction') continue;
    rows.push({ seq: seq++, kind: 'event', turn: event.turn ?? null, side: event.side ?? null, payload: event });
  }
  return rows;
}

// ---- the state a week leaves behind --------------------------------------

function openUnits(scene) {
  const units = new Map();
  for (const unit of scene?.units ?? []) {
    units.set(unit.id, {
      id: unit.id,
      name: unit.name,
      side: unit.side,
      strength: unit.strength,
      kind: unit.kind,
      hex: unit.hex ?? null,
      supply: 'InSupply',
    });
  }
  return units;
}

/** Apply one engine event to the running state. The page uses the same code for
 *  its animated replay, so a snapshot and the picture on screen cannot disagree. */
export function applyEvent(units, event) {
  switch (event?.type) {
    case 'move':
    case 'retreat': {
      const unit = units.get(event.unit);
      if (unit && event.to) unit.hex = event.to;
      return unit ? { unit, from: event.from ?? null, to: event.to } : null;
    }
    case 'elimination': {
      const unit = units.get(event.unit);
      if (!unit) return null;
      const was = { unit, hex: unit.hex };
      unit.hex = null;
      unit.eliminated = true;
      return was;
    }
    case 'reinforcement': {
      if (event.unit == null || !event.hex) return null;
      const unit = {
        id: event.unit,
        name: event.name ?? '?',
        side: event.side ?? 'Allied',
        strength: event.strength ?? 1,
        kind: event.kind ?? 'Infantry',
        hex: event.hex,
        supply: 'InSupply',
      };
      units.set(unit.id, unit);
      return { unit, hex: event.hex };
    }
    case 'supply': {
      const unit = units.get(event.unit);
      if (unit) unit.supply = event.status;
      return unit ? { unit } : null;
    }
    default:
      return null;
  }
}

const live = (unit) => unit && !unit.eliminated && unit.hex;

/** Objective control, the rule the engine scores with: a live unit on the hex.
 *
 * One deliberate difference: where the engine takes the first occupant it finds
 * (HashMap order, so which side wins a shared hex is a coin toss), the broadcast
 * calls that hex contested. Which side a coin toss picked is not information. */
export function objectiveControl(scene, units) {
  const control = { Allied: [], Axis: [], contested: [], unheld: [] };
  for (const objective of scene?.objectives ?? []) {
    const key = hexKey(objective.hex);
    const here = [...units.values()].filter((unit) => live(unit) && hexKey(unit.hex) === key);
    const name = objective.name ?? key;
    const sides = [...new Set(here.map((unit) => unit.side))];
    if (sides.length === 0) control.unheld.push(name);
    else if (sides.length > 1) control.contested.push(name);
    else control[sides[0]].push(name);
  }
  return control;
}

// ---- orders: what each side is trying to do ------------------------------

/**
 * The goal of a unit is the destination of the last order it was given —
 * accepted or refused, because a refused order is still the intent that was
 * declared, and a plan that repeats for nine weeks is the thing worth seeing.
 * `since` is the week that goal was first ordered, so the map can say
 * "unchanged since week 34".
 */
function goalsByTurn(record, horizon, scene, snapshots) {
  const names = placeNames(scene);
  const goals = new Map();
  const byTurn = new Map();
  for (const decision of record.decisions ?? []) {
    const turn = decision.turn;
    if (turn == null) continue;
    if (!byTurn.has(turn)) byTurn.set(turn, []);
    byTurn.get(turn).push(decision);
  }
  const weeks = [];
  for (let turn = 1; turn <= horizon; turn += 1) {
    const units = snapshots[turn - 1] ?? new Map();
    for (const decision of byTurn.get(turn) ?? []) {
      const orders = [
        ...(decision.accepted ?? []).map((action) => ({ action, refused: false })),
        ...(decision.rejected ?? []).map((rejected) => ({ action: rejected.action, refused: true, error: rejected.error })),
      ];
      for (const { action, refused, error } of orders) {
        if (!action) continue;
        let hex = null;
        if (action.type === 'move') hex = action.path?.[action.path.length - 1] ?? null;
        else if (action.type === 'attack') hex = units.get(action.target)?.hex ?? null;
        else if (action.type === 'airRecon' || action.type === 'bomb') hex = action.target ?? null;
        const unitId = action.unit ?? action.attacker ?? action.squadron;
        if (!hex || unitId == null) continue;
        const key = hexKey(hex);
        const unit = units.get(unitId);
        const previous = goals.get(unitId);
        // A goal that moved to a new hex starts its count again; one that comes
        // back to an old hex has still been re-declared, so it is not "unchanged".
        const since = previous && previous.hex === key && previous.last === turn - 1 ? previous.since : turn;
        goals.set(unitId, {
          unit: unitId,
          side: unit?.side ?? decision.side,
          hex: key,
          at: hex,
          label: names.get(key) ?? key,
          since,
          last: turn,
          refused: !!refused,
          error: refused ? error : undefined,
        });
      }
    }
    weeks.push(
      [...goals.values()]
        .filter((goal) => {
          const unit = units.get(goal.unit);
          return live(unit) && goal.last >= Math.max(1, turn - 24);
        })
        .map((goal) => ({ ...goal, weeksUnchanged: turn - goal.since + 1 })),
    );
  }
  return weeks;
}

// ---- the whole story -----------------------------------------------------

/**
 * One record, cut into weeks. Each week carries the state the broadcast shows:
 * who holds what, strength and supply, what each side ordered, and which goals
 * went unchanged.
 */
export function buildStory(record, scene) {
  const horizon = Math.max(1, record?.turns ?? record?.horizon ?? scene?.horizon ?? 1);
  const places = placeNames(scene);
  const units = openUnits(scene);
  const snapshots = [];
  const byTurn = new Map();
  for (const event of record?.events ?? []) {
    if (event.turn == null) continue;
    if (!byTurn.has(event.turn)) byTurn.set(event.turn, []);
    byTurn.get(event.turn).push(event);
  }

  const weeks = [];
  for (let turn = 1; turn <= horizon; turn += 1) {
    const turnEvents = byTurn.get(turn) ?? [];
    for (const event of turnEvents) applyEvent(units, event);
    snapshots.push(new Map([...units].map(([id, unit]) => [id, { ...unit }])));

    const sides = {};
    for (const side of ['Allied', 'Axis']) {
      const mine = [...units.values()].filter((unit) => live(unit) && unit.side === side);
      const decisions = (record.decisions ?? []).filter((d) => d.turn === turn && d.side === side);
      const refused = decisions.flatMap((d) => d.rejected ?? []);
      sides[side] = {
        units: mine.length,
        strength: mine.reduce((sum, unit) => sum + (unit.strength ?? 0), 0),
        inSupply: mine.filter((unit) => unit.supply === 'inSupply' || unit.supply === 'InSupply').length,
        outOfSupply: mine.filter((unit) => unit.supply === 'outOfSupply' || unit.supply === 'OutOfSupply').length,
        plans: decisions.length,
        moves: decisions.flatMap((d) => d.accepted ?? []).filter((a) => a.type === 'move').length,
        attacks: decisions.flatMap((d) => d.accepted ?? []).filter((a) => a.type === 'attack').length,
        passes: decisions.flatMap((d) => d.accepted ?? []).filter((a) => a.type === 'pass').length,
        refusals: refused.length,
        refused: refused.map((rejected) => ({
          code: splitError(rejected.error).code,
          action: rejected.action,
          error: rejected.error,
          text: refusalText(rejected, units, places),
        })),
      };
    }

    const weekEvents = turnEvents;
    const snapshot = snapshots[snapshots.length - 1];
    const nameOf = (id) => (id == null ? null : snapshot.get(id)?.name ?? `unit ${id}`);
    weeks.push({
      turn,
      sides,
      objectives: objectiveControl(scene, units),
      events: weekEvents,
      convoy: weekEvents.filter((e) => e.type === 'convoy').reduce((sum, e) => sum + (e.tons ?? 0), 0),
      attacks: weekEvents
        .filter((e) => e.type === 'attack')
        .map((e) => ({
          attacker: nameOf(e.attacker),
          defender: nameOf(e.defender),
          odds: e.odds_numerator != null && e.odds_denominator != null ? `${e.odds_numerator}:${e.odds_denominator}` : null,
          losses: [e.attacker_losses ?? 0, e.defender_losses ?? 0],
        })),
      losses: weekEvents.filter((e) => e.type === 'elimination').map((e) => ({ name: e.name, side: e.side, unit: e.unit })),
      outOfSupply:
        weekEvents.filter((e) => e.type === 'supply' && (e.status === 'outOfSupply' || e.status === 'OutOfSupply')).length,
    });
  }

  const goals = goalsByTurn(record, horizon, scene, snapshots);
  for (const week of weeks) {
    week.goals = (goals[week.turn - 1] ?? [])
      .filter((goal) => week.sides[goal.side])
      .map((goal) => ({ ...goal, name: snapshots[week.turn - 1]?.get(goal.unit)?.name ?? null }));
  }

  return { horizon, weeks, rows: buildRows(record), places, scene };
}
