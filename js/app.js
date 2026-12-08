// Router. Hash names are plain (#home, #p-<session>-<section>, #sim-<session>, #r-<attempt>).
import { h, SECTION_LABEL } from './dom.js';
import { mountHome } from './views/home.js';
import { mountObjective } from './views/objective.js';
import { saveAttempt, clearProgress } from './store.js';

const app = document.getElementById('app');
const crumb = document.getElementById('crumb');
const clockSlot = document.getElementById('clock-slot');
const OBJECTIVE = ['ascolto', 'lettura', 'strutture'];

let index = [];
const sessions = new Map();
let active = null;
let routeGen = 0;

export async function loadSession(id) {
  if (!sessions.has(id)) {
    sessions.set(id, fetch(`data/sessions/${id}.json`).then((r) => {
      if (!r.ok) throw new Error(`Sessione ${id} non trovata`);
      return r.json();
    }));
  }
  return sessions.get(id);
}

const setClock = (el) => clockSlot.replaceChildren(...(el ? [el] : []));

function parse(hash) {
  const hsh = hash.replace(/^#/, '');
  let m;
  if ((m = hsh.match(/^p-(\d{4}-\d{2})-(ascolto|lettura|strutture|scritta|orale)$/))) return { view: 'practice', sessionId: m[1], section: m[2] };
  if ((m = hsh.match(/^sim-(\d{4}-\d{2})$/))) return { view: 'sim', sessionId: m[1] };
  if ((m = hsh.match(/^r-([\w-]+)$/))) return { view: 'report', attemptId: m[1] };
  return { view: 'home' };
}

async function practice(route) {
  const session = await loadSession(route.sessionId);
  crumb.textContent = `${session.label} · ${SECTION_LABEL[route.section]}`;
  const progressKey = `pratica-${route.sessionId}-${route.section}`;
  const common = {
    session, sectionKey: route.section, mode: 'pratica', progressKey, setClock,
    onRestart: async () => { await clearProgress(progressKey); route_(); },
  };
  if (OBJECTIVE.includes(route.section)) {
    return mountObjective(app, {
      ...common,
      onSubmit: (r) => saveAttempt({
        sessionId: session.id, mode: 'pratica', startedAt: r.startedAt, finishedAt: r.finishedAt,
        sections: { [route.section]: { raw: r.raw, scaled: r.scaled, passed: r.passed, answers: r.answers } },
      }),
    });
  }
  const mod = await import(route.section === 'scritta' ? './views/writing.js' : './views/oral.js');
  return mod.mount(app, {
    ...common,
    onSubmit: (r) => saveAttempt({
      sessionId: session.id, mode: 'pratica', startedAt: r.startedAt, finishedAt: r.finishedAt,
      sections: { [route.section]: { raw: r.raw, scaled: r.scaled, passed: r.passed, answers: r.answers, feedback: r.feedback } },
    }),
  });
}

async function route_() {
  active?.stop?.();
  active = null;
  setClock(null);
  window.scrollTo(0, 0);
  const route = parse(location.hash);
  const gen = ++routeGen;
  let view = null;
  try {
    if (route.view === 'practice') view = await practice(route);
    else if (route.view === 'sim') view = await (await import('./views/sim.js')).mountSim(app, { sessionId: route.sessionId, loadSession, setClock, crumb });
    else if (route.view === 'report') view = await (await import('./views/report.js')).mountReport(app, { attemptId: route.attemptId, index, loadSession, crumb });
    else {
      crumb.textContent = '';
      view = await mountHome(app, { index, loadSession });
    }
  } catch (e) {
    if (gen !== routeGen) return;
    app.replaceChildren(h('div', { class: 'note bad' }, `Errore: ${e.message ?? e}`), h('a', { class: 'btn', href: '#home' }, 'Torna alla home'));
    return;
  }
  // If the route changed while we were awaiting, discard this stale mount.
  if (gen !== routeGen) { view?.stop?.(); return; }
  active = view;
}

async function boot() {
  try {
    index = await fetch('data/sessions/index.json').then((r) => r.json());
  } catch {
    app.replaceChildren(h('div', { class: 'note bad' }, `Impossibile caricare l'elenco delle sessioni.`));
    return;
  }
  window.addEventListener('hashchange', route_);
  route_();
}

boot();
