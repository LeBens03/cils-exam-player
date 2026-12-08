// Full simulation: the five sections in exam order, no feedback until the end.
import { h, SECTION_LABEL } from '../dom.js';
import { SECTION_KEYS } from '../schema.js';
import { scoreSection } from '../scoring.js';
import { saveProgress, loadProgress, clearProgress, saveAttempt } from '../store.js';
import { mountObjective } from './objective.js';
import { gradeWritingTask } from './writing.js';
import { gradeOralTask } from './oral.js';

const OBJECTIVE = ['ascolto', 'lettura', 'strutture'];

export async function mountSim(root, { sessionId, loadSession, setClock, crumb }) {
  const session = await loadSession(sessionId);
  const key = `sim-${sessionId}`;
  const state = (await loadProgress(key)) ?? { startedAt: null, stage: 0, done: {}, skipOral: false, between: false };
  const persist = () => saveProgress(key, state);
  let child = null;
  crumb.textContent = `${session.label} · Simulazione`;

  const noAudio = session.sections.ascolto.prove.some((p) => !p.audio?.url);
  const stages = () => SECTION_KEYS.filter((k) => !(k === 'orale' && state.skipOral) && !(k === 'ascolto' && noAudio));

  function intro() {
    root.replaceChildren(
      h('div', { class: 'stack' }, h('div', { class: 'eyebrow' }, `${session.label} · Simulazione completa`), h('h1', {}, `Simulazione d'esame`)),
      h('section', { class: 'panel' },
        h('p', {}, `Farai le cinque prove in quest'ordine, ognuna con il suo tempo:`),
        h('ol', {}, stages().map((k) => h('li', {}, `${SECTION_LABEL[k]} – ${session.sections[k].timeLimitMin} min`))),
        noAudio ? h('div', { class: 'note' }, `In questa sessione manca l'audio: la prova di ascolto non è inclusa.`) : null,
        h('p', { class: 'small muted' }, `Non vedrai risposte giuste né correzioni fino alla fine. Puoi chiudere la pagina e riprendere: il tempo continua a scorrere come all'esame. Prima della prova orale potrai decidere di saltarla.`),
        h('div', { class: 'foot' },
          h('a', { class: 'btn', href: '#home' }, 'Annulla'),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { state.startedAt = Date.now(); persist(); next(); } }, `Inizia l'esame`))));
  }

  function between(nextKey) {
    const prev = stages()[state.stage - 1];
    root.replaceChildren(
      h('section', { class: 'panel' },
        h('div', { class: 'eyebrow' }, 'Simulazione in corso'),
        h('h2', {}, `${SECTION_LABEL[prev]}: consegnata`),
        h('p', {}, `Prossima prova: ${SECTION_LABEL[nextKey]} (${session.sections[nextKey].timeLimitMin} min). Il tempo parte quando inizi.`),
        h('div', { class: 'foot' },
          nextKey === 'orale' ? h('button', { class: 'btn', type: 'button', onclick: () => { state.skipOral = true; state.between = false; persist(); next(); } }, 'Salta la prova orale') : null,
          h('button', { class: 'btn primary', type: 'button', onclick: () => { state.between = false; persist(); next(); } }, 'Inizia'))));
  }

  async function onSectionDone(k, payload) {
    state.done[k] = payload;
    state.stage += 1;
    state.between = state.stage < stages().length;
    persist();
    next();
  }

  async function next() {
    child?.stop?.();
    child = null;
    setClock(null);
    window.scrollTo(0, 0);
    const list = stages();
    if (state.stage >= list.length) return finish();
    const k = list[state.stage];
    if (state.between) return between(k);
    const opts = {
      session, sectionKey: k, mode: 'simulazione', progressKey: `${key}-${k}`, setClock,
      onSubmit: (payload) => onSectionDone(k, payload),
    };
    if (OBJECTIVE.includes(k)) child = await mountObjective(root, opts);
    else child = await (await import(k === 'scritta' ? './writing.js' : './oral.js')).mount(root, opts);
  }

  async function finish() {
    root.replaceChildren(h('section', { class: 'panel' }, h('h2', {}, 'Esame consegnato'), h('p', { class: 'muted' }, 'Correzione della produzione scritta e orale in corso… può richiedere un minuto.')));
    const sections = {};
    const errors = [];
    for (const k of OBJECTIVE) {
      const d = state.done[k];
      if (!d) continue;
      sections[k] = { raw: d.raw, scaled: d.scaled, passed: d.passed, answers: d.answers, prove: d.prove, gradingError: d.gradingError ?? null };
    }
    for (const k of ['scritta', 'orale']) {
      const d = state.done[k];
      if (!d) continue;
      const sec = session.sections[k];
      const feedback = state.feedback?.[k] ?? {};
      for (const t of sec.tasks) {
        if (feedback[t.id]) continue;
        const a = d.answers[t.id];
        const r = k === 'scritta' ? await gradeWritingTask(t, a.topic, a.text) : await gradeOralTask(t, a.history ?? []);
        if (r.ok) feedback[t.id] = k === 'scritta' ? { ...r.value, forText: a.text } : r.value;
        else errors.push(`${SECTION_LABEL[k]} – prova ${t.id.split('-')[1]}: ${r.error}`);
      }
      state.feedback = { ...(state.feedback ?? {}), [k]: feedback };
      persist();
      const res = scoreSection(k, sec.tasks.map((t) => ({ points: feedback[t.id]?.totale ?? 0 })), sec);
      sections[k] = { ...res, answers: d.answers, feedback };
    }
    if (errors.length) {
      root.replaceChildren(h('section', { class: 'panel' },
        h('h2', {}, 'Correzione incompleta'),
        h('ul', {}, errors.map((e) => h('li', {}, e))),
        h('p', { class: 'small muted' }, 'Le tue risposte sono salvate. Puoi riprovare ora oppure vedere il risultato con 0 punti per le prove non corrette.'),
        h('div', { class: 'foot' },
          h('button', { class: 'btn', type: 'button', onclick: () => save(sections, true) }, 'Vedi il risultato così'),
          h('button', { class: 'btn primary', type: 'button', onclick: () => finish() }, 'Riprova la correzione'))));
      return;
    }
    await save(sections, false);
  }

  async function save(sections, incomplete) {
    const id = await saveAttempt({
      sessionId, mode: 'simulazione', startedAt: state.startedAt, finishedAt: Date.now(),
      skipOral: state.skipOral, incomplete, sections,
    });
    await Promise.all([key, ...SECTION_KEYS.map((k) => `${key}-${k}`)].map((k) => clearProgress(k)));
    location.hash = `r-${id}`;
  }

  if (!state.startedAt) intro(); else await next();
  return { stop: () => child?.stop?.() };
}
