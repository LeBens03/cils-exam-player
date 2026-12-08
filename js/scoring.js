// Pure marking functions for CILS C1 objective prove (rules from the official
// "Criteri di attribuzione dei punteggi").

export const PASS_MARK = 11;

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

const ACCENT_FROM_APOSTROPHE = { A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' };

export function normalizeAnswer(s) {
  let t = String(s ?? '')
    .replace(/[''ʼ`´]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleUpperCase('it-IT');
  // "perche'" / "poiche'" -> -CHÉ ; other vowel+apostrophe at word end -> grave accent
  t = t.replace(/CHE'(?=\s|$)/g, 'CHÉ');
  t = t.replace(/([AEIOU])'(?=\s|$)/g, (_, v) => ACCENT_FROM_APOSTROPHE[v]);
  return t;
}

const stripAccents = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

function blank(v) {
  return v == null || (typeof v === 'string' && v.trim() === '');
}

function scoreChoice(prova, answers, perCorrect) {
  const items = prova.items.map((it) => {
    const given = blank(answers[it.n]) ? null : answers[it.n];
    return { n: it.n, given, expected: it.answer, correct: given === it.answer };
  });
  const points = items.filter((i) => i.correct).length * perCorrect;
  return { points, items };
}

function scoreCloze(prova, answers) {
  const items = prova.items.map((it) => {
    const given = blank(answers[it.n]) ? null : String(answers[it.n]);
    const accepted = it.accept.map(normalizeAnswer);
    const g = given == null ? '' : normalizeAnswer(given);
    const correct = given != null && accepted.includes(g);
    const out = { n: it.n, given, expected: it.accept.join(' / '), correct };
    if (!correct && given != null && accepted.some((a) => stripAccents(a) === stripAccents(g))) out.note = 'accento';
    return out;
  });
  const points = items.filter((i) => i.correct).length * prova.scoring.correct;
  return { points, items };
}

function scoreSelect(prova, answers) {
  const key = new Set(prova.answer);
  const items = prova.items.map((it) => {
    const chosen = answers[it.n] === true;
    return { n: it.n, given: chosen, expected: key.has(it.n), correct: chosen === key.has(it.n) };
  });
  let pts = 0;
  for (const it of items) {
    if (!it.given) continue;
    pts += it.expected ? prova.scoring.correct : prova.scoring.wrong;
  }
  return { points: Math.min(Math.max(pts, 0), prova.maxPoints), items };
}

// 2017+ format: every statement is answered Vero/Falso; each matching answer earns scoring.correct.
function scoreTrueFalse(prova, answers) {
  const key = new Set(prova.answer);
  const items = prova.items.map((it) => {
    const given = answers[it.n] === 'V' || answers[it.n] === 'F' ? answers[it.n] : null;
    const expected = key.has(it.n) ? 'V' : 'F';
    return { n: it.n, given, expected, correct: given === expected };
  });
  return { points: items.filter((i) => i.correct).length * prova.scoring.correct, items };
}

function scoreOrder(prova, answers) {
  const key = prova.answer;
  const byPos = new Map();
  for (const [letter, pos] of Object.entries(answers)) {
    if (Number.isInteger(pos)) byPos.set(pos, letter);
  }
  let links = 0;
  const n = prova.items.length;
  for (let p = 1; p < n; p++) {
    const x = byPos.get(p);
    const y = byPos.get(p + 1);
    if (x && y && key[y] === key[x] + 1) links++;
  }
  const items = prova.items.map((it) => {
    const given = Number.isInteger(answers[it.letter]) ? answers[it.letter] : null;
    return { n: it.letter, given, expected: key[it.letter], correct: given === key[it.letter] };
  });
  return { points: links * prova.scoring.perLink, items };
}

function scoreTransform(prova, answers, judged) {
  const items = prova.items.map((it) => ({
    n: it.n,
    given: blank(answers[it.n]) ? null : answers[it.n],
    expected: it.model,
    correct: null,
    points: judged?.[it.n] ?? null,
  }));
  const points = items.reduce((s, i) => s + (i.points ?? 0), 0);
  return { points, items };
}

/**
 * @param prova   a Prova from the session JSON
 * @param answers keyed by item n (letter for `order`, boolean for `select`)
 * @param judged  optional {n: points} from Claude for `transform` items
 */
export function scoreProva(prova, answers = {}, judged = undefined) {
  let r;
  switch (prova.type) {
    case 'mcq':
      r = scoreChoice(prova, answers, prova.scoring.correct);
      break;
    case 'cloze_mcq':
      r = scoreChoice(prova, answers, prova.scoring.correct);
      break;
    case 'cloze':
      r = scoreCloze(prova, answers);
      break;
    case 'select':
      r = scoreSelect(prova, answers);
      break;
    case 'truefalse':
      r = scoreTrueFalse(prova, answers);
      break;
    case 'order':
      r = scoreOrder(prova, answers);
      break;
    case 'transform':
      r = scoreTransform(prova, answers, judged);
      break;
    default:
      throw new Error(`unknown prova type ${prova.type}`);
  }
  return { points: round(r.points), max: prova.maxPoints, items: r.items };
}

/** Converts prova results to the CILS 20-point scale for one section. */
export function scoreSection(sectionKey, provaResults, section) {
  const raw = round(provaResults.reduce((s, r) => s + (r.points ?? 0), 0));
  const scaled = sectionKey === 'strutture' && section?.rawMax
    ? round((raw * 20) / section.rawMax, 1)
    : round(raw, 1);
  return { raw, scaled, passed: scaled >= PASS_MARK };
}
