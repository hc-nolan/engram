import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCommentator, objectiveChanges, ordinal } from '../demo/commentary.js';
import { buildStory, refusalText } from '../demo/story.js';
import { transcriptRows, type RecordFile } from '../src/transcript.ts';
import { readFileSync } from 'node:fs';

const hex = (q: number, r: number) => ({ q, r });

/** A two-unit, three-week record: enough to pin the derivations down. */
const scene = {
  id: 'test',
  horizon: 3,
  objectives: [
    { hex: hex(1, 0), name: 'Tobruk' },
    { hex: hex(5, 0), name: 'Bardia' },
  ],
  depots: [{ hex: hex(9, 9), name: 'Benghazi', side: 'Axis', capacity: 2 }],
  map: { hexes: [{ hex: hex(1, 0), terrain: 'Desert', site: 'objective', name: 'Tobruk' }] },
  units: [
    { id: 1, name: '7th Armoured', side: 'Allied', strength: 8, kind: 'Armor', hex: hex(1, 0) },
    { id: 2, name: 'Pavia', side: 'Axis', strength: 6, kind: 'Infantry', hex: hex(5, 0) },
  ],
};

const record = {
  scenario: 'test',
  seed: 1,
  horizon: 3,
  turns: 3,
  winner: 'Allied',
  illegal_allied: 1,
  illegal_axis: 0,
  decisions: [
    {
      turn: 1,
      side: 'Allied',
      accepted: [{ type: 'move', unit: 1, path: [hex(1, 0), hex(2, 0)] }],
      rejected: [{ action: { type: 'move', unit: 1, path: [hex(1, 0), hex(5, 0)] }, error: 'NotEnoughMovement: needs 255 CP, has 25' }],
    },
    { turn: 2, side: 'Allied', accepted: [{ type: 'move', unit: 1, path: [hex(2, 0), hex(5, 0)] }], rejected: [] },
    { turn: 3, side: 'Axis', accepted: [{ type: 'move', unit: 2, path: [hex(5, 0), hex(5, 0)] }], rejected: [] },
  ],
  events: [
    { type: 'supply', turn: 1, unit: 1, status: 'inSupply' },
    { type: 'supply', turn: 1, unit: 2, status: 'outOfSupply' },
    { type: 'move', turn: 1, unit: 1, from: hex(1, 0), to: hex(2, 0) },
    // The importer logs a refusal twice: once on the decision, once as an event.
    { type: 'illegalAction', turn: 1, side: 'Allied', error: 'NotEnoughMovement: needs 255 CP, has 25' },
    { type: 'move', turn: 2, unit: 1, from: hex(2, 0), to: hex(5, 0) },
    { type: 'attack', turn: 2, attacker: 1, defender: 2, odds_numerator: 3, odds_denominator: 1, attacker_losses: 0, defender_losses: 1 },
    { type: 'elimination', turn: 3, unit: 2, name: 'Pavia', side: 'Axis' },
  ],
};

test('a refusal is one row, in English, with the engine numbers kept', () => {
  const story = buildStory(record, scene);
  const refusals = story.rows.filter((row) => row.kind === 'refusal');
  // The engine's `illegalAction` event is the same refusal as the decision's
  // rejection. It keeps its row (a citation is an index into this list) but is
  // marked, so the feed draws one and the counts count one.
  assert.equal(refusals.length, 2);
  assert.equal(refusals.filter((row) => row.duplicate).length, 1);
  const text = refusalText({ action: refusals[0].action, error: refusals[0].error }, new Map([[1, { name: '7th Armoured' }]]), story.places);
  assert.match(text, /unit 1 \(7th Armoured\) was ordered to move to Bardia/);
  assert.match(text, /it did not have the movement points \(needs 255 CP, has 25\)/);
});

test('the page cuts a record into the same rows the importer writes', () => {
  // A citation is `session#<seq>`, an index into the importer's rows. If the page
  // drops or adds a row the index moves, and "go to the event" lands elsewhere.
  // `compass-3` is a committed, real record with refusals in it.
  const real = JSON.parse(readFileSync(new URL('../stores/records/compass-3.json', import.meta.url), 'utf8')) as RecordFile;
  const imported = transcriptRows(real);
  const realScene = JSON.parse(readFileSync(new URL('../demo/data/scene.json', import.meta.url), 'utf8'));
  const played = buildStory(real, realScene).rows;
  assert.equal(played.length, imported.length);
  for (const [index, row] of imported.entries()) {
    assert.equal(played[index].seq, index);
    assert.equal(played[index].turn, row.turn, `row ${index}: turn`);
    assert.equal(played[index].side, row.side, `row ${index}: side`);
  }
  // The final row is `gameOver`, which names no turn of its own: it must inherit
  // the last week, or a replay's last frame reads as week 1.
  assert.equal(played.at(-1)?.turn, real.turns);
  // And every duplicated refusal is marked exactly once.
  assert.equal(played.filter((row) => row.duplicate).length, (real.events ?? []).filter((event) => event.type === 'illegalAction').length);
});

test('orders are the standing plan, and a repeated goal says since when', () => {
  const story = buildStory(record, scene);
  const goals = story.weeks.map((week) => week.goals);
  // Week 1: the refused move to 5,0 is the intent that was declared.
  assert.equal(goals[0].length, 1);
  assert.equal(goals[0][0].hex, '5,0');
  assert.equal(goals[0][0].since, 1);
  assert.equal(goals[0][0].refused, true);
  // Week 2: the same goal is re-declared, so it is still week 1's plan.
  assert.equal(goals[1][0].since, 1);
  assert.equal(goals[1][0].weeksUnchanged, 2);
});

test('objective control follows the same rule the engine scores with', () => {
  const story = buildStory(record, scene);
  // Week 1 leaves the Allied unit one hex east of Tobruk, so Tobruk is unheld.
  assert.deepEqual(story.weeks[0].objectives.Allied, []);
  assert.deepEqual(story.weeks[0].objectives.Axis, ['Bardia']);
  assert.deepEqual(story.weeks[0].objectives.unheld, ['Tobruk']);
  // Week 2: both sides stand on Bardia. The engine would award it to whichever
  // unit its map iterator reached first; the broadcast says contested.
  assert.deepEqual(story.weeks[1].objectives.contested, ['Bardia']);
  assert.deepEqual(story.weeks[1].objectives.Allied, []);
  // Week 3: the Axis unit there is destroyed, so the hex is Allied-held.
  assert.deepEqual(story.weeks[2].objectives.Allied, ['Bardia']);
  assert.deepEqual(story.weeks[2].objectives.Axis, []);
});

test('the scoreboard numbers come from the week snapshot', () => {
  const story = buildStory(record, scene);
  assert.equal(story.weeks[0].sides.Allied.strength, 8);
  assert.equal(story.weeks[0].sides.Axis.outOfSupply, 1);
  assert.equal(story.weeks[0].sides.Allied.units, 1);
  // Supplies and units change with the week, not with the animation.
  assert.equal(story.horizon, 3);
});

test('objectives that change hands are named with both sides', () => {
  const story = buildStory(record, scene);
  const changes = objectiveChanges(story.weeks[0].objectives, story.weeks[1].objectives);
  assert.deepEqual(changes, [{ name: 'Bardia', from: 'Axis', to: null, contested: true }]);
  const back = objectiveChanges(story.weeks[1].objectives, story.weeks[2].objectives);
  assert.deepEqual(back, [{ name: 'Bardia', from: null, to: 'Allied', contested: false }]);
});

test('the commentary narrates the week from its numbers', () => {
  const commentator = createCommentator(buildStory(record, scene));
  const first = commentator.weeks[0];
  // Week 1 is measured against the opening board: Bardia was Axis-held before the
  // game started, so it is not a capture. Tobruk, which the Allied unit left, is.
  assert.equal(first.headline, 'Quiet week: 1 plan');
  assert.ok(first.lines.some((line) => line.includes('Tobruk is left unheld — Allied pulled out')));
  assert.ok(first.lines.some((line) => line.includes('re-declare the same goal') === false));
  const second = commentator.weeks[1];
  assert.equal(second.headline, 'Bardia contested');
  assert.ok(second.lines.some((line) => line.includes('Bardia is contested')));
  assert.ok(second.lines.some((line) => line.includes('7th Armoured attacks Pavia at 3:1: losses 0/1')));
  const third = commentator.weeks[2];
  assert.equal(third.headline, 'Allied take Bardia');
  assert.ok(third.lines.some((line) => line.includes('Axis lose Pavia')));
  // Past the end is the last week, not a crash.
  assert.equal(commentator.forWeek(99)?.turn, 3);
});

test('a refusal run reads as one English sentence with its count', () => {
  const commentator = createCommentator(buildStory(record, scene));
  // Week 1's one refusal is a movement-point refusal, not a code.
  const line = commentator.weeks[0].lines.find((entry) => entry.includes('refused'));
  assert.ok(line, 'expected a refusal line');
  assert.match(line, /Allied: 1 order refused — because it did not have the movement points/);
});

test('ordinals read aloud past the teens', () => {
  assert.equal(ordinal(1), 'first');
  assert.equal(ordinal(9), 'ninth');
  assert.equal(ordinal(20), 'twentieth');
  assert.equal(ordinal(21), 'twenty-first');
  assert.equal(ordinal(40), 'fortieth');
  assert.equal(ordinal(101), '101st');
  assert.equal(ordinal(111), '111th');
});
