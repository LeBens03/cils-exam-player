// Wall-clock countdown: remaining time is always derived from `now() - startedAt`,
// so a reloaded page resumes exactly where the real clock is.

export function createTimer({
  startedAt,
  limitSec,
  now = Date.now,
  warnAtSec = 300,
  onTick = () => {},
  onWarn = () => {},
  onExpire = () => {},
}) {
  let handle = null;
  let warned = false;
  let expired = false;

  const remaining = () => Math.max(0, Math.ceil(limitSec - (now() - startedAt) / 1000));

  function check() {
    const r = remaining();
    onTick(r);
    if (!warned && r <= warnAtSec && r > 0) {
      warned = true;
      onWarn();
    }
    if (!expired && r === 0) {
      expired = true;
      stop();
      onExpire();
    }
  }

  function start() {
    if (handle != null || expired) return;
    if (remaining() <= warnAtSec) warned = true; // resumed inside the warning window: don't re-warn
    handle = setInterval(check, 1000);
    check();
  }

  function stop() {
    if (handle != null) clearInterval(handle);
    handle = null;
  }

  return { remaining, start, stop };
}

export function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}
