// Produzione scritta: topic choice, editor with live word count, Claude correction.
import { h, SECTION_LABEL, fmtPts } from '../dom.js';
import { scoreSection, PASS_MARK } from '../scoring.js';
import { createTimer, formatClock } from '../timer.js';
import { saveProgress, loadProgress } from '../store.js';
import { getCap } from '../runtime.js';
import { writingPrompt, parseWritingResult, wordCount, errorCopy, diffWords } from '../grading.js';

export async function gradeWritingTask(task, topicIndex, text) {
  const sample = await getCap('sample');
  if (!sample) return { ok: false, error: 'La correzione con Claude non è disponibile qui. Apri la pagina su claude.ai per usarla.' };
  if (wordCount(text) < 20) return { ok: false, error: 'Scrivi almeno qualche frase prima di chiedere la correzione.' };
  try {
    const raw = await sample.json(writingPrompt(task, topicIndex, text), { modelTier: 'complex', cache: false });
    const parsed = parseWritingResult(raw, task);
    return parsed.ok ? parsed : { ok: false, error: errorCopy('invalid_json') };
  } catch (e) {
    return { ok: false, error: errorCopy(e?.code) };
  }
}

export function feedbackEl(fb, original) {
  return h('div', { class: 'stack fb' },
    h('div', { class: 'row' },
      h('div', { class: 'score' }, h('span', { class: 'big' }, fmtPts(fb.totale)), h('span', { class: 'muted' }, `/ ${fmtPts(fb.max)}`))),
    h('div', { class: 'scroll-x' }, h('table', { class: 'hist' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Criterio'), h('th', { class: 'num' }, 'Punti'), h('th', {}, 'Commento'))),
      h('tbody', {}, fb.criteri.map((c) => h('tr', {},
        h('td', {}, c.label),
        h('td', { class: 'num' }, c.punti == null ? 'n.v.' : `${fmtPts(c.punti)} / ${fmtPts(c.max)}`),
        h('td', {}, c.commento)))))),
    fb.priorita?.length ? h('div', { class: 'stack' }, h('h3', {}, 'Su cosa lavorare'), h('ol', {}, fb.priorita.map((p) => h('li', {}, p)))) : null,
    fb.testoCorretto ? h('div', { class: 'stack' },
      h('h3', {}, 'Testo corretto'),
      h('p', { class: 'small muted' }, 'Barrato: il tuo testo. Evidenziato: la correzione.'),
      h('div', { class: 'passage diff' }, diffWords(original, fb.testoCorretto).map((d) => [
        d.t === 'same' ? d.w : h(d.t === 'del' ? 'del' : 'ins', {}, d.w), ' ',
      ]))) : null,
    fb.errori?.length ? h('details', { class: 'stack' },
      h('summary', {}, `Errori spiegati (${fb.errori.length})`),
      h('ul', {}, fb.errori.map((e) => h('li', {}, h('del', {}, e.originale), ' → ', h('ins', {}, e.corretto), e.spiegazione ? h('span', { class: 'muted' }, ` — ${e.spiegazione}`) : null)))) : null);
}

export async function mount(root, opts) {
  const { session, mode, progressKey } = opts;
  const section = session.sections.scritta;
  const sim = mode === 'simulazione';
  const saved = (await loadProgress(progressKey)) ?? {};
  const state = {
    startedAt: saved.startedAt ?? Date.now(),
    tasks: saved.tasks ?? {},
    feedback: saved.feedback ?? {},
    result: saved.result ?? null,
  };
  section.tasks.forEach((t) => { state.tasks[t.id] ??= { topic: 0, text: '' }; });
  const persist = () => saveProgress(progressKey, state);
  if (!saved.startedAt) persist();
  let alive = true;
  let timer = null;
  const busy = new Set();
  const errors = {};

  function startClock() {
    const el = h('div', { class: 'clock', role: 'timer' });
    timer = createTimer({
      startedAt: state.startedAt, limitSec: section.timeLimitMin * 60,
      onTick: (r) => { el.textContent = formatClock(r); el.classList.toggle('warn', r <= 300 && r > 0); el.classList.toggle('over', r === 0); },
      onExpire: () => finish(true),
    });
    opts.setClock(el);
    timer.start();
  }

  async function correct(task) {
    if (busy.has(task.id)) return;
    busy.add(task.id);
    delete errors[task.id];
    render();
    const t = state.tasks[task.id];
    const r = await gradeWritingTask(task, t.topic, t.text);
    if (!alive) { busy.delete(task.id); return; }
    busy.delete(task.id);
    if (r.ok) { state.feedback[task.id] = { ...r.value, forText: t.text }; persist(); } else errors[task.id] = r.error;
    render();
  }

  async function finish(timeUp = false) {
    if (state.result) return;
    timer?.stop();
    opts.setClock(null);
    if (sim) {
      state.result = { timeUp, finishedAt: Date.now() };
      persist();
      await opts.onSubmit({ answers: state.tasks, startedAt: state.startedAt, finishedAt: state.result.finishedAt, timeUp });
      return;
    }
    // Practice: grade whatever is not yet graded (or changed since grading).
    for (const task of section.tasks) {
      if (!alive) return;
      const t = state.tasks[task.id];
      if (!state.feedback[task.id] || state.feedback[task.id].forText !== t.text) await correct(task);
      if (!alive) return;
    }
    if (!timeUp && section.tasks.some((t) => errors[t.id])) {
      startClock(); // keep the section open: the text stays editable and "Correggi" can be retried
      return;
    }
    if (!alive) return;
    const prove = section.tasks.map((task) => ({ points: state.feedback[task.id]?.totale ?? 0 }));
    const sec = scoreSection('scritta', prove, section);
    state.result = { ...sec, timeUp, finishedAt: Date.now(), incomplete: section.tasks.some((t) => !state.feedback[t.id]) };
    persist();
    await opts.onSubmit({ ...sec, answers: state.tasks, feedback: state.feedback, startedAt: state.startedAt, finishedAt: state.result.finishedAt });
    render();
  }

  function taskEl(task, idx) {
    const t = state.tasks[task.id];
    const fb = state.feedback[task.id];
    const locked = !!state.result;
    const count = h('span', { class: 'num' });
    const setCount = () => {
      const n = wordCount(t.text);
      count.textContent = `${n} parole`;
      count.className = `num chip ${n < task.minWords || n > task.maxWords ? 'warn' : 'ok'}`;
    };
    setCount();
    const area = h('textarea', {
      id: `${task.id}-text`, rows: 12, disabled: locked, value: t.text, spellcheck: false, lang: 'it',
      'aria-label': `Testo della prova ${idx + 1}`,
      oninput: (e) => { t.text = e.target.value; setCount(); persist(); },
    });
    return h('section', { class: 'panel', id: task.id },
      h('div', { class: 'prova-head' },
        h('h2', {}, `Produzione scritta – Prova n. ${idx + 1}`),
        h('div', { class: 'instr' }, task.instructions)),
      h('div', { class: 'opts', role: 'radiogroup' }, task.topics.map((topic, i) => h('label', { class: 'opt' },
        h('input', { type: 'radio', name: `${task.id}-topic`, checked: t.topic === i, disabled: locked, onchange: () => { t.topic = i; persist(); } }),
        h('span', { class: 'bub', 'aria-hidden': 'true' }, i + 1),
        h('span', { class: 'src' }, topic)))),
      area,
      h('div', { class: 'row' }, count, h('span', { class: 'muted small' }, `Richieste: ${task.minWords}–${task.maxWords} parole`),
        !sim && !locked ? h('span', { style: 'flex:1' }) : null,
        !sim && !locked ? h('button', { class: 'btn', type: 'button', disabled: busy.has(task.id), onclick: () => correct(task) },
          busy.has(task.id) ? 'Correzione in corso…' : fb ? 'Correggi di nuovo' : 'Correggi') : null),
      errors[task.id] ? h('div', { class: 'note bad' }, errors[task.id]) : null,
      !sim && fb ? [fb.forText !== t.text ? h('div', { class: 'note info' }, 'Hai modificato il testo dopo la correzione.') : null, feedbackEl(fb, fb.forText)] : null);
  }

  function render() {
    const r = state.result;
    root.replaceChildren(...[
      h('div', { class: 'stack' },
        h('div', { class: 'eyebrow' }, `${session.label} · ${sim ? 'Simulazione' : 'Pratica'}`),
        h('h1', {}, SECTION_LABEL.scritta),
        h('p', { class: 'muted small' }, `Tempo a disposizione: ${section.timeLimitMin} minuti per entrambe le prove.`)),
      r && !sim ? h('section', { class: 'panel' },
        h('div', { class: 'eyebrow' }, 'Risultato'),
        h('div', { class: 'row' },
          h('div', { class: 'score' }, h('span', { class: 'big' }, fmtPts(r.scaled)), h('span', { class: 'muted' }, '/ 20')),
          h('span', { class: `chip ${r.passed ? 'ok' : 'bad'}` }, r.passed ? `Superata (soglia ${PASS_MARK})` : `Non superata (soglia ${PASS_MARK})`)),
        r.incomplete ? h('div', { class: 'note' }, 'Una prova non è stata corretta: conta 0 punti.') : null,
        r.timeUp ? h('div', { class: 'note' }, 'Tempo scaduto: i testi sono stati consegnati automaticamente.') : null,
        h('div', { class: 'foot' },
          h('button', { class: 'btn', type: 'button', onclick: () => opts.onRestart?.() }, 'Ricomincia la sezione'),
          h('a', { class: 'btn primary', href: '#home' }, 'Torna alla home'))) : null,
      section.tasks.map(taskEl),
      !r ? h('div', { class: 'foot' },
        h('span', { class: 'muted small' }, 'I testi si salvano da soli.'),
        h('button', { class: 'btn primary', type: 'button', disabled: busy.size > 0, onclick: () => finish(false) }, sim ? 'Consegna' : 'Consegna e valuta')) : null,
    ].flat().filter(Boolean));
  }

  render();
  if (!state.result) startClock();
  return { stop: () => { alive = false; timer?.stop(); } };
}
