// Runner for ascolto / lettura / strutture: renders every prova type, autosaves,
// runs the section timer, scores on "Consegna" and (in practice) shows results.
import { h, SECTION_LABEL, fmtPts } from '../dom.js';
import { scoreProva, scoreSection, PASS_MARK } from '../scoring.js';
import { createTimer, formatClock } from '../timer.js';
import { saveProgress, loadProgress } from '../store.js';
import { getCap } from '../runtime.js';
import { transformPrompt, parseTransformResult, errorCopy } from '../grading.js';

// Cache of format-corrected blob URLs (/_blob/ assets may be MP3 mislabeled as video/mp4)
const _audioCache = new Map();
function _fetchAudio(url) {
  if (!_audioCache.has(url)) {
    _audioCache.set(url, fetch(url)
      .then((r) => r.blob())
      .then((blob) => blob.slice(0, 12).arrayBuffer().then((buf) => {
        const b = new Uint8Array(buf);
        const isMp3 = (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0) || (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33);
        return URL.createObjectURL(new Blob([blob], { type: isMp3 ? 'audio/mpeg' : 'audio/mp4' }));
      }))
      .catch(() => null));
  }
  return _audioCache.get(url);
}

export function clockEl(timer) {
  const el = h('div', { class: 'clock', role: 'timer', 'aria-live': 'off' }, formatClock(timer.remaining()));
  return el;
}

/**
 * opts: {session, sectionKey, mode: 'pratica'|'simulazione', progressKey, setClock(el|null), onSubmit(result), onExit?}
 */
export async function mountObjective(root, opts) {
  const { session, sectionKey, mode, progressKey } = opts;
  const section = session.sections[sectionKey];
  const sim = mode === 'simulazione';
  const saved = (await loadProgress(progressKey)) ?? {};
  const state = {
    startedAt: saved.startedAt ?? Date.now(),
    answers: saved.answers ?? {},
    plays: saved.plays ?? {},
    result: saved.result ?? null,
  };
  if (!saved.startedAt) saveProgress(progressKey, state);

  const persist = () => saveProgress(progressKey, state);
  let alive = true;
  let timer = null;
  let submitting = false;

  function startClock() {
    const el = h('div', { class: 'clock', role: 'timer' });
    timer = createTimer({
      startedAt: state.startedAt,
      limitSec: section.timeLimitMin * 60,
      onTick: (r) => { el.textContent = formatClock(r); el.classList.toggle('warn', r <= 300 && r > 0); el.classList.toggle('over', r === 0); },
      onExpire: () => submit(true),
    });
    opts.setClock(el);
    timer.start();
  }

  async function gradeTransforms(prova, answers) {
    const sample = await getCap('sample');
    if (!sample) return { judged: null, error: 'Claude non è disponibile qui: le trasformazioni non sono state valutate.' };
    // Grade sequentially so a single failure doesn't zero all items (Fix: no Promise.all).
    const judged = {};
    let error = null;
    for (const it of prova.items) {
      if (!alive) return { judged: null, error: null };
      const ans = answers[it.n];
      if (!ans || !String(ans).trim() || String(ans).trim() === it.starter) {
        judged[it.n] = { punti: 0, commento: 'Risposta omessa.' };
        continue;
      }
      try {
        const raw = await sample.json(transformPrompt(it, ans), { modelTier: 'default' });
        if (!alive) return { judged: null, error: null };
        const parsed = parseTransformResult(raw);
        if (!parsed.ok) { error = errorCopy('invalid_json'); judged[it.n] = { punti: 0, commento: 'Errore di valutazione.' }; }
        else judged[it.n] = parsed.value;
      } catch (e) {
        error = errorCopy(e?.code);
        judged[it.n] = { punti: 0, commento: 'Errore di valutazione.' };
      }
    }
    return { judged, error };
  }

  async function submit(timeUp = false) {
    if (submitting || state.result) return;
    submitting = true;
    timer?.stop();
    render({ grading: true, timeUp });
    const prove = [];
    let gradingError = null;
    for (const p of section.prove) {
      if (!alive) { submitting = false; return; }
      const answers = state.answers[p.id] ?? {};
      let judgedPts;
      let comments = null;
      if (p.type === 'transform') {
        const g = await gradeTransforms(p, answers);
        if (!alive) { submitting = false; return; }
        if (g.error) gradingError = g.error;
        if (g.judged) {
          judgedPts = Object.fromEntries(Object.entries(g.judged).map(([n, v]) => [n, v.punti]));
          comments = Object.fromEntries(Object.entries(g.judged).map(([n, v]) => [n, v.commento]));
        }
      }
      const r = scoreProva(p, answers, judgedPts);
      prove.push({ id: p.id, points: r.points, max: r.max, items: r.items, comments, ungraded: p.type === 'transform' && !judgedPts });
    }
    if (!alive) { submitting = false; return; }
    const sec = scoreSection(sectionKey, prove, section);
    state.result = { ...sec, prove, timeUp, gradingError, finishedAt: Date.now() };
    persist();
    submitting = false;
    opts.setClock(null);
    await opts.onSubmit({ ...state.result, answers: state.answers, startedAt: state.startedAt });
    if (!sim) render();
  }

  // ---------- rendering ----------
  function passageEl(p) {
    const ps = p.passage?.paragraphs ?? [];
    if (!p.passage || (!ps.length && !p.passage.title)) return null;
    return h('div', { class: 'passage' },
      p.passage.title ? h('h3', {}, p.passage.title) : null,
      ps.map((t) => h('p', {}, t)));
  }

  function audioEl(p) {
    if (!p.audio) return null;
    if (!p.audio.url) return h('div', { class: 'note' }, 'Audio non ancora disponibile per questa prova.');
    if (!sim) {
      // Try direct src; on error (likely MP3 mislabeled as video/mp4) re-fetch with correct type.
      const el = h('audio', { src: p.audio.url, controls: true, preload: 'metadata' });
      let retried = false;
      el.addEventListener('error', () => {
        if (!retried) { retried = true; _fetchAudio(p.audio.url).then((src) => { if (src) { el.src = src; el.load(); } }); }
      });
      return h('div', { class: 'audio' }, el);
    }
    const max = section.audioPlays ?? 2;
    const el = h('audio', { src: p.audio.url, preload: 'none', hidden: true });
    let retried = false;
    const label = () => `▶ Ascolta (${state.plays[p.id] ?? 0}/${max})`;
    const btn = h('button', { class: 'btn primary', type: 'button' }, label());
    const status = h('span', { class: 'muted small' });
    const sync = () => { btn.textContent = label(); btn.disabled = !el.paused || (state.plays[p.id] ?? 0) >= max || !!state.result; };
    btn.addEventListener('click', async () => {
      if ((state.plays[p.id] ?? 0) >= max) return;
      state.plays[p.id] = (state.plays[p.id] ?? 0) + 1;
      persist();
      el.currentTime = 0;
      status.textContent = 'Caricamento…';
      let ok = false;
      try { await el.play(); ok = true; } catch { /* try re-fetch below */ }
      if (!ok && !retried) {
        retried = true;
        const src = await _fetchAudio(p.audio.url);
        if (src) { el.src = src; try { await el.play(); ok = true; } catch { /* still failed */ } }
      }
      status.textContent = ok ? 'In ascolto…' : `Impossibile riprodurre l'audio.`;
      sync();
    });
    el.addEventListener('ended', () => { status.textContent = ''; sync(); });
    sync();
    return h('div', { class: 'audio' }, btn, status, el);
  }

  function itemResult(prova, n) {
    const pr = state.result?.prove.find((x) => x.id === prova.id);
    return pr?.items.find((i) => String(i.n) === String(n)) ?? null;
  }

  // disabled = inputs must not accept input; showResults = show correct/wrong highlighting.
  function mcqEl(p, disabled, showResults) {
    const ans = (state.answers[p.id] ??= {});
    return p.items.map((it) => {
      const res = showResults ? itemResult(p, it.n) : null;
      return h('div', { class: 'q' },
        h('div', { class: 'q-stem' }, h('span', { class: 'q-n' }, `${it.n}.`), it.stem),
        h('div', { class: 'opts', role: 'radiogroup' },
          Object.entries(it.options).map(([L, text]) => {
            const cls = ['opt'];
            if (res && L === it.answer) cls.push('right');
            if (res && L === ans[it.n] && L !== it.answer) cls.push('wrong');
            return h('label', { class: cls.join(' ') },
              h('input', {
                type: 'radio', name: `${p.id}-${it.n}`, value: L, checked: ans[it.n] === L, disabled: disabled,
                onchange: () => { ans[it.n] = L; persist(); },
              }),
              h('span', { class: 'bub', 'aria-hidden': 'true' }, L),
              h('span', {}, text));
          })));
    });
  }

  function selectEl(p, disabled, showResults) {
    const ans = (state.answers[p.id] ??= {});
    const key = new Set(p.answer);
    return h('div', { class: 'opts' },
      h('p', { class: 'small muted' }, `Scegli le informazioni presenti nel testo. Risposta esatta +1, sbagliata −0,5, omessa 0 (massimo ${fmtPts(p.maxPoints)} punti).`),
      p.items.map((it) => {
        const cls = ['stmt'];
        if (showResults && key.has(it.n)) cls.push('right');
        if (showResults && ans[it.n] && !key.has(it.n)) cls.push('wrong');
        return h('label', { class: cls.join(' ') },
          h('input', { type: 'checkbox', checked: !!ans[it.n], disabled: disabled, onchange: (e) => { ans[it.n] = e.target.checked; persist(); } }),
          h('span', {}, h('span', { class: 'q-n' }, `${it.n}.`), it.text));
      }));
  }

  function trueFalseEl(p, disabled, showResults) {
    const ans = (state.answers[p.id] ??= {});
    return h('div', { class: 'opts' },
      h('p', { class: 'small muted' }, `Indica se le informazioni sono vere o false. ${fmtPts(p.scoring.correct)} punti per ogni risposta esatta.`),
      p.items.map((it) => {
        const res = showResults ? itemResult(p, it.n) : null;
        return h('div', { class: `tf ${res ? (res.correct ? 'right' : 'wrong') : ''}` },
          h('span', {}, h('span', { class: 'q-n' }, `${it.n}.`), it.text,
            res && !res.correct ? h('span', { class: 'fix' }, ` → ${res.expected === 'V' ? 'Vero' : 'Falso'}`) : null),
          h('span', { class: 'row', role: 'radiogroup', 'aria-label': `Affermazione ${it.n}` }, ['V', 'F'].map((v) => h('label', { class: 'opt' },
            h('input', { type: 'radio', name: `${p.id}-${it.n}`, value: v, checked: ans[it.n] === v, disabled: disabled, onchange: () => { ans[it.n] = v; persist(); } }),
            h('span', { class: 'bub', 'aria-hidden': 'true' }, v),
            h('span', { class: 'small' }, v === 'V' ? 'Vero' : 'Falso')))));
      }));
  }

  function orderEl(p, disabled, showResults) {
    const ans = (state.answers[p.id] ??= {});
    const n = p.items.length;
    p.items.forEach((it) => { if (it.fixedPosition) ans[it.letter] = it.fixedPosition; });
    return h('div', { class: 'order' },
      h('p', { class: 'small muted' }, `Per ogni parte scegli la sua posizione (1–${n}). 0,4 punti per ogni coppia di parti consecutive nell'ordine giusto.`),
      p.items.map((it) => {
        const cls = ['part'];
        if (showResults) cls.push(ans[it.letter] === p.answer[it.letter] ? 'right' : 'wrong');
        const sel = h('select', {
          'aria-label': `Posizione della parte ${it.letter}`, disabled: disabled || !!it.fixedPosition,
          onchange: (e) => { const v = Number(e.target.value); if (v) ans[it.letter] = v; else delete ans[it.letter]; persist(); },
        }, h('option', { value: '' }, '–'), Array.from({ length: n }, (_, i) => h('option', { value: i + 1, selected: ans[it.letter] === i + 1 }, i + 1)));
        return h('div', { class: cls.join(' ') }, sel, h('span', { class: 'L' }, it.letter),
          h('span', {}, it.text, showResults && ans[it.letter] !== p.answer[it.letter] ? h('span', { class: 'fix' }, ` → ${p.answer[it.letter]}`) : null));
      }));
  }

  function clozeEl(p, disabled, showResults) {
    const ans = (state.answers[p.id] ??= {});
    const byN = new Map(p.items.map((it) => [it.n, it]));
    const parts = p.text.split(/(\{\{\d+\}\})/g);
    return h('div', { class: 'cloze' }, parts.map((part) => {
      const m = part.match(/^\{\{(\d+)\}\}$/);
      if (!m) return part;
      const n = Number(m[1]);
      const it = byN.get(n);
      const res = showResults ? itemResult(p, n) : null;
      const cls = ['gap'];
      if (res) cls.push(res.correct ? 'right' : 'wrong');
      let input;
      if (p.type === 'cloze') {
        input = h('input', {
          type: 'text', value: ans[n] ?? '', disabled: disabled, 'aria-label': `Spazio ${n}`, autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
          size: Math.max(7, ...(it.accept.map((a) => a.length))),
          oninput: (e) => { ans[n] = e.target.value; persist(); },
        });
      } else {
        input = h('select', { disabled: disabled, 'aria-label': `Spazio ${n}`, onchange: (e) => { ans[n] = e.target.value || undefined; persist(); } },
          h('option', { value: '' }, '……'),
          Object.entries(it.options).map(([L, w]) => h('option', { value: L, selected: ans[n] === L }, `${L}) ${w}`)));
      }
      return h('span', { class: cls.join(' ') }, h('sup', {}, n), input,
        res && !res.correct ? h('span', { class: 'fix' }, ` ${p.type === 'cloze' ? res.expected.toLowerCase() : `${it.answer}) ${it.options[it.answer]}`}${res.note === 'accento' ? ' (accento!)' : ''}`) : null);
    }));
  }

  function transformEl(p, disabled, showResults) {
    const ans = (state.answers[p.id] ??= {});
    const pr = state.result?.prove.find((x) => x.id === p.id);
    return p.items.map((it) => {
      if (ans[it.n] == null) ans[it.n] = `${it.starter} `;
      const res = showResults ? itemResult(p, it.n) : null;
      return h('div', { class: 'transform' },
        h('div', { class: 'src' }, h('span', { class: 'q-n' }, `${it.n}.`), it.source),
        h('textarea', { rows: 3, disabled: disabled, 'aria-label': `Trasformazione ${it.n}`, value: ans[it.n], oninput: (e) => { ans[it.n] = e.target.value; persist(); } }),
        res ? h('div', { class: 'small' },
          res.points != null ? h('span', { class: `chip ${res.points === 1 ? 'ok' : res.points === 0.5 ? 'warn' : 'bad'}` }, `${fmtPts(res.points)} / 1`) : h('span', { class: 'chip warn' }, 'non valutata'),
          pr?.comments?.[it.n] ? ` ${pr.comments[it.n]}` : '',
          h('div', { class: 'muted' }, 'Soluzione di riferimento: ', h('em', {}, it.model))) : null);
    });
  }

  function provaEl(p, disabled, showResults) {
    const pr = state.result?.prove.find((x) => x.id === p.id);
    let body;
    switch (p.type) {
      case 'mcq': body = mcqEl(p, disabled, showResults); break;
      case 'select': body = selectEl(p, disabled, showResults); break;
      case 'truefalse': body = trueFalseEl(p, disabled, showResults); break;
      case 'order': body = orderEl(p, disabled, showResults); break;
      case 'cloze': case 'cloze_mcq': body = clozeEl(p, disabled, showResults); break;
      case 'transform': body = transformEl(p, disabled, showResults); break;
    }
    return h('section', { class: 'panel', id: p.id },
      h('div', { class: 'prova-head' },
        h('div', { class: 'row' }, h('h2', {}, p.title),
          pr && showResults && !sim ? h('span', { class: 'chip' }, h('span', { class: 'num' }, `${fmtPts(pr.points)} / ${fmtPts(pr.max)}`)) : null),
        h('div', { class: 'instr' }, p.instructions)),
      audioEl(p),
      passageEl(p),
      h('div', { class: 'items' }, body));
  }

  function summaryEl() {
    const r = state.result;
    return h('section', { class: 'panel' },
      h('div', { class: 'eyebrow' }, 'Risultato'),
      h('div', { class: 'row' },
        h('div', { class: 'score' }, h('span', { class: 'big' }, fmtPts(r.scaled)), h('span', { class: 'muted' }, '/ 20')),
        h('span', { class: `chip ${r.passed ? 'ok' : 'bad'}` }, r.passed ? `Superata (soglia ${PASS_MARK})` : `Non superata (soglia ${PASS_MARK})`)),
      sectionKey === 'strutture' ? h('p', { class: 'small muted' }, `Punteggio grezzo ${fmtPts(r.raw)} / ${section.rawMax}, riportato in ventesimi.`) : null,
      r.timeUp ? h('div', { class: 'note' }, 'Tempo scaduto: le risposte sono state consegnate automaticamente.') : null,
      r.gradingError ? h('div', { class: 'note bad' }, r.gradingError) : null,
      h('div', { class: 'foot' },
        h('button', { class: 'btn', type: 'button', onclick: () => opts.onRestart?.() }, 'Ricomincia la sezione'),
        h('a', { class: 'btn primary', href: '#home' }, 'Torna alla home')));
  }

  function render({ grading = false, timeUp = false } = {}) {
    const locked = !!state.result || grading;
    // disabled = inputs must not accept new input (locked in any mode during grading or after result)
    // showResults = show correct/wrong highlighting (only once the result is final)
    const disabled = locked;
    const showResults = !!state.result;
    root.replaceChildren(...[
      h('div', { class: 'stack' },
        h('div', { class: 'eyebrow' }, `${session.label} · ${sim ? 'Simulazione' : 'Pratica'}`),
        h('h1', {}, SECTION_LABEL[sectionKey]),
        h('p', { class: 'muted small' }, `Tempo a disposizione: ${section.timeLimitMin} minuti.`)),
      state.result && !sim ? summaryEl() : null,
      grading ? h('div', { class: 'note info' }, timeUp ? 'Tempo scaduto. Consegna in corso…' : 'Consegna in corso…') : null,
      section.prove.map((p) => provaEl(p, disabled, showResults)),
      !locked ? h('div', { class: 'foot' },
        h('span', { class: 'muted small' }, 'Le risposte si salvano da sole.'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => confirmSubmit() }, 'Consegna')) : null,
    ].flat().filter(Boolean));
  }

  function confirmSubmit() {
    const foot = root.querySelector('.foot');
    foot.replaceChildren(
      h('span', {}, 'Consegnare la sezione? Non potrai più cambiare le risposte.'),
      h('button', { class: 'btn', type: 'button', onclick: () => render() }, 'Annulla'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => submit(false) }, 'Sì, consegna'));
  }

  render();
  if (!state.result) startClock();
  else opts.setClock(null);
  return { stop: () => { alive = false; timer?.stop(); } };
}
