import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { initialScore } from './engine.js';

const dataDir = path.resolve(process.env.KRIKBUZZ_DATA_DIR || 'data');
const dataFile = path.join(dataDir, 'krikbuzz.json');
const now = () => new Date().toISOString();

function freshState() {
  return {
    users: [], pushSubscriptions: [],
    matches: {
      demo: {
        id: 'demo', title: 'Krikbuzz Invitational', status: 'LIVE', simulated: true, cycle: 1, seq: 0,
        innings: 1, score: initialScore(), target: null, balls: [], predictions: [], chat: [], commentary: [], summaries: [],
        teams: [{ name: 'Mumbai Meteors', short: 'MM' }, { name: 'Delhi Dynamos', short: 'DD' }],
        players: ['Arjun Mehta', 'Rohan Iyer', 'Kabir Shah', 'Dev Malhotra', 'Sameer Khan'],
        createdAt: now(), updatedAt: now()
      }
    }
  };
}

export function loadState() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dataFile)) { const initial = freshState(); fs.writeFileSync(dataFile, JSON.stringify(initial)); return initial; }
  try { return JSON.parse(fs.readFileSync(dataFile, 'utf8')); } catch { return freshState(); }
}

export const state = loadState();
export function persist() {
  if (process.env.DATABASE_URL) return;
  const temporary = `${dataFile}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(temporary, dataFile);
}
export function id() { return crypto.randomUUID(); }
export function publicUser(user) { return { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt }; }
