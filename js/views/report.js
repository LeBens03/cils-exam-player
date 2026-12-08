// Final report for a simulation attempt.
import { h, SECTION_LABEL, fmtPts } from '../dom.js';
import { SECTION_KEYS } from '../schema.js';
import { PASS_MARK } from '../scoring.js';
import { getAttempt } from '../store.js';
import { feedbackEl } from './writing.js';

export async function mountReport(root, { attemptId, index, loadSession, crumb }) {
  const a = await getAttempt(attemptId);
  if (!a) {
    root.replaceChildren(h('div', { class: 'note bad' }, 'Risultato non trovato.'), h('a', { class: 'btn', href: '#home' }, 'Torna alla home'));
    return;
  }
  const session = await loadSession(a.sessionId);
  crumb.textContent = `${session.label} · Risultato`;
  const secs = SECTION_KEYS.map((k) => [k, a.sections?.[k]]);
  const total = secs.reduce((s, [, v]) => s + (v?.scaled ?? 0), 0);
  const allPassed = secs.every(([, v]) => v?.passed);

  root.replaceChildren(...[
    h('div', { class: 'stack' },
      h('div', { class: 'eyebrow' }, `${session.label} · Simulazione del ${new Date(a.finishedAt).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}`),
      h('h1', {}, 'Risultato della simulazione')),
    h('section', { class: 'panel' },
      h('div', { class: 'row' },
        h('div', { class: 'score' }, h('span', { class: 'big' }, fmtPts(total)), h('span', { class: 'muted' }, '/ 100')),
        h('span', { class: `chip ${allPassed ? 'ok' : 'bad'}` }, allPassed ? 'Esame superato' : 'Esame non superato')),
      h('p', { class: 'small muted' }, `Per ottenere la certificazione devi raggiungere almeno ${PASS_MARK}/20 in ognuna delle cinque prove.`),
      a.incomplete ? h('div', { class: 'note' }, 'Alcune prove non sono state corrette da Claude e contano 0 punti.') : null,
      h('div', { class: 'scroll-x' }, h('table', { class: 'hist' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Prova'), h('th', { class: 'num' }, 'Punteggio'), h('th', {}, 'Esito'))),
        h('tbody', {}, secs.map(([k, v]) => h('tr', {},
          h('td', {}, h('a', { href: `#det-${k}`, onclick: (e) => { e.preventDefault(); document.getElementById(`det-${k}`)?.scrollIntoView({ behavior: 'smooth' }); } }, SECTION_LABEL[k])),
          h('td', { class: 'num' }, v ? `${fmtPts(v.scaled)} / 20` : '–'),
          h('td', {}, v ? h('span', { class: `chip ${v.passed ? 'ok' : 'bad'}` }, v.passed ? 'superata' : 'non superata') : h('span', { class: 'chip warn' }, 'non sostenuta')))))))),
    secs.filter(([, v]) => v).map(([k, v]) => detailEl(k, v, session)),
    h('div', { class: 'foot' },
      h('a', { class: 'btn', href: `#sim-${a.sessionId}` }, 'Nuova simulazione'),
      h('a', { class: 'btn primary', href: '#home' }, 'Torna alla home')),
  ].flat().filter(Boolean));
}

function detailEl(k, v, session) {
  const sec = session.sections[k];
  let body;
  if (['ascolto', 'lettura', 'strutture'].includes(k)) {
    body = h('div', { class: 'stack' },
      (v.prove ?? []).map((p) => {
        const prova = sec.prove.find((x) => x.id === p.id);
        const wrong = p.items.filter((i) => i.correct === false);
        return h('div', { class: 'stack' },
          h('div', { class: 'row' }, h('h3', {}, prova?.title ?? p.id), h('span', { class: 'chip' }, h('span', { class: 'num' }, `${fmtPts(p.points)} / ${fmtPts(p.max)}`))),
          wrong.length && prova?.type !== 'select'
            ? h('p', { class: 'small muted' }, `Da rivedere: ${wrong.map((i) => `${i.n} (${i.given ?? '–'} → ${String(i.expected).toLowerCase()})`).join(', ')}`)
            : null,
          p.ungraded ? h('p', { class: 'small muted' }, 'Trasformazioni non valutate.') : null);
      }),
      v.gradingError ? h('div', { class: 'note bad' }, v.gradingError) : null,
      h('p', { class: 'small' }, h('a', { href: `#p-${session.id}-${k}` }, 'Rifai questa sezione in modalità pratica')));
  } else {
    body = h('div', { class: 'stack' }, sec.tasks.map((t, i) => {
      const fb = v.feedback?.[t.id];
      const ans = v.answers?.[t.id];
      return h('div', { class: 'stack' },
        h('h3', {}, `Prova n. ${i + 1}`),
        k === 'scritta' && ans ? h('p', { class: 'small muted' }, `Traccia: ${t.topics[ans.topic]}`) : null,
        k === 'orale' && ans?.prompt != null ? h('p', { class: 'small muted' }, t.prompts[ans.prompt]) : null,
        fb ? feedbackEl(fb, k === 'scritta' ? ans?.text ?? '' : null) : h('p', { class: 'muted' }, 'Non corretta.'));
    }));
  }
  return h('section', { class: 'panel', id: `det-${k}` },
    h('div', { class: 'row' }, h('h2', {}, SECTION_LABEL[k]), h('span', { class: `chip ${v.passed ? 'ok' : 'bad'}` }, h('span', { class: 'num' }, `${fmtPts(v.scaled)} / 20`))),
    body);
}
