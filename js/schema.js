// Validates a CILS session object against the pinned shape (see plan "Session JSON").
// Returns a list of human-readable errors; an empty list means valid.

export const SECTION_KEYS = ['ascolto', 'lettura', 'strutture', 'scritta', 'orale'];
export const OBJECTIVE_SECTIONS = ['ascolto', 'lettura', 'strutture'];
export const PROVA_TYPES = ['mcq', 'select', 'truefalse', 'order', 'cloze', 'cloze_mcq', 'transform'];
const LETTERS = ['A', 'B', 'C', 'D'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string';

function gapNumbers(text) {
  return [...String(text ?? '').matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
}

function checkOptions(id, item, errs) {
  if (!item.options || typeof item.options !== 'object') {
    errs.push(`${id} item ${item.n}: options missing`);
    return;
  }
  if (!Object.keys(item.options).includes(item.answer)) {
    errs.push(`${id} item ${item.n}: answer "${item.answer}" not in options`);
  }
}

function checkProva(sectionKey, prova, errs) {
  const id = prova?.id ?? `${sectionKey}-?`;
  for (const f of ['id', 'title', 'instructions', 'type']) {
    if (!isStr(prova?.[f])) errs.push(`${id}: ${f} missing`);
  }
  if (!isNum(prova?.maxPoints)) errs.push(`${id}: maxPoints missing`);
  if (!PROVA_TYPES.includes(prova?.type)) {
    errs.push(`${id}: unknown type "${prova?.type}"`);
    return;
  }
  const items = Array.isArray(prova.items) ? prova.items : [];
  if (!items.length) errs.push(`${id}: items missing`);
  if (sectionKey === 'ascolto' && !prova.audio) errs.push(`${id}: audio missing`);

  switch (prova.type) {
    case 'mcq':
      items.forEach((it) => {
        if (!isStr(it.stem)) errs.push(`${id} item ${it.n}: stem missing`);
        checkOptions(id, it, errs);
      });
      break;
    case 'cloze_mcq':
    case 'cloze': {
      const gaps = gapNumbers(prova.text);
      const ns = items.map((it) => it.n);
      if (gaps.length !== ns.length || gaps.some((g) => !ns.includes(g))) {
        errs.push(`${id}: text has ${gaps.length} gaps but ${ns.length} items`);
      }
      items.forEach((it) => {
        if (prova.type === 'cloze') {
          if (!Array.isArray(it.accept) || !it.accept.length) errs.push(`${id} item ${it.n}: accept missing`);
        } else {
          checkOptions(id, it, errs);
        }
      });
      break;
    }
    case 'truefalse':
    case 'select': {
      const ns = new Set(items.map((it) => it.n));
      if (!Array.isArray(prova.answer) || !prova.answer.length) {
        errs.push(`${id}: answer list missing`);
      } else {
        prova.answer.filter((a) => !ns.has(a)).forEach((a) => errs.push(`${id}: answer ${a} is not a statement number`));
      }
      break;
    }
    case 'order': {
      const letters = items.map((it) => it.letter);
      const ans = prova.answer ?? {};
      const positions = letters.map((l) => ans[l]);
      const sorted = [...positions].sort((a, b) => a - b);
      const ok = sorted.length === letters.length && sorted.every((p, i) => p === i + 1)
        && Object.keys(ans).length === letters.length;
      if (!ok) errs.push(`${id}: answer must be a permutation 1..${letters.length}`);
      items.filter((it) => it.fixedPosition != null && ans[it.letter] !== it.fixedPosition)
        .forEach((it) => errs.push(`${id}: fixed part ${it.letter} disagrees with answer`));
      break;
    }
    case 'transform':
      items.forEach((it) => {
        for (const f of ['source', 'starter', 'model']) {
          if (!isStr(it[f])) errs.push(`${id} item ${it.n}: ${f} missing`);
        }
      });
      break;
  }
}

function checkRubric(id, rubric, errs) {
  if (!Array.isArray(rubric) || !rubric.length) {
    errs.push(`${id}: rubric missing`);
    return;
  }
  rubric.forEach((r) => {
    if (!isStr(r.key) || !isStr(r.label) || !isNum(r.max)) errs.push(`${id}: bad rubric entry`);
  });
}

export function validateSession(s) {
  const errs = [];
  if (!s || typeof s !== 'object') return ['session is not an object'];
  for (const f of ['id', 'label', 'level']) if (!isStr(s[f])) errs.push(`${f} missing`);
  const sections = s.sections ?? {};
  for (const key of SECTION_KEYS) {
    const sec = sections[key];
    if (!sec) {
      errs.push(`sections.${key} missing`);
      continue;
    }
    if (!isNum(sec.timeLimitMin)) errs.push(`sections.${key}.timeLimitMin missing`);
    if (OBJECTIVE_SECTIONS.includes(key)) {
      if (!Array.isArray(sec.prove) || !sec.prove.length) errs.push(`sections.${key}.prove missing`);
      else sec.prove.forEach((p) => checkProva(key, p, errs));
    } else {
      if (!Array.isArray(sec.tasks) || !sec.tasks.length) {
        errs.push(`sections.${key}.tasks missing`);
        continue;
      }
      sec.tasks.forEach((t) => {
        const id = t.id ?? `${key}-?`;
        if (!isStr(t.instructions)) errs.push(`${id}: instructions missing`);
        checkRubric(id, t.rubric, errs);
        if (key === 'scritta') {
          if (!isNum(t.minWords) || !isNum(t.maxWords)) errs.push(`${id}: word range missing`);
          if (!Array.isArray(t.topics) || !t.topics.length) errs.push(`${id}: topics missing`);
        } else {
          if (!['interazione', 'monologo'].includes(t.kind)) errs.push(`${id}: kind must be interazione|monologo`);
          if (!Array.isArray(t.prompts) || !t.prompts.length) errs.push(`${id}: prompts missing`);
        }
      });
    }
  }
  if (sections.ascolto && !isNum(sections.ascolto.audioPlays)) errs.push('sections.ascolto.audioPlays missing');
  if (sections.strutture && !isNum(sections.strutture.rawMax)) errs.push('sections.strutture.rawMax missing');
  return errs;
}
