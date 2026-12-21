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
CREATE TABLE IF NOT EXISTS simulator_leases (lease_key TEXT PRIMARY KEY, owner_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL);
`;

export class PostgresPersistence {
  constructor(connectionString = process.env.DATABASE_URL) {
    this.enabled = Boolean(connectionString);
    this.pool = this.enabled ? new Pool({ connectionString, max: Number(process.env.PG_POOL_SIZE || 10), connectionTimeoutMillis: 5000 }) : null;
  }
  async init() { if (this.enabled) await this.pool.query(schema); }
  async hydrate(state) {
    if (!this.enabled) return;
    const matchResult = await this.pool.query('SELECT * FROM matches WHERE id = $1', ['demo']);
    if (!matchResult.rowCount) return;
    const row = matchResult.rows[0]; const match = state.matches.demo;
    Object.assign(match, { cycle: row.cycle, innings: row.innings, seq: Number(row.seq), score: row.score, teams: row.teams, status: row.status, updatedAt: row.updated_at.toISOString() });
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
  async saveMatch(match) { if (!this.enabled) return; await this.pool.query('INSERT INTO matches(id,title,status,simulated,cycle,innings,seq,score,teams,target,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO UPDATE SET cycle=EXCLUDED.cycle, innings=EXCLUDED.innings, seq=EXCLUDED.seq, score=EXCLUDED.score, teams=EXCLUDED.teams, target=EXCLUDED.target, updated_at=EXCLUDED.updated_at', [match.id, match.title, match.status, match.simulated, match.cycle, match.innings, match.seq, JSON.stringify(match.score), JSON.stringify(match.teams), match.target, match.updatedAt]); }
  async saveBall(match, ball) { if (!this.enabled) return; const client = await this.pool.connect(); try { await client.query('BEGIN'); await client.query('INSERT INTO matches(id,title,status,simulated,cycle,innings,seq,score,teams,target,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO UPDATE SET cycle=EXCLUDED.cycle, innings=EXCLUDED.innings, seq=EXCLUDED.seq, score=EXCLUDED.score, updated_at=EXCLUDED.updated_at', [match.id, match.title, match.status, match.simulated, match.cycle, match.innings, match.seq, JSON.stringify(match.score), JSON.stringify(match.teams), match.target, match.updatedAt]); await client.query('INSERT INTO ball_events(match_id,seq,cycle,innings,over_number,delivery_number,event,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING', [match.id, ball.seq, ball.cycle, ball.innings, ball.over, ball.delivery, JSON.stringify(ball), ball.timestamp]); await client.query('INSERT INTO outbox_events(id,match_id,seq,event_type,payload,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [`${match.id}:${ball.seq}`, match.id, ball.seq, 'ball', JSON.stringify(ball), ball.timestamp]); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); } }
  async savePrediction(matchId, prediction) { if (!this.enabled) return; await this.pool.query('INSERT INTO predictions(id,match_id,user_id,cycle,innings,over_number,bucket,points,settled,actual_bucket,created_at,settled_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING', [prediction.id, matchId, prediction.userId, prediction.cycle, prediction.innings, prediction.over, prediction.bucket, prediction.points, prediction.settled, prediction.actual || null, prediction.createdAt, prediction.settledAt || null]); }
  async settlePredictions(matchId, predictions) { if (!this.enabled || !predictions.length) return; const client = await this.pool.connect(); try { await client.query('BEGIN'); for (const p of predictions) await client.query('UPDATE predictions SET points=$1,settled=$2,actual_bucket=$3,settled_at=$4 WHERE id=$5 AND settled=false', [p.points, p.settled, p.actual, p.settledAt, p.id]); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); } }
  async saveChat(matchId, message) { if (!this.enabled) return; await this.pool.query('INSERT INTO chat_messages(id,match_id,user_id,name,text,created_at) VALUES($1,$2,$3,$4,$5,$6)', [message.id, matchId, message.userId, message.name, message.text, message.createdAt]); }
  async saveCommentary(matchId, item) { if (!this.enabled) return; await this.pool.query('INSERT INTO commentary(match_id,seq,text,generated,provider,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(match_id,seq) DO UPDATE SET text=EXCLUDED.text,generated=EXCLUDED.generated,provider=EXCLUDED.provider', [matchId, item.seq, item.text, item.generated, item.provider || null, item.createdAt]); }
  async saveSummary(summary) { if (!this.enabled) return; await this.pool.query('INSERT INTO innings_summaries(id,match_id,cycle,innings,highlights,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(match_id,cycle,innings) DO NOTHING', [summary.id, summary.matchId, summary.cycle, summary.innings, JSON.stringify(summary.highlights), summary.createdAt]); }
  async saveSubscription(subscription) { if (!this.enabled) return; await this.pool.query('INSERT INTO push_subscriptions(id,user_id,endpoint,subscription,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(endpoint) DO UPDATE SET user_id=EXCLUDED.user_id,subscription=EXCLUDED.subscription', [subscription.id, subscription.userId, subscription.subscription.endpoint, JSON.stringify(subscription.subscription), subscription.createdAt]); }
  async removeSubscription(endpoint) { if (this.enabled) await this.pool.query('DELETE FROM push_subscriptions WHERE endpoint=$1', [endpoint]); }
  async close() { if (this.pool) await this.pool.end(); }
}
