import crypto from 'node:crypto';
import { createClient } from 'redis';

export class RedisInfrastructure {
  constructor(url = process.env.REDIS_URL) { this.enabled = Boolean(url); this.url = url; this.id = crypto.randomUUID(); this.publisher = null; this.subscriber = null; this.onMessage = null; }
  async init(onMessage) { if (!this.enabled) return; this.onMessage = onMessage; this.publisher = createClient({ url: this.url }); this.subscriber = this.publisher.duplicate(); this.publisher.on('error', (e) => console.error('redis publisher error', e.message)); this.subscriber.on('error', (e) => console.error('redis subscriber error', e.message)); await Promise.all([this.publisher.connect(), this.subscriber.connect()]); await this.subscriber.subscribe('krikbuzz:events', (raw) => { try { const message = JSON.parse(raw); if (message.origin !== this.id) this.onMessage(message); } catch { /* malformed pub/sub payload is ignored */ } }); }
  async publish(message) { if (!this.publisher?.isReady) return false; await this.publisher.publish('krikbuzz:events', JSON.stringify({ ...message, origin: this.id })); return true; }
  async acquireSimulatorLease(ttl = 3400) {
    if (!this.publisher?.isReady) return !this.enabled;
    try {
      return await this.publisher.eval(`
        local owner = redis.call('GET', KEYS[1])
        if not owner or owner == ARGV[1] then
          redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
          return 1
        end
        return 0`, { keys: ['krikbuzz:simulator:demo'], arguments: [this.id, String(ttl)] }) === 1;
    } catch {
      return false;
    }
  }

  async rateLimit(key, limit, windowSeconds) {
    if (!this.publisher?.isReady) return null;
    try {
      const count = await this.publisher.eval(`
        local time = redis.call('TIME')
        local now = time[1] * 1000 + math.floor(time[2] / 1000)
        redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - tonumber(ARGV[2]))
        local count = redis.call('ZCARD', KEYS[1])
        if count >= tonumber(ARGV[1]) then return count + 1 end
        redis.call('ZADD', KEYS[1], now, ARGV[3])
        redis.call('PEXPIRE', KEYS[1], ARGV[2])
        return count + 1`, { keys: [key], arguments: [String(limit), String(windowSeconds * 1000), crypto.randomUUID()] });
      return { count, allowed: count <= limit };
    } catch {
      return null;
    }
  }
  async close() { await Promise.all([this.publisher?.quit(), this.subscriber?.quit()].filter(Boolean)); }
}
