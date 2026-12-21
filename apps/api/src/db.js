import pg from 'pg';

const { Pool } = pg;

const schema = `
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('fan','admin')), created_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL, simulated BOOLEAN NOT NULL DEFAULT TRUE, cycle INTEGER NOT NULL DEFAULT 1, innings INTEGER NOT NULL DEFAULT 1, seq BIGINT NOT NULL DEFAULT 0, score JSONB NOT NULL, teams JSONB NOT NULL, target INTEGER, updated_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS ball_events (match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, seq BIGINT NOT NULL, cycle INTEGER NOT NULL, innings INTEGER NOT NULL, over_number INTEGER NOT NULL, delivery_number INTEGER NOT NULL, event JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL, PRIMARY KEY (match_id, seq));
CREATE INDEX IF NOT EXISTS ball_events_replay_idx ON ball_events(match_id, seq);
CREATE TABLE IF NOT EXISTS predictions (id TEXT PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, cycle INTEGER NOT NULL, innings INTEGER NOT NULL, over_number INTEGER NOT NULL, bucket TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0, settled BOOLEAN NOT NULL DEFAULT FALSE, actual_bucket TEXT, created_at TIMESTAMPTZ NOT NULL, settled_at TIMESTAMPTZ, UNIQUE(match_id, user_id, cycle, innings, over_number));
CREATE TABLE IF NOT EXISTS chat_messages (id TEXT PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, text TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL);
CREATE INDEX IF NOT EXISTS chat_messages_idx ON chat_messages(match_id, created_at DESC);
CREATE TABLE IF NOT EXISTS commentary (match_id TEXT NOT NULL, seq BIGINT NOT NULL, text TEXT NOT NULL, generated BOOLEAN NOT NULL DEFAULT FALSE, provider TEXT, created_at TIMESTAMPTZ NOT NULL, PRIMARY KEY(match_id, seq));
CREATE TABLE IF NOT EXISTS innings_summaries (id TEXT PRIMARY KEY, match_id TEXT NOT NULL, cycle INTEGER NOT NULL, innings INTEGER NOT NULL, highlights JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL, UNIQUE(match_id, cycle, innings));
CREATE TABLE IF NOT EXISTS push_subscriptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT UNIQUE NOT NULL, subscription JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS outbox_events (id TEXT PRIMARY KEY, match_id TEXT NOT NULL, seq BIGINT NOT NULL, event_type TEXT NOT NULL, payload JSONB NOT NULL, published_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL);
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS lease_owner TEXT;
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS simulator_leases (lease_key TEXT PRIMARY KEY, owner_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL);
ALTER TABLE innings_summaries ADD COLUMN IF NOT EXISTS generated BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE innings_summaries ADD COLUMN IF NOT EXISTS source_seq BIGINT;
CREATE INDEX IF NOT EXISTS ball_events_over_idx ON ball_events(match_id, cycle, innings, over_number);
`;

export class PostgresPersistence {
  constructor(connectionString = process.env.DATABASE_URL) {
    this.enabled = Boolean(connectionString);
    this.pool = this.enabled ? new Pool({ connectionString, max: Number(process.env.PG_POOL_SIZE || 10), connectionTimeoutMillis: 5000 }) : null;
    this.pool?.on('error', (error) => console.error('postgres pool error', error.message));
  }
  async init() { if (this.enabled) await this.pool.query(schema); }
  async hydrate(state) {
    if (!this.enabled) return;
    const matchResult = await this.pool.query('SELECT * FROM matches WHERE id = $1', ['demo']);
    if (!matchResult.rowCount) return;
    const row = matchResult.rows[0]; const match = state.matches.demo;
    Object.assign(match, { cycle: row.cycle, innings: row.innings, seq: Number(row.seq), target: row.target, score: row.score, teams: row.teams, status: row.status, updatedAt: row.updated_at.toISOString() });
    const [balls, predictions, chat, commentary, users, subscriptions] = await Promise.all([
      this.pool.query('SELECT event FROM ball_events WHERE match_id = $1 ORDER BY seq', ['demo']),
      this.pool.query('SELECT * FROM predictions WHERE match_id = $1 ORDER BY created_at', ['demo']),
      this.pool.query('SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT 200', ['demo']),
      this.pool.query('SELECT * FROM commentary WHERE match_id = $1 ORDER BY seq', ['demo']),
      this.pool.query('SELECT * FROM users ORDER BY created_at'),
      this.pool.query('SELECT * FROM push_subscriptions')
    ]);
    match.balls = balls.rows.map((x) => x.event); match.predictions = predictions.rows.map((x) => ({ id: x.id, userId: x.user_id, cycle: x.cycle, innings: x.innings, over: x.over_number, bucket: x.bucket, points: x.points, settled: x.settled, actual: x.actual_bucket, createdAt: x.created_at.toISOString(), settledAt: x.settled_at?.toISOString() })); match.chat = chat.rows.reverse().map((x) => ({ id: x.id, userId: x.user_id, name: x.name, text: x.text, createdAt: x.created_at.toISOString() })); match.commentary = commentary.rows.map((x) => ({ seq: Number(x.seq), text: x.text, generated: x.generated, provider: x.provider, createdAt: x.created_at.toISOString() })); state.users = users.rows.map((x) => ({ id: x.id, email: x.email, passwordHash: x.password_hash, name: x.name, role: x.role, createdAt: x.created_at.toISOString() })); state.pushSubscriptions = subscriptions.rows.map((x) => ({ id: x.id, userId: x.user_id, subscription: x.subscription, createdAt: x.created_at.toISOString() }));
  }
  async saveUser(user) { if (!this.enabled) return; await this.pool.query('INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING', [user.id, user.email, user.passwordHash, user.name, user.role, user.createdAt]); }
  async saveMatch(match) { if (!this.enabled) return; await this.pool.query('INSERT INTO matches(id,title,status,simulated,cycle,innings,seq,score,teams,target,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING', [match.id, match.title, match.status, match.simulated, match.cycle, match.innings, match.seq, JSON.stringify(match.score), JSON.stringify(match.teams), match.target, match.updatedAt]); }
  async transaction(action) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async saveBall(match, ball, { fallback, settle, summary } = {}) {
    if (!this.enabled) return true;
    return this.transaction(async (client) => {
      const { rows: [previous] } = await client.query('SELECT seq FROM matches WHERE id=$1 FOR UPDATE', [match.id]);
      if (!previous || Number(previous.seq) !== ball.seq - 1) return false;
      await client.query(`INSERT INTO ball_events(match_id,seq,cycle,innings,over_number,delivery_number,event,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [match.id, ball.seq, ball.cycle, ball.innings, ball.over, ball.delivery, JSON.stringify(ball), ball.timestamp]);
      await client.query('UPDATE matches SET cycle=$2,innings=$3,seq=$4,score=$5,target=$6,updated_at=$7 WHERE id=$1',
        [match.id, match.cycle, match.innings, ball.seq, JSON.stringify(match.score), match.target, match.updatedAt]);
      await client.query(`INSERT INTO outbox_events(id,match_id,seq,event_type,payload,created_at)
        VALUES($1,$2,$3,'ball',$4,$5)`, [`${match.id}:${ball.seq}`, match.id, ball.seq, JSON.stringify(ball), ball.timestamp]);
      if (fallback) await this.saveCommentary(match.id, fallback, client);
      if (summary) await this.saveSummary(summary, client);
      if (settle) await client.query(`UPDATE predictions SET points=CASE WHEN bucket=$5 THEN 10
          WHEN abs(array_position(ARRAY['0-5','6-10','11+'],bucket)-array_position(ARRAY['0-5','6-10','11+'],$5))=1 THEN 3 ELSE 0 END,
        settled=true, actual_bucket=$5, settled_at=$6
        WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over_number=$4 AND settled=false`,
      [match.id, ball.cycle, ball.innings, ball.over, settle.actual, ball.timestamp]);
      return true;
    });
  }

  async readBalls(matchId, since, limit = 1000) {
    const { rows } = await this.pool.query(
      'SELECT event FROM ball_events WHERE match_id=$1 AND seq>$2 ORDER BY seq LIMIT $3', [matchId, since, limit]);
    return rows.map(({ event }) => event);
  }

  async readMatchState(matchId) {
    const { rows: [row] } = await this.pool.query(
      'SELECT cycle, innings, seq, score, target, updated_at FROM matches WHERE id=$1', [matchId]);
    return row && { cycle: row.cycle, innings: row.innings, seq: Number(row.seq),
      score: row.score, target: row.target, updatedAt: row.updated_at.toISOString() };
  }

  async findUser(field, value) {
    const column = field === 'id' ? 'id' : 'email';
    const { rows: [row] } = await this.pool.query(`SELECT * FROM users WHERE ${column}=$1`, [value]);
    return row && { id: row.id, email: row.email, name: row.name, role: row.role,
      passwordHash: row.password_hash, createdAt: row.created_at.toISOString() };
  }

  async readLeaderboard(matchId) {
    const { rows } = await this.pool.query(`SELECT users.id AS "userId", users.name, SUM(points)::int AS points
      FROM predictions JOIN users ON users.id=predictions.user_id
      WHERE match_id=$1 AND settled GROUP BY users.id ORDER BY points DESC, users.name, users.id`, [matchId]);
    return rows;
  }

  async readSummaries(matchId) {
    const { rows } = await this.pool.query(`SELECT id, match_id AS "matchId", cycle, innings, highlights,
      generated, source_seq::float8 AS "sourceSeq", created_at AS "createdAt" FROM innings_summaries
      WHERE match_id=$1 ORDER BY cycle DESC, innings DESC LIMIT 10`, [matchId]);
    return rows.reverse();
  }

  async readCommentary(matchId) {
    const { rows } = await this.pool.query(`SELECT seq::float8 AS seq, text, generated, provider
      FROM commentary WHERE match_id=$1 ORDER BY seq DESC LIMIT 32`, [matchId]);
    return rows;
  }

  async readPredictions(matchId, userId) {
    const { rows } = await this.pool.query(`SELECT cycle, innings, over_number AS over, bucket, points, settled,
      actual_bucket AS actual FROM predictions WHERE match_id=$1 AND user_id=$2 ORDER BY created_at DESC`, [matchId, userId]);
    return rows;
  }

  async readChat(matchId) {
    const { rows } = await this.pool.query(`SELECT id, user_id AS "userId", name, text, created_at AS "createdAt"
      FROM chat_messages WHERE match_id=$1 ORDER BY created_at DESC, id DESC LIMIT 100`, [matchId]);
    return rows.reverse();
  }
  async savePrediction(matchId, prediction) {
    if (!this.enabled) return 'inserted';
    return this.transaction(async (client) => {
      const { rows: [match] } = await client.query('SELECT cycle,innings,score FROM matches WHERE id=$1 FOR UPDATE', [matchId]);
      if (match.cycle !== prediction.cycle || match.innings !== prediction.innings ||
          prediction.over < match.score.over || prediction.over > match.score.over + 1) return 'locked';
      const started = await client.query(`SELECT 1 FROM ball_events WHERE match_id=$1 AND cycle=$2
        AND innings=$3 AND over_number=$4 LIMIT 1`, [matchId, prediction.cycle, prediction.innings, prediction.over]);
      if (started.rowCount) return 'locked';
      const result = await client.query(`INSERT INTO predictions(id,match_id,user_id,cycle,innings,over_number,bucket,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
      [prediction.id, matchId, prediction.userId, prediction.cycle, prediction.innings, prediction.over,
        prediction.bucket, prediction.createdAt]);
      return result.rowCount ? 'inserted' : 'duplicate';
    });
  }
  async saveChat(matchId, message) { if (!this.enabled) return; await this.pool.query('INSERT INTO chat_messages(id,match_id,user_id,name,text,created_at) VALUES($1,$2,$3,$4,$5,$6)', [message.id, matchId, message.userId, message.name, message.text, message.createdAt]); }
  async saveCommentary(matchId, item, client = this.pool) { if (!this.enabled) return; await client.query('INSERT INTO commentary(match_id,seq,text,generated,provider,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(match_id,seq) DO UPDATE SET text=EXCLUDED.text,generated=EXCLUDED.generated,provider=EXCLUDED.provider', [matchId, item.seq, item.text, item.generated, item.provider || null, item.createdAt]); }
  async saveSummary(summary, client = this.pool) {
    if (!this.enabled) return;
    await client.query(`INSERT INTO innings_summaries(id,match_id,cycle,innings,highlights,created_at,generated,source_seq)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(match_id,cycle,innings)
      DO UPDATE SET highlights=EXCLUDED.highlights, generated=true, source_seq=EXCLUDED.source_seq
      WHERE EXCLUDED.generated`,
    [summary.id, summary.matchId, summary.cycle, summary.innings, JSON.stringify(summary.highlights),
      summary.createdAt, Boolean(summary.generated), summary.sourceSeq]);
  }
  async claimOutbox(owner, limit = 50) { if (!this.enabled) return []; const client = await this.pool.connect(); try { await client.query('BEGIN'); const rows = await client.query('SELECT id,event_type,payload FROM outbox_events WHERE published_at IS NULL AND (lease_until IS NULL OR lease_until < NOW()) ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED', [limit]); const ids = rows.rows.map((row) => row.id); if (ids.length) await client.query('UPDATE outbox_events SET lease_owner=$1,lease_until=NOW()+INTERVAL \'10 seconds\' WHERE id = ANY($2::text[])', [owner, ids]); await client.query('COMMIT'); return rows.rows; } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); } }
  async markOutboxPublished(id, owner) { if (this.enabled) await this.pool.query('UPDATE outbox_events SET published_at=NOW(),lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2', [id, owner]); }
  async markDirectPublish(id) {
    await this.pool.query('UPDATE outbox_events SET published_at=NOW() WHERE id=$1 AND lease_owner IS NULL AND published_at IS NULL', [id]);
  }
  async releaseOutbox(id, owner) { if (this.enabled) await this.pool.query('UPDATE outbox_events SET lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2', [id, owner]); }
  async saveSubscription(subscription) { if (!this.enabled) return; await this.pool.query('INSERT INTO push_subscriptions(id,user_id,endpoint,subscription,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(endpoint) DO UPDATE SET user_id=EXCLUDED.user_id,subscription=EXCLUDED.subscription', [subscription.id, subscription.userId, subscription.subscription.endpoint, JSON.stringify(subscription.subscription), subscription.createdAt]); }
  async removeSubscription(endpoint, userId = null) {
    if (this.enabled) await this.pool.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND ($2::text IS NULL OR user_id=$2)', [endpoint, userId]);
  }
  async close() { if (this.pool) await this.pool.end(); }
}
