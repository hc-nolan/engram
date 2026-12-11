/**
 * Types for `commentary.js`, which stays plain JavaScript so the page needs no
 * build step. Only the tests import it.
 */

import type { Control, Goal, Week } from './story.js';

export interface ObjectiveChange {
  name: string;
  from: string | null;
  to: string | null;
  contested: boolean;
}

export interface Broadcast {
  turn: number;
  headline: string;
  lines: string[];
  change: ObjectiveChange[];
}

export interface Commentator {
  weeks: Broadcast[];
  forWeek(turn: number): Broadcast | null;
}

export function createCommentator(story: { weeks: Week[]; opening?: Control }): Commentator;
export function objectiveChanges(before: Control, after: Control): ObjectiveChange[];
export function longestStandingGoal(week: Week, side: string): Goal | null;
export function ordinal(n: number): string;
