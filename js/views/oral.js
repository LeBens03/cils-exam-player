// Produzione orale: Claude plays the examiner (spoken with tts), the candidate answers by
// dictation or typing, then Claude grades the transcript against the CILS criteria.
import { h, SECTION_LABEL, fmtPts } from '../dom.js';
import { scoreSection, PASS_MARK } from '../scoring.js';
import { createTimer, formatClock } from '../timer.js';
import { saveProgress, loadProgress } from '../store.js';
import { getCap } from '../runtime.js';
import { examinerMessages, oralFeedbackPrompt, parseOralResult, errorCopy } from '../grading.js';
import { feedbackEl } from './writing.js';

export async function gradeOralTask(task, history) {
  const sample = await getCap('sample');
  if (!sample) return { ok: false, error: 'La valutazione con Claude non è disponibile qui.' };
  if (!history.some((t) => t.role === 'candidate')) return { ok: false, error: 'Non hai ancora parlato in questa prova.' };
  try {
    const raw = await sample.json(oralFeedbackPrompt(task, history), { modelTier: 'complex', cache: false });
    const parsed = parseOralResult(raw, task);
    return parsed.ok ? parsed : { ok: false, error: errorCopy('invalid_json') };
  } catch (e) {
    return { ok: false, error: errorCopy(e?.code) };
  }
}

export async function mount(root, opts) {
  const { session, mode, progressKey } = opts;
  const section = session.sections.orale;
  const sim = mode === 'simulazione';
  const [sample, tts, dictation] = await Promise.all([getCap('sample'), getCap('tts'), getCap('dictation')]);
  const saved = (await loadProgress(progressKey)) ?? {};
  const state = {
    startedAt: saved.startedAt ?? Date.now(),
    tasks: saved.tasks ?? {},
    feedback: saved.feedback ?? {},
    result: saved.result ?? null,
  };
  section.tasks.forEach((t) => { state.tasks[t.id] ??= { prompt: null, history: [], done: false }; });
  const persist = () => saveProgress(progressKey, state);
  if (!saved.startedAt) persist();

  let alive = true;
  let timer = null;
  let activeId = section.tasks.find((t) => !state.tasks[t.id].done)?.id ?? null;
  let thinking = false;
  let speaking = false;
  let listening = false;
  let draft = '';
  let partial = '';
  let error = null;
  let grading = false;
  let micRefused = false;

  const unsubs = [
    dictation?.onPartial?.(({ text }) => { partial = text; updateDraft(); }),
    dictation?.onFinal?.(({ text }) => { draft = `${draft} ${text}`.trim(); partial = ''; updateDraft(); }),
    dictation?.onState?.(({ state: s }) => { listening = s === 'listening' || s === 'starting'; render(); }),
    tts?.onState?.(({ state: s }) => { speaking = s === 'speaking' || s === 'starting'; updateSpeaker(); }),
  ].filter((u) => typeof u === 'function');

  function startClock() {
    const el = h('div', { class: 'clock', role: 'timer' });
    timer = createTimer({
      startedAt: state.startedAt, limitSec: section.timeLimitMin * 60,
      onTick: (r) => { el.textContent = formatClock(r); el.classList.toggle('warn', r <= 120 && r > 0); el.classList.toggle('over', r === 0); },
      onExpire: () => finishSection(true),
    });
    opts.setClock(el);
    timer.start();
  }

  const taskById = (id) => section.tasks.find((t) => t.id === id);

  async function examinerTurn() {
    const task = taskById(activeId);
    const st = state.tasks[activeId];
    if (!sample) { error = `Claude non è disponibile qui, quindi non c'è l'esaminatore. Apri la pagina su claude.ai.`; render(); return; }
    thinking = true; error = null; render();
    try {
      const { text } = await sample(examinerMessages({ ...task, prompts: [task.prompts[st.prompt]] }, session.label, st.history), { modelTier: 'default', cache: false });
      if (!alive) return;
      st.history.push({ role: 'examiner', text: text.trim() });
      persist();
      thinking = false;
      render();
      if (tts) tts.speak(text, { language: 'it' }).catch(() => {});
    } catch (e) {
      if (!alive) return;
      thinking = false;
      error = errorCopy(e?.code);
      render();
    }
  }

  async function sendAnswer() {
    const st = state.tasks[activeId];
    const text = `${draft} ${partial}`.trim();
    if (!text) return;
    if (listening) await dictation.stop().catch(() => {});
    st.history.push({ role: 'candidate', text });
    draft = ''; partial = '';
    persist();
    await examinerTurn();
  }

  function micClick() {
    if (!dictation) return;
    if (listening) { dictation.stop().catch(() => {}); return; }
    tts?.stop?.().catch(() => {});
    dictation.start({ language: 'it-IT' }).catch((e) => {
      if (e?.code === 'not_granted') micRefused = true;
      error = micRefused ? 'Microfono non consentito: scrivi le tue risposte nel riquadro.' : 'Impossibile avviare il microfono.';
      render();
    });
  }

  function endTask() {
    const st = state.tasks[activeId];
    st.done = true;
    tts?.stop?.().catch(() => {});
    if (listening) dictation.stop().catch(() => {});
    persist();
    activeId = section.tasks.find((t) => !state.tasks[t.id].done)?.id ?? null;
    if (!activeId) finishSection(false); else render();
  }

  async function finishSection(timeUp) {
    if (state.result || grading) return;
    timer?.stop();
    opts.setClock(null);
    if (listening) dictation.stop().catch(() => {});
    tts?.stop?.().catch(() => {});
    if (sim) {
      state.result = { timeUp, finishedAt: Date.now() };
      persist();
      await opts.onSubmit({ answers: state.tasks, startedAt: state.startedAt, finishedAt: state.result.finishedAt, timeUp });
      return;
    }
    grading = true; error = null; render();
    let gradeFailed = false;
    for (const task of section.tasks) {
      if (!alive) { grading = false; return; }
      if (state.feedback[task.id]) continue;
      const r = await gradeOralTask(task, state.tasks[task.id].history);
      if (!alive) { grading = false; return; }
      if (r.ok) state.feedback[task.id] = r.value; else { error = r.error; gradeFailed = true; }
    }
    grading = false;
    // If grading failed and time is not up, leave the section open so the user can retry.
    if (gradeFailed && !timeUp) {
      startClock();
      render();
      return;
    }
    if (!alive) return;
    const sec = scoreSection('orale', section.tasks.map((t) => ({ points: state.feedback[t.id]?.totale ?? 0 })), section);
    state.result = { ...sec, timeUp, finishedAt: Date.now(), incomplete: section.tasks.some((t) => !state.feedback[t.id]) };
    persist();
    await opts.onSubmit({ ...sec, answers: state.tasks, feedback: state.feedback, startedAt: state.startedAt, finishedAt: state.result.finishedAt });
    render();
  }

  // ---------- rendering ----------
  let draftBox = null;
  let speakerEl = null;
  function updateDraft() { if (draftBox) draftBox.value = `${draft}${partial ? ` ${partial}` : ''}`; }
  function updateSpeaker() { if (speakerEl) speakerEl.hidden = !speaking; }

  function transcriptEl(history) {
    return h('div', { class: 'stack transcript' }, history.map((t) => h('div', { class: `turn ${t.role}` },
      h('span', { class: 'who' }, t.role === 'examiner' ? 'Esaminatore' : 'Tu'), h('span', {}, t.text))));
  }

  function choosePromptEl(task) {
    const st = state.tasks[task.id];
    return h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, task.kind === 'interazione' ? 'Scegli una situazione. Prenditi 2–3 minuti per entrare nel ruolo, poi inizia.' : 'Scegli un tema. Prenditi 3 minuti per organizzare le idee, poi inizia.'),
      h('div', { class: 'opts', role: 'radiogroup' }, task.prompts.map((p, i) => h('label', { class: 'opt' },
        h('input', { type: 'radio', name: `${task.id}-prompt`, onchange: () => { st.prompt = i; persist(); render(); }, checked: st.prompt === i }),
        h('span', { class: 'bub', 'aria-hidden': 'true' }, i + 1), h('span', { class: 'src' }, p)))),
      h('div', { class: 'foot' }, h('button', {
        class: 'btn primary', type: 'button', disabled: st.prompt == null || !sample,
        onclick: () => examinerTurn(),
      }, 'Inizia la prova')),
      !sample ? h('div', { class: 'note' }, `L'esaminatore usa Claude: apri la pagina su claude.ai per questa sezione.`) : null);
  }

  function activeEl(task) {
    const st = state.tasks[task.id];
    draftBox = h('textarea', {
      id: `${task.id}-draft`, rows: 4, lang: 'it', value: `${draft}${partial ? ` ${partial}` : ''}`,
      placeholder: dictation && !micRefused ? 'Premi il microfono e parla, oppure scrivi qui.' : 'Scrivi qui la tua risposta.',
      oninput: (e) => { draft = e.target.value; partial = ''; },
    });
    speakerEl = h('span', { class: 'chip', hidden: !speaking }, `🔊 L'esaminatore parla…`);
    const candTurns = st.history.filter((t) => t.role === 'candidate').length;
    return h('div', { class: 'stack' },
      h('div', { class: 'note info' }, task.prompts[st.prompt]),
      transcriptEl(st.history),
      thinking ? h('p', { class: 'muted small' }, `L'esaminatore sta pensando…`) : null,
      speakerEl,
      draftBox,
      h('div', { class: 'row' },
        dictation && !micRefused ? h('button', { class: `btn ${listening ? 'primary' : ''}`, type: 'button', onclick: micClick, 'aria-pressed': listening }, listening ? '■ Ferma il microfono' : '🎤 Parla') : null,
        h('button', { class: 'btn primary', type: 'button', disabled: thinking, onclick: sendAnswer }, 'Invia risposta'),
        tts ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { const last = [...st.history].reverse().find((t) => t.role === 'examiner'); if (last) tts.speak(last.text, { language: 'it' }).catch(() => {}); } }, 'Riascolta') : null,
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', disabled: thinking || candTurns === 0, onclick: endTask }, 'Ho finito questa prova')),
      task.kind === 'interazione' && candTurns > 0 && candTurns < 3 ? h('p', { class: 'small muted' }, `Nell'esame la conversazione dura 3–4 minuti: continua per qualche altro scambio.`) : null);
  }

  function taskEl(task, idx) {
    const st = state.tasks[task.id];
    const fb = state.feedback[task.id];
    let body;
    if (state.result || st.done) {
      body = [st.history.length ? transcriptEl(st.history) : h('p', { class: 'muted' }, 'Prova non svolta.'),
        !sim && fb ? feedbackEl(fb, null) : null];
    } else if (task.id !== activeId) {
      body = h('p', { class: 'muted' }, 'Prima completa la prova precedente.');
    } else if (st.prompt == null || !st.history.length) {
      body = choosePromptEl(task);
    } else {
      body = activeEl(task);
    }
    return h('section', { class: 'panel', id: task.id },
      h('div', { class: 'prova-head' },
        h('div', { class: 'row' }, h('h2', {}, `Produzione orale – Prova n. ${idx + 1}`),
          st.done ? h('span', { class: 'chip ok' }, 'completata') : null,
          !sim && fb ? h('span', { class: 'chip' }, h('span', { class: 'num' }, `${fmtPts(fb.totale)} / ${fmtPts(fb.max)}`)) : null),
        h('div', { class: 'instr' }, task.instructions)),
      body);
  }

  function render() {
    const r = state.result;
    root.replaceChildren(...[
      h('div', { class: 'stack' },
        h('div', { class: 'eyebrow' }, `${session.label} · ${sim ? 'Simulazione' : 'Pratica'}`),
        h('h1', {}, SECTION_LABEL.orale),
        h('p', { class: 'muted small' }, `Circa ${section.timeLimitMin} minuti in tutto. ${dictation ? 'Puoi rispondere a voce o per iscritto.' : "Il microfono funziona solo in Chrome o nell'app desktop di Claude: qui rispondi per iscritto."}`)),
      error ? h('div', { class: 'note bad' }, error) : null,
      grading ? h('div', { class: 'note info' }, 'Valutazione in corso…') : null,
      // Retry button when grading failed but time is not up and section is not yet finalised.
      error && !r && !grading ? h('div', { class: 'foot' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => { error = null; finishSection(false); } }, 'Riprova la valutazione')) : null,
      r && !sim ? h('section', { class: 'panel' },
        h('div', { class: 'eyebrow' }, 'Risultato'),
        h('div', { class: 'row' },
          h('div', { class: 'score' }, h('span', { class: 'big' }, fmtPts(r.scaled)), h('span', { class: 'muted' }, '/ 20')),
          h('span', { class: `chip ${r.passed ? 'ok' : 'bad'}` }, r.passed ? `Superata (soglia ${PASS_MARK})` : `Non superata (soglia ${PASS_MARK})`)),
        h('p', { class: 'small muted' }, 'La pronuncia non si può valutare da una trascrizione: il punteggio di ogni prova è riportato su 10 sugli altri criteri.'),
        r.incomplete ? h('div', { class: 'note' }, 'Una prova non è stata valutata: conta 0 punti.') : null,
        h('div', { class: 'foot' },
          h('button', { class: 'btn', type: 'button', onclick: () => opts.onRestart?.() }, 'Ricomincia la sezione'),
          h('a', { class: 'btn primary', href: '#home' }, 'Torna alla home'))) : null,
      section.tasks.map(taskEl),
    ].flat().filter(Boolean));
  }

  render();
  if (!state.result) startClock();
  return { stop: () => { alive = false; timer?.stop(); unsubs.forEach((u) => u()); tts?.stop?.().catch(() => {}); if (listening) dictation?.stop().catch(() => {}); } };
}
