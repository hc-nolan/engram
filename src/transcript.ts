/**
 * A CNA record as the transcript an importer writes: one row per thing that
 * happened, in order, with the decision or the engine event as its source.
 *
 * This is the one definition of that order. `import-record` writes these rows, so
 * a citation (`session#41`) is an index into this list — which means the page that
 * replays a record has to cut it the same way, or "go to the event" lands on the
 * wrong event. The page is plain JavaScript with no build step, so it carries a
 * mirror (`demo/story.js`, `buildRows`); `test/broadcast.test.ts` holds the two
 * together by comparing them row for row.
 */

import type { EventRow } from './transcripts.ts';

export interface RecordDecision {
  side?: string;
  turn?: number;
  ended_turn?: boolean;
  implicit?: boolean;
  rejected?: { action?: unknown; error?: string; code?: string }[];
}

export interface RecordEvent {
  type: string;
  turn?: number;
  side?: string;
  [key: string]: unknown;
}

export interface RecordFile {
  seed?: number;
  scenario?: string;
  turns?: number;
  winner?: string | null;
  decisions?: RecordDecision[];
  events?: RecordEvent[];
  session?: string;
}

const hex = (value: unknown) =>
  value && typeof value === 'object' ? `${(value as { q?: number }).q},${(value as { r?: number }).r}` : '?';

/** An order in a sentence: what the player was trying to do. */
export function describeAction(action: unknown): string {
  if (!action || typeof action !== 'object') return 'an action';
  const record = action as Record<string, unknown>;
  const type = String(record.type ?? '?');
  const unit = record.unit ?? record.attacker ?? record.squadron;
  const path = Array.isArray(record.path) ? record.path : undefined;
  const target = record.target;
  if (type === 'move' && path) return `move unit ${unit} ${path.map(hex).join('→')}`;
  if (type === 'attack') return `attack unit ${target} with unit ${unit}`;
  if (type === 'airRecon') return `recon ${hex(target)} with squadron ${unit}`;
  if (type === 'bomb') return `bomb ${hex(target)} with squadron ${unit}`;
  return type;
}

/**
 * One engine event as a transcript row. An event this returns `undefined` for is
 * an event the transcript never records — a turn marker is context for the rows
 * around it, not a row of its own — so the set here decides every citation index.
 */
export function renderEvent(event: RecordEvent): Omit<EventRow, 'seq'> | undefined {
  const turn = typeof event.turn === 'number' ? event.turn : null;
  const side = typeof event.side === 'string' ? event.side : null;
  const text = (() => {
    switch (event.type) {
      case 'convoy':
        return `Axis convoy delivered ${event.tons} tons`;
      case 'evaporation':
        return `${event.subject} lost ${event.amount} fuel to evaporation (${event.rate_percent}%)`;
      case 'pasta':
        return `${event.name}: ${event.note}`;
      case 'supply':
        return `${event.name} is ${event.status}`;
      case 'move':
        return `unit ${event.unit} moved ${hex(event.from)}→${hex(event.to)} (${event.mp_spent} mp, ${event.fuel_spent} fuel)`;
      case 'attack':
        return `unit ${event.attacker} attacked ${event.defender} at ${event.odds_numerator}:${event.odds_denominator} → ${event.result} (losses ${event.attacker_losses}/${event.defender_losses})`;
      case 'retreat':
        return `unit ${event.unit} retreated ${hex(event.from)}→${hex(event.to)}`;
      case 'elimination':
        return `${event.name} was destroyed`;
      case 'airRecon':
        return `recon of ${hex(event.target)} revealed ${(event.revealed as unknown[] | undefined)?.length ?? 0} units`;
      case 'bomb':
        return `bombing of ${hex(event.target)} cost ${event.supply_hit} supply${event.intercepted ? ', intercepted' : ''}`;
      case 'airCombat':
        return `air combat: ${event.attacker} vs ${event.defender} (losses ${event.attacker_losses}/${event.defender_losses})`;
      case 'reinforcement':
        return `${event.name} arrived at ${hex(event.hex)}`;
      case 'illegalAction':
        return `illegal action refused: ${event.error}`;
      case 'victory':
        return `${event.side} won`;
      case 'gameOver':
        return 'the game ended';
      default:
        return undefined;
    }
  })();
  if (!text) return undefined;
  return { kind: event.type, turn, side, text };
}

/**
 * The record as transcript rows, in citation order: every refusal and turn-end
 * from the decisions first, then the engine's events.
 *
 * A game's last row (`gameOver`) carries no turn of its own, so the week is
 * carried forward: a page that read the week off that row would call the final
 * frame week 1.
 */
export function transcriptRows(record: RecordFile): EventRow[] {
  const rows: EventRow[] = [];
  let seq = 0;
  let lastTurn: number | null = null;
  const push = (row: Omit<EventRow, 'seq'>) => {
    if (typeof row.turn === 'number') lastTurn = row.turn;
    else row = { ...row, turn: lastTurn };
    rows.push({ seq: seq++, ...row });
  };

  for (const decision of record.decisions ?? []) {
    const side = decision.side ?? '?';
    const turn = decision.turn ?? null;
    for (const rejected of decision.rejected ?? []) {
      push({
        kind: 'refusal',
        turn,
        side,
        text: `${side} tried ${describeAction(rejected.action)} and the rules refused it: ${rejected.error}`,
        ref: rejected.code ?? null,
      });
    }
    if (decision.ended_turn) {
      push({ kind: 'turn', turn, side, text: `${side} ended the turn${decision.implicit ? ' (forced by the engine)' : ''}` });
    }
  }
  for (const event of record.events ?? []) {
    const rendered = renderEvent(event);
    if (rendered) push(rendered);
  }
  return rows;
}
