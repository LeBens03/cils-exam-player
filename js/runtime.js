// Thin wrapper over Artifact runtime capabilities. Every getter may resolve null.
const cache = new Map();

export function getCap(name) {
  if (!cache.has(name)) {
    let p;
    if (typeof window !== 'undefined' && window.claude?.use) {
      const cap = window.claude.use(name).catch(() => null);
      const fallback = new Promise((r) => setTimeout(() => r(null), 5000));
      p = Promise.race([cap, fallback]);
    } else {
      p = Promise.resolve(null);
    }
    cache.set(name, p);
  }
  return cache.get(name);
}

export async function has(name) {
  return (await getCap(name)) != null;
}
