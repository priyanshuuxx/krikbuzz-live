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
  if (roll === 2) return { runs: 0, wicket: { kind: 'bowled' }, legal: true, label: 'W' };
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
  next.striker = outcome.wicket ? (meta.incoming || score.striker) : (meta.striker || score.striker);
  next.nonStriker = meta.nonStriker || score.nonStriker;
  const runsCompleted = totalRuns - Number(Boolean(extras.wides || extras.noballs));
  if (runsCompleted % 2 === 1) [next.striker, next.nonStriker] = [next.nonStriker, next.striker];
  if (outcome.legal && next.ballInOver === 0) [next.striker, next.nonStriker] = [next.nonStriker, next.striker];
  return next;
}

export function initialScore() {
  return { runs: 0, wickets: 0, legalBalls: 0, over: 0, ballInOver: 0, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0 }, boundaries: { fours: 0, sixes: 0 }, striker: 'Arjun Mehta', nonStriker: 'Rohan Iyer', lastBatterRuns: 0, batterStats: {}, bowlerStats: {} };
}

export function oversText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export const INNINGS_BALLS = 60;

export function scoreDelivery(match, outcome, bowler) {
  const batter = match.score.striker;
  const extras = outcome.extras || {};
  const incoming = match.players[match.score.wickets + 2];
  const score = applyDelivery(match.score, outcome, { incoming });
  const previousBat = score.batterStats?.[batter] || {};
  const previousBowl = score.bowlerStats?.[bowler] || {};
  score.batterStats = { ...score.batterStats, [batter]: {
    runs: (previousBat.runs || 0) + (outcome.runs || 0),
    balls: (previousBat.balls || 0) + Number(outcome.legal),
    fours: (previousBat.fours || 0) + Number(outcome.runs === 4),
    sixes: (previousBat.sixes || 0) + Number(outcome.runs === 6)
  } };
  score.bowlerStats = { ...score.bowlerStats, [bowler]: {
    runs: (previousBowl.runs || 0) + (outcome.runs || 0) + (extras.wides || 0) + (extras.noballs || 0),
    balls: (previousBowl.balls || 0) + Number(outcome.legal),
    wickets: (previousBowl.wickets || 0) + Number(Boolean(outcome.wicket && outcome.wicket.kind !== 'run out'))
  } };
  return score;
}

export function inningsEnded(match, score) {
  return score.legalBalls >= INNINGS_BALLS ||
    score.wickets >= match.players.length - 1 ||
    (match.target !== null && score.runs >= match.target);
}

export function nextInnings(match, score) {
  return {
    innings: match.innings === 1 ? 2 : 1,
    cycle: match.cycle + Number(match.innings === 2),
    target: match.innings === 1 ? score.runs + 1 : null,
    score: initialScore()
  };
}

export function settleOver(prediction, runs, settledAt) {
  if (prediction.settled) return prediction;
  const actual = bucketFor(runs);
  return { ...prediction, settled: true, actual, points: pointsFor(prediction.bucket, actual), settledAt };
}

export function predictionOpen(match, innings, over) {
  if (innings !== match.innings || over < match.score.over || over > match.score.over + 1 ||
      over >= INNINGS_BALLS / 6) return false;
  return over !== match.score.over || !match.balls.some(
    (ball) => ball.cycle === match.cycle && ball.innings === innings && ball.over === over
  );
}
