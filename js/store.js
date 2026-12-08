// Progress (in-flight answers, timer start) and finished attempts.
// Uses the artifact db under data/users/<uid>/ (private to the viewer); falls back
// to localStorage when db is unavailable (e.g. outside claude.ai).
import { getCap } from './runtime.js';

let ctxPromise;
function ctx() {
  ctxPromise ??= (async () => {
    const [db, user] = await Promise.all([getCap('db'), getCap('user')]);
    if (!db || !user) return null;
    try {
      const uid = await Promise.race([
        user.id(),
        new Promise((r) => setTimeout(() => r(null), 3000)),
      ]);
      return uid ? { db, base: `users/${uid}` } : null;
    } catch {
      return null;
    }
  })();
  return ctxPromise;
}

const LS = 'cils-c1:';
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(LS + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch { /* storage blocked */ } },
  del(k) { try { localStorage.removeItem(LS + k); } catch { /* storage blocked */ } },
  keys(prefix) {
    try { return Object.keys(localStorage).filter((k) => k.startsWith(LS + prefix)).map((k) => k.slice(LS.length)); } catch { return []; }
  },
};

const pending = new Map();
/** Debounced per key so rapid typing makes one write. Always mirrors to localStorage with a timestamp. */
export function saveProgress(key, state) {
  ls.set(`progress/${key}`, { data: state, at: Date.now() });
  clearTimeout(pending.get(key));
  pending.set(key, setTimeout(async () => {
    pending.delete(key);
    const c = await ctx();
    if (!c) return;
    try { await c.db.doc(`${c.base}/progress/${key}`).set({ json: JSON.stringify(state), at: Date.now() }); } catch { /* keep local copy */ }
  }, 800));
}

export async function loadProgress(key) {
  const localRec = ls.get(`progress/${key}`);
  // backward-compat: old format stored the state object directly (no { data, at } wrapper)
  const local = localRec?.data !== undefined ? localRec.data : localRec;
  const localAt = localRec?.at ?? 0;
  const c = await ctx();
  if (!c) return local;
  try {
    const snap = await c.db.doc(`${c.base}/progress/${key}`).get();
    if (snap.exists) {
      const dbAt = snap.data().at ?? 0;
      // Prefer whichever copy is newer; avoids a debounce gap rolling back recent keystrokes.
      if (dbAt >= localAt) return JSON.parse(snap.data().json);
    }
  } catch { /* fall back */ }
  return local;
}

export async function clearProgress(key) {
  clearTimeout(pending.get(key));
  pending.delete(key);
  ls.del(`progress/${key}`);
  const c = await ctx();
  if (!c) return;
  try { await c.db.doc(`${c.base}/progress/${key}`).delete(); } catch { /* ignore */ }
}

/** attempt: {sessionId, mode, startedAt, finishedAt, sections:{key:{raw,scaled,passed,answers,feedback?}}} */
export async function saveAttempt(attempt) {
  const id = attempt.id ?? `${attempt.finishedAt ?? Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const doc = { ...attempt, id };
  ls.set(`attempts/${id}`, doc);
  const c = await ctx();
  if (c) {
    try { await c.db.doc(`${c.base}/attempts/${id}`).set({ json: JSON.stringify(doc), finishedAt: doc.finishedAt ?? Date.now() }); } catch { /* local copy kept */ }
  }
  return id;
}

export async function listAttempts() {
  const byId = new Map(ls.keys('attempts/').map((k) => [k.slice('attempts/'.length), ls.get(k)]));
  const c = await ctx();
  if (c) {
    try {
      const snap = await c.db.collection(`${c.base}/attempts`).get();
      snap.docs.forEach((d) => { try { byId.set(d.id, JSON.parse(d.data().json)); } catch { /* skip bad row */ } });
    } catch { /* local only */ }
  }
  return [...byId.values()].filter(Boolean).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
}

export async function getAttempt(id) {
  return (await listAttempts()).find((a) => a.id === id) ?? null;
}
