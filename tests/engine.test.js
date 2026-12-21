import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDelivery, bucketFor, initialScore, oversText, pointsFor } from '../apps/api/src/engine.js';

test('legal balls and overs never use floating point arithmetic', () => {
  let score = initialScore();
  for (let i = 0; i < 5; i += 1) score = applyDelivery(score, { runs: 1, legal: true });
  assert.equal(score.legalBalls, 5); assert.equal(oversText(score.legalBalls), '0.5');
  score = applyDelivery(score, { runs: 0, extras: { wides: 1 }, legal: false });
  assert.equal(score.legalBalls, 5); assert.equal(score.runs, 6);
  score = applyDelivery(score, { runs: 4, legal: true });
  assert.equal(oversText(score.legalBalls), '1.0');
});

test('prediction buckets and adjacent scoring are deterministic', () => {
  assert.equal(bucketFor(5), '0-5'); assert.equal(bucketFor(10), '6-10'); assert.equal(bucketFor(11), '11+');
  assert.equal(pointsFor('6-10', '6-10'), 10); assert.equal(pointsFor('0-5', '6-10'), 3); assert.equal(pointsFor('0-5', '11+'), 0);
});

test('odd legal batter runs rotate strike and a no-ball does not end an over', () => {
  let score = initialScore(); score = applyDelivery(score, { runs: 1, legal: true });
  assert.equal(score.striker, 'Rohan Iyer'); assert.equal(score.nonStriker, 'Arjun Mehta');
  score = applyDelivery(score, { runs: 4, extras: { noballs: 1 }, legal: false });
  assert.equal(score.legalBalls, 1); assert.equal(score.runs, 6);
});
