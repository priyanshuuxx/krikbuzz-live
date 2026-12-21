export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketFor(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function pointsFor(predicted, actual) {
  if (predicted === actual) return 10;
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return distance === 1 ? 3 : 0;
}

export function nextOutcome(seed) {
  const roll = seed % 20;
  if (roll === 0) return { runs: 0, extras: { wides: 1 }, legal: false, label: 'WD' };
  if (roll === 1) return { runs: 0, extras: { noballs: 1 }, legal: false, label: 'NB' };
  if (roll === 2) return { runs: 0, wicket: { kind: 'bowled', batter: 'Arjun Mehta' }, legal: true, label: 'W' };
  if (roll >= 17) return { runs: 6, legal: true, label: '6' };
  if (roll >= 14) return { runs: 4, legal: true, label: '4' };
  if (roll >= 10) return { runs: 2, legal: true, label: '2' };
  return { runs: roll % 2, legal: true, label: String(roll % 2) };
}

export function applyDelivery(score, outcome, meta = {}) {
  const extras = outcome.extras || {};
  const extraRuns = (extras.wides || 0) + (extras.noballs || 0) + (extras.byes || 0) + (extras.legbyes || 0);
  const batterRuns = outcome.runs || 0;
  const totalRuns = batterRuns + extraRuns;
  const legalBalls = score.legalBalls + (outcome.legal ? 1 : 0);
  const next = {
    ...score,
    runs: score.runs + totalRuns,
    wickets: score.wickets + (outcome.wicket ? 1 : 0),
    legalBalls,
    extras: { ...score.extras, ...Object.fromEntries(Object.entries(extras).map(([key, value]) => [key, (score.extras[key] || 0) + value])) },
    lastBatterRuns: batterRuns,
    boundaries: { fours: score.boundaries.fours + (batterRuns === 4 ? 1 : 0), sixes: score.boundaries.sixes + (batterRuns === 6 ? 1 : 0) }
  };
  next.over = Math.floor(legalBalls / 6);
  next.ballInOver = legalBalls % 6;
  next.striker = meta.striker || score.striker;
  next.nonStriker = meta.nonStriker || score.nonStriker;
  if (outcome.legal && batterRuns % 2 === 1) [next.striker, next.nonStriker] = [next.nonStriker, next.striker];
  if (outcome.legal && next.ballInOver === 0) [next.striker, next.nonStriker] = [next.nonStriker, next.striker];
  return next;
}

export function initialScore() {
  return { runs: 0, wickets: 0, legalBalls: 0, over: 0, ballInOver: 0, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0 }, boundaries: { fours: 0, sixes: 0 }, striker: 'Arjun Mehta', nonStriker: 'Rohan Iyer', lastBatterRuns: 0, batterStats: {}, bowlerStats: {} };
}

export function oversText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}
