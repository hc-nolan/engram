/**
 * Types for `story.js`, which stays plain JavaScript so the page needs no build
 * step. Only the tests import it, so this is the contract they check against.
 */

export interface Hex {
  q: number;
  r: number;
}

export interface Control {
  Allied: string[];
  Axis: string[];
  contested: string[];
  unheld: string[];
}

export interface RefusedOrder {
  code: string;
  action?: { type?: string; unit?: number; path?: Hex[]; target?: Hex | number } | null;
  error?: string;
  text: string;
}

export interface WeekSide {
  units: number;
  strength: number;
  inSupply: number;
  outOfSupply: number;
  plans: number;
  moves: number;
  attacks: number;
  passes: number;
  refusals: number;
  refused: RefusedOrder[];
}

export interface Goal {
  unit: number;
  side: string;
  hex: string;
  at: Hex;
  label: string;
  since: number;
  last: number;
  weeksUnchanged: number;
  refused: boolean;
  error?: string;
  name?: string | null;
}

export interface Week {
  turn: number;
  sides: Record<'Allied' | 'Axis', WeekSide>;
  objectives: Control;
  events: { type: string }[];
  convoy: number;
  attacks: { attacker: string | null; defender: string | null; odds: string | null; losses: [number, number] }[];
  losses: { name?: string; side?: string; unit?: number }[];
  outOfSupply: number;
  goals: Goal[];
}

export interface StoryRow {
  seq: number;
  kind: 'refusal' | 'turn' | 'event';
  turn: number | null;
  side: string | null;
  action?: { type?: string; unit?: number; path?: Hex[]; target?: Hex } | null;
  error?: string;
  payload?: { type?: string; [key: string]: unknown };
  implicit?: boolean;
  /** The sentence the ticker shows; already written by `story.js`. */
  text?: string;
  /** An `illegalAction` event that repeats a refusal already in the list. */
  duplicate?: boolean;
}

export interface Story {
  horizon: number;
  /** Objective control on the opening board, so week 1 is not all captures. */
  opening: Control;
  weeks: Week[];
  rows: StoryRow[];
  places: Map<string, string>;
}

export function eventText(event: { type?: string; [key: string]: unknown }): string | null;

export function buildStory(record: unknown, scene: unknown): Story;
export function buildRows(record: unknown, units?: Map<number, { name?: string }>, places?: Map<string, string>): StoryRow[];
export function splitError(error: string): { code: string; detail: string };
export function refusalText(
  refused: { action?: StoryRow['action']; error?: string },
  units: Map<number, { name?: string }>,
  places: Map<string, string>,
): string;
export function placeNames(scene: unknown): Map<string, string>;
export function applyEvent(units: Map<number, Record<string, unknown>>, event: { type?: string }): unknown;
export function objectiveControl(scene: unknown, units: Map<number, Record<string, unknown>>): Control;
export const REFUSAL_REASONS: Record<string, string>;
