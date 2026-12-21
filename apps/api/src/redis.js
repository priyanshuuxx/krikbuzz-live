import crypto from 'node:crypto';
import { createClient } from 'redis';

export class RedisInfrastructure {
  constructor(url = process.env.REDIS_URL) { this.enabled = Boolean(url); this.url = url; this.id = crypto.randomUUID(); this.publisher = null; this.subscriber = null; this.onMessage = null; }
  async init(onMessage) { if (!this.enabled) return; this.onMessage = onMessage; this.publisher = createClient({ url: this.url }); this.subscriber = this.publisher.duplicate(); this.publisher.on('error', (e) => console.error('redis publisher error', e.message)); this.subscriber.on('error', (e) => console.error('redis subscriber error', e.message)); await Promise.all([this.publisher.connect(), this.subscriber.connect()]); await this.subscriber.subscribe('krikbuzz:events', (raw) => { try { const message = JSON.parse(raw); if (message.origin !== this.id) this.onMessage(message); } catch { /* malformed pub/sub payload is ignored */ } }); }
  async publish(message) { if (!this.publisher?.isReady) return false; await this.publisher.publish('krikbuzz:events', JSON.stringify({ ...message, origin: this.id })); return true; }
  async acquireSimulatorLease() { if (!this.publisher?.isReady) return this.enabled ? false : true; try { const key = 'krikbuzz:simulator:demo'; const current = await this.publisher.get(key); if (current === this.id) { await this.publisher.pExpire(key, 3400); return true; } const result = await this.publisher.set(key, this.id, { NX: true, PX: 3400 }); return result === 'OK'; } catch (error) { console.error('redis lease unavailable', error.message); return false; } }
  async rateLimit(key, limit, windowSeconds) { if (!this.publisher?.isReady) return null; try { const count = await this.publisher.incr(key); if (count === 1) await this.publisher.expire(key, windowSeconds); return { count, allowed: count <= limit }; } catch (error) { console.error('redis rate limiter unavailable', error.message); return null; } }
  async close() { await Promise.all([this.publisher?.quit(), this.subscriber?.quit()].filter(Boolean)); }
}
