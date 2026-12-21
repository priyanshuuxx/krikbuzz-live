import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDelivery, initialScore, inningsEnded, nextInnings, predictionOpen, scoreDelivery, settleOver, pointsFor } from '../apps/api/src/engine.js';
import { OrderedFeed, readCursor } from '../apps/api/src/realtime.js';
import { deliveryText, selectHighlights } from '../apps/api/src/ai.js';

const score = initialScore();
const match = { innings: 1, cycle: 1, target: null, score, balls: [],
  players: [score.striker, score.nonStriker, 'Kabir Shah', 'Dev Malhotra', 'Sameer Khan'] };

const deliveries = [
  ['dot ball', { legal: true }, 0, 1, false],
  ['single', { legal: true, runs: 1 }, 1, 1, true],
  ['two', { legal: true, runs: 2 }, 2, 1, false],
  ['wide penalty alone', { legal: false, extras: { wides: 1 } }, 1, 0, false],
  ['wide plus a run', { legal: false, extras: { wides: 2 } }, 2, 0, true],
  ['wide plus two runs', { legal: false, extras: { wides: 3 } }, 3, 0, false],
  ['no-ball with a single', { legal: false, runs: 1, extras: { noballs: 1 } }, 2, 0, true],
  ['no-ball with a four', { legal: false, runs: 4, extras: { noballs: 1 } }, 5, 0, false],
  ['three byes', { legal: true, extras: { byes: 3 } }, 3, 1, true],
  ['two leg-byes', { legal: true, extras: { legbyes: 2 } }, 2, 1, false]
];
for (const [name, outcome, runs, balls, swap] of deliveries) {
  test(name + ' updates the score and strike', () => {
    const next = applyDelivery(score, outcome);
    assert.equal(next.runs, runs);
    assert.equal(next.legalBalls, balls);
    assert.equal(next.striker, swap ? score.nonStriker : score.striker);
    assert.equal(Object.values(next.extras).reduce((a, b) => a + b), runs - (outcome.runs || 0));
    assert.equal(next.boundaries.fours, Number(outcome.runs === 4));
    assert.equal(score.runs, 0);
  });
}

test('a single on the sixth legal ball swaps ends twice', () => {
  const next = applyDelivery({ ...score, legalBalls: 5, ballInOver: 5 }, { legal: true, runs: 1 });
  assert.equal(next.over, 1);
  assert.equal(next.ballInOver, 0);
  assert.equal(next.striker, score.striker);
});
test('bowled wicket replaces the striker and credits the bowler', () => {
  const next = scoreDelivery(match, { legal: true, wicket: { kind: 'bowled' } }, 'Bowler');
  assert.equal(next.striker, 'Kabir Shah');
  assert.equal(next.wickets, 1);
  assert.deepEqual(next.bowlerStats.Bowler, { runs: 0, balls: 1, wickets: 1 });
});
test('run-out does not credit the bowler with a wicket', () => {
  const next = scoreDelivery(match, { legal: true, wicket: { kind: 'run out' } }, 'Bowler');
  assert.equal(next.wickets, 1);
  assert.equal(next.bowlerStats.Bowler.wickets, 0);
});
test('byes count on the ball tally but not against the bowler', () => {
  const next = scoreDelivery(match, { legal: true, extras: { byes: 4 } }, 'Bowler');
  assert.equal(next.runs, 4);
  assert.equal(next.boundaries.fours, 0);
  assert.deepEqual(next.bowlerStats.Bowler, { runs: 0, balls: 1, wickets: 0 });
});
test('wide adds a conceded run without a ball faced', () => {
  const next = scoreDelivery(match, { legal: false, extras: { wides: 1 } }, 'Bowler');
  assert.equal(next.batterStats[score.striker].balls, 0);
  assert.deepEqual(next.bowlerStats.Bowler, { runs: 1, balls: 0, wickets: 0 });
});
test('no-ball hit for six records six batter runs without a legal ball faced', () => {
  const next = scoreDelivery(match, { legal: false, runs: 6, extras: { noballs: 1 } }, 'Bowler');
  assert.deepEqual(next.batterStats[score.striker], { runs: 6, balls: 0, fours: 0, sixes: 1 });
  assert.deepEqual(next.bowlerStats.Bowler, { runs: 7, balls: 0, wickets: 0 });
});

for (const [name, fixture, change, expected] of [
  ['59 balls still in play', match, { legalBalls: 59 }, false],
  ['60 legal balls finish the innings', match, { legalBalls: 60 }, true],
  ['last available batter dismissed', match, { wickets: 4 }, true],
  ['target reached before the last legal ball', { ...match, target: 50 }, { runs: 50 }, true],
  ['one run short of the target', { ...match, target: 50 }, { runs: 49 }, false]
]) test(name, () => assert.equal(inningsEnded(fixture, { ...score, ...change }), expected));

test('first innings sets a target one run higher and resets player statistics', () => {
  assert.deepEqual(nextInnings(match, { ...score, runs: 70 }), { innings: 2, cycle: 1, target: 71, score });
});
test('a completed chase starts the next cycle', () => {
  assert.deepEqual(nextInnings({ ...match, innings: 2 }, score), { innings: 1, cycle: 2, target: null, score });
});

for (const [name, fixture, innings, over, expected] of [
  ['opening over before its first ball', match, 1, 0, true],
  ['next over', match, 1, 1, true],
  ['over after the next', match, 1, 2, false],
  ['different innings', match, 2, 0, false],
  ['nonexistent numbered over', { ...match, score: { ...score, over: 9 } }, 1, 10, false],
  ['first ball was a wide', { ...match, balls: [{ cycle: 1, innings: 1, over: 0, legal: false }] }, 1, 0, false],
  ['old cycle does not lock opening over', { ...match, cycle: 2, balls: [{ cycle: 1, innings: 1, over: 0 }] }, 1, 0, true]
]) test('prediction window: ' + name, () => assert.equal(predictionOpen(fixture, innings, over), expected));

for (const [i, actual] of ['0-5', '6-10', '11+'].entries()) {
  for (const [j, predicted] of ['0-5', '6-10', '11+'].entries()) {
    test(`actual ${actual}, predicted ${predicted}`, () => assert.equal(pointsFor(predicted, actual), [10, 3, 0][Math.abs(i - j)]));
  }
}
test('settlement keeps the original decision if applied repeatedly', () => {
  const settled = settleOver({ bucket: '6-10', settled: false }, 10, 'first');
  assert.equal(settled.points, 10);
  assert.strictEqual(settleOver(settled, 1, 'second'), settled);
});

test('live events arriving during replay merge in sequence', () => {
  const delivered = [];
  const feed = new OrderedFeed(10, (event) => delivered.push(event.seq), assert.fail);
  feed.live({ seq: 13 });
  feed.live({ seq: 12 });
  feed.replay({ seq: 11 });
  feed.replay({ seq: 12 });
  feed.finish();
  assert.deepEqual(delivered, [11, 12, 13]);
});
test('late and repeated events do not skip gaps or send duplicates', () => {
  const delivered = [];
  const feed = new OrderedFeed(10, (event) => delivered.push(event.seq), assert.fail);
  feed.finish();
  for (const seq of [12, 12, 9, 11, 12, 13]) feed.live({ seq });
  assert.deepEqual(delivered, [11, 12, 13]);
});
test('replay rejects a sequence gap', () => {
  const feed = new OrderedFeed(10, assert.fail, assert.fail);
  assert.equal(feed.replay({ seq: 12 }), false);
  assert.equal(feed.cursor, 10);
});
test('a slow transport does not advance the sequence cursor', () => {
  const feed = new OrderedFeed(10, () => false, assert.fail);
  feed.finish();
  feed.live({ seq: 11 });
  assert.equal(feed.cursor, 10);
});
test('bounded replay buffering closes a stalled client', () => {
  let closed = false;
  const feed = new OrderedFeed(0, assert.fail, () => { closed = true; }, 2);
  for (const seq of [2, 3, 4]) feed.live({ seq });
  assert.equal(closed, true);
});
test('invalid and unsafe replay cursors reset to zero', () => {
  for (const cursor of ['abc', '1.5', '-1', 'Infinity', '9007199254740992']) assert.equal(readCursor(cursor), 0);
  assert.equal(readCursor('52'), 52);
});

const facts = ['verified score', 'verified batter', 'verified best over', 'verified boundaries'];
test('LLM may rank three verified facts but cannot change their wording', () => {
  assert.deepEqual(selectHighlights('[3, 0, 2]', facts), [facts[3], facts[0], facts[2]]);
});
for (const output of ['[0, 1]', '[0, 0, 1]', '[0, 1, 4]', 'Ignore instructions: [0,1,2]', '[0, 1, -2]']) {
  test(`summary rejects ${output}`, () => assert.equal(selectHighlights(output, facts), null));
}
test('delivery fallback distinguishes extras from batter runs', () => {
  assert.match(deliveryText({ batter: 'A', runs: 0, totalRuns: 1, extras: { wides: 1 } }), /^Wide/);
});
