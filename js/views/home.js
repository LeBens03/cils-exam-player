import { h, SECTION_LABEL, fmtPts } from '../dom.js';
import { SECTION_KEYS } from '../schema.js';
import { PASS_MARK } from '../scoring.js';
import { listAttempts } from '../store.js';

const SECTION_HINT = {
  ascolto: 'Audio originale',
  lettura: 'Testi e domande',
  strutture: 'Grammatica e lessico',
  scritta: 'Correzione di Claude',
  orale: 'Esaminatore vocale',
};

function pref(key, val) {
  try {
    if (val === undefined) return localStorage.getItem(`cils-c1:pref:${key}`);
    localStorage.setItem(`cils-c1:pref:${key}`, val);
  } catch { return null; }
  return null;
}

export async function mountHome(root, { index, loadSession }) {
  let current = index.find((s) => s.id === pref('session')) ?? index[0];
  const attempts = await Promise.race([
    listAttempts().catch(() => []),
    new Promise((r) => setTimeout(() => r([]), 4000)),
  ]);

  async function render() {
    const session = await loadSession(current.id);
    const lastBySection = {};
    for (const a of attempts.filter((x) => x.sessionId === current.id)) {
      for (const [k, v] of Object.entries(a.sections ?? {})) lastBySection[k] ??= v;
    }
    root.replaceChildren(
      h('div', { class: 'stack' },
        h('div', { class: 'eyebrow' }, 'Certificazione di Italiano come Lingua Straniera · Livello TRE'),
        h('h1', {}, 'Allenati con le sessioni ufficiali'),
        h('div', { class: 'row' },
          h('label', { for: 'session-pick', class: 'muted' }, 'Sessione'),
          h('select', {
            id: 'session-pick', class: 'session',
            onchange: (e) => { current = index.find((s) => s.id === e.target.value); pref('session', current.id); render(); },
          }, index.map((s) => h('option', { value: s.id, selected: s.id === current.id }, s.label))),
          current.notes ? h('span', { class: 'muted small' }, current.notes) : null)),

      h('section', { class: 'panel sim' },
        h('div', { class: 'stack' },
          h('h2', {}, 'Simulazione completa'),
          h('p', { class: 'small' }, 'Le cinque prove in ordine, con i tempi reali. Vedrai punteggi e correzioni solo alla fine.')),
        h('a', { class: 'btn primary', href: `#sim-${current.id}` }, 'Inizia la simulazione')),

      h('section', { class: 'stack' },
        h('h2', {}, 'Pratica per sezione'),
        h('div', { class: 'tiles' }, SECTION_KEYS.map((k) => {
          const ok = current.complete?.[k] !== false;
          const last = lastBySection[k];
          return h('button', {
            class: 'tile', type: 'button', disabled: !ok,
            onclick: () => { location.hash = `p-${current.id}-${k}`; },
          },
          h('span', { class: 't' }, SECTION_LABEL[k]),
          h('span', { class: 's' }, ok ? `${SECTION_HINT[k]} · ${session.sections[k].timeLimitMin} min` : 'Non disponibile in questa sessione'),
          last ? h('span', { class: `chip ${last.scaled >= PASS_MARK ? 'ok' : 'bad'}` }, h('span', { class: 'num' }, `ultimo ${fmtPts(last.scaled)}/20`)) : null);
        }))),

      historyEl());
  }

  function historyEl() {
    if (!attempts.length) {
      return h('section', { class: 'panel' }, h('h2', {}, 'I tuoi risultati'),
        h('p', { class: 'muted' }, 'Qui compariranno i punteggi delle sezioni e delle simulazioni che completi.'));
    }
    const sims = attempts.filter((a) => a.mode === 'simulazione').slice().reverse();
    return h('section', { class: 'panel' },
      h('h2', {}, 'I tuoi risultati'),
      sims.length > 1 ? chartEl(sims) : null,
      h('div', { class: 'scroll-x' }, h('table', { class: 'hist' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Data'), h('th', {}, 'Sessione'), h('th', {}, 'Tipo'), h('th', { class: 'num' }, 'Punteggio'), h('th', {}, ''))),
        h('tbody', {}, attempts.slice(0, 15).map((a) => {
          const secs = Object.entries(a.sections ?? {});
          const label = a.mode === 'simulazione' ? 'Simulazione' : SECTION_LABEL[secs[0]?.[0]] ?? 'Pratica';
          const total = secs.reduce((s, [, v]) => s + (v.scaled ?? 0), 0);
          const score = a.mode === 'simulazione' ? `${fmtPts(total)}/${secs.length * 20}` : `${fmtPts(secs[0]?.[1]?.scaled)}/20`;
          return h('tr', {},
            h('td', {}, new Date(a.finishedAt ?? a.startedAt).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })),
            h('td', {}, index.find((s) => s.id === a.sessionId)?.label ?? a.sessionId),
            h('td', {}, label),
            h('td', { class: 'num' }, score),
            h('td', {}, a.mode === 'simulazione' ? h('a', { href: `#r-${a.id}` }, 'Dettagli') : null));
        })))));
  }

  // Simulation totals over time (out of 100), inline SVG.
  function chartEl(sims) {
    const W = 600, H = 160, P = { l: 34, r: 12, t: 12, b: 24 };
    const pts = sims.map((a) => Object.values(a.sections ?? {}).reduce((s, v) => s + (v.scaled ?? 0), 0));
    const x = (i) => P.l + (i * (W - P.l - P.r)) / Math.max(1, pts.length - 1);
    const y = (v) => P.t + (1 - v / 100) * (H - P.t - P.b);
    const NS = 'http://www.w3.org/2000/svg';
    const el = (t, a) => { const e = document.createElementNS(NS, t); Object.entries(a).forEach(([k, v]) => e.setAttribute(k, v)); return e; };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Andamento dei punteggi delle simulazioni' });
    [0, 55, 100].forEach((v) => {
      svg.append(el('line', { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-dasharray': v === 55 ? '4 4' : '' }));
      const t = el('text', { x: P.l - 6, y: y(v) + 4, 'text-anchor': 'end', fill: 'var(--muted)', 'font-size': 11, 'font-family': 'var(--font-mono)' });
      t.textContent = v;
      svg.append(t);
    });
    svg.append(el('polyline', { points: pts.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2 }));
    pts.forEach((v, i) => svg.append(el('circle', { cx: x(i), cy: y(v), r: i === pts.length - 1 ? 4.5 : 3, fill: 'var(--accent)' })));
    return h('div', {}, h('p', { class: 'small muted' }, 'Totale delle simulazioni (su 100; linea tratteggiata = 55, cioè 11 per sezione).'), svg);
  }

  await render();
}
