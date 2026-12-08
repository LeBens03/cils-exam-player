// Prompt builders and result parsers for the parts Claude grades.
// Pure functions: the views pass prompts to `sample` / `sample.json`.

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export function wordCount(text) {
  return String(text ?? '')
    .replace(/['']/g, "' ")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function rubricLines(rubric) {
  return rubric.map((r) => `- "${r.key}": ${r.label} (da 0 a ${r.max} punti)`).join('\n');
}

const JSON_SHAPE_WRITING = `{
  "criteri": [{"key": "<chiave del criterio>", "punti": <numero>, "commento": "<1-2 frasi>"}],
  "testoCorretto": "<il testo del candidato con tutti gli errori corretti, senza riscriverlo da capo>",
  "errori": [{"originale": "<frammento sbagliato>", "corretto": "<forma corretta>", "spiegazione": "<breve regola>"}],
  "priorita": ["<3-5 consigli concreti su cosa migliorare per primo>"]
}`;

export function writingPrompt(task, topicIndex, text) {
  const topic = task.topics[topicIndex] ?? task.topics[0];
  return `Sei un esaminatore esperto della certificazione CILS, livello TRE – C1 (Università per Stranieri di Siena).
Valuta la produzione scritta di un candidato secondo i criteri ufficiali. Sii rigoroso come in un esame vero e scrivi tutto in italiano.

Consegna della prova: ${task.instructions}
Lunghezza richiesta: da ${task.minWords} a ${task.maxWords} parole (il testo ne ha ${wordCount(text)}).
Traccia scelta dal candidato: "${topic}"

Criteri e punteggi massimi:
${rubricLines(task.rubric)}

Usa mezzi punti se serve. Se il testo è fuori traccia o molto più corto del richiesto, penalizza l'efficacia comunicativa.
Elenca TUTTI gli errori (grammatica, lessico, ortografia, punteggiatura, registro).

Testo del candidato:
"""
${text}
"""

Rispondi solo con un oggetto JSON con questa forma:
${JSON_SHAPE_WRITING}`;
}

function parseGraded(raw, rubric, { skip = [] } = {}) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.criteri)) {
    return { ok: false, error: 'risposta senza criteri' };
  }
  const byKey = new Map(raw.criteri.map((c) => [c?.key, c]));
  const criteri = [];
  for (const r of rubric) {
    if (skip.includes(r.key)) {
      criteri.push({ key: r.key, label: r.label, max: r.max, punti: null, commento: 'Non valutabile da un testo scritto.' });
      continue;
    }
    const c = byKey.get(r.key);
    const p = Number(c?.punti);
    if (!c || !Number.isFinite(p)) return { ok: false, error: `criterio mancante: ${r.key}` };
    criteri.push({ key: r.key, label: r.label, max: r.max, punti: Math.min(Math.max(p, 0), r.max), commento: String(c.commento ?? '') });
  }
  return {
    ok: true,
    criteri,
    errori: Array.isArray(raw.errori) ? raw.errori.filter((e) => e && e.originale) : [],
    priorita: Array.isArray(raw.priorita) ? raw.priorita.map(String) : [],
  };
}

export function parseWritingResult(raw, task) {
  const g = parseGraded(raw, task.rubric);
  if (!g.ok) return g;
  const max = task.rubric.reduce((s, r) => s + r.max, 0);
  const totale = round(g.criteri.reduce((s, c) => s + c.punti, 0), 2);
  return {
    ok: true,
    value: { criteri: g.criteri, totale, max, testoCorretto: String(raw.testoCorretto ?? ''), errori: g.errori, priorita: g.priorita },
  };
}

export function transformPrompt(item, answer) {
  return `Sei un esaminatore CILS C1. Valuta una trasformazione di frase (prova di analisi delle strutture di comunicazione).
Il candidato doveva riscrivere la frase originale iniziando con le parole date, cambiando la struttura sintattica ma mantenendo lo stesso significato.

Frase originale: "${item.source}"
Inizio obbligatorio: "${item.starter}"
Soluzione di riferimento: "${item.model}"
Risposta del candidato: "${answer ?? ''}"

Punteggio: 1 = trasformazione giusta (anche se diversa dalla soluzione di riferimento); 0.5 = non completamente adeguata (piccolo errore o significato leggermente alterato); 0 = sbagliata o omessa.
Rispondi solo con JSON: {"punti": 0 | 0.5 | 1, "commento": "<una frase in italiano>"}`;
}

export function parseTransformResult(raw) {
  const p = Number(raw?.punti);
  if (![0, 0.5, 1].includes(p)) return { ok: false, error: 'punteggio non valido' };
  return { ok: true, value: { punti: p, commento: String(raw.commento ?? '') } };
}

function examinerInstructions(task, sessionLabel) {
  const role = task.kind === 'interazione'
    ? `È una prova di interazione faccia a faccia: interpreta il ruolo indicato dalla situazione e fai procedere la conversazione in modo naturale.`
    : `È una prova di parlato monodirezionale: il candidato espone l'argomento per 2-3 minuti. Presenta brevemente il tema e invita il candidato a cominciare; poi non intervenire nell'esposizione. Quando il candidato ha finito, ringrazia e chiudi la prova in una frase.`;
  return `Sei l'esaminatore della prova orale CILS livello TRE – C1 (sessione ${sessionLabel}).
${role}
Consegna della prova: ${task.instructions}
Materiale della prova:
${task.prompts.map((p) => `- ${p}`).join('\n')}

Regole: parla solo italiano; a ogni turno dì al massimo due frasi; non correggere e non valutare il candidato durante la prova; non uscire dal ruolo. Rispondi solo con le parole che diresti a voce, senza didascalie.
Inizia tu la prova.`;
}

/** history: [{role: 'examiner'|'candidate', text}] oldest first. Returns sample() turns. */
export function examinerMessages(task, sessionLabel, history) {
  const turns = [{ role: 'user', content: examinerInstructions(task, sessionLabel) }];
  for (const h of history) {
    turns.push({ role: h.role === 'examiner' ? 'assistant' : 'user', content: h.text });
  }
  if (turns.at(-1).role !== 'user') turns.push({ role: 'user', content: '(Il candidato resta in silenzio. Continua.)' });
  return turns;
}

export function oralFeedbackPrompt(task, transcript) {
  const scored = task.rubric.filter((r) => r.key !== 'pronuncia');
  const lines = transcript.map((t) => `${t.role === 'examiner' ? 'ESAMINATORE' : 'CANDIDATO'}: ${t.text}`).join('\n');
  return `Sei un esaminatore CILS C1. Valuta la prova orale del candidato (trascrizione automatica del parlato: ignora la punteggiatura e piccoli errori di trascrizione).
Tipo di prova: ${task.kind}. Consegna: ${task.instructions}

Criteri (la pronuncia non si valuta da una trascrizione):
${rubricLines(scored)}

Trascrizione:
"""
${lines}
"""

Scrivi tutto in italiano. Rispondi solo con JSON:
{"criteri": [{"key": "<chiave>", "punti": <numero>, "commento": "<1-2 frasi>"}],
 "errori": [{"originale": "<ciò che ha detto>", "corretto": "<forma corretta>", "spiegazione": "<breve regola>"}],
 "priorita": ["<3-5 consigli concreti>"]}`;
}

export function parseOralResult(raw, task) {
  const g = parseGraded(raw, task.rubric, { skip: ['pronuncia'] });
  if (!g.ok) return g;
  const scored = g.criteri.filter((c) => c.punti != null);
  const scoredMax = scored.reduce((s, c) => s + c.max, 0);
  const fullMax = task.rubric.reduce((s, r) => s + r.max, 0);
  const totale = round((scored.reduce((s, c) => s + c.punti, 0) * fullMax) / scoredMax, 1);
  return { ok: true, value: { criteri: g.criteri, totale, max: fullMax, errori: g.errori, priorita: g.priorita } };
}

/** Word-level LCS diff: [{t: 'same'|'del'|'add', w}] (deletions before additions at each change). */
export function diffWords(a, b) {
  const A = String(a ?? '').split(/\s+/).filter(Boolean);
  const B = String(b ?? '').split(/\s+/).filter(Boolean);
  const n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0;
  const dels = [], adds = [];
  const flush = () => { out.push(...dels.splice(0).map((w) => ({ t: 'del', w })), ...adds.splice(0).map((w) => ({ t: 'add', w }))); };
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { flush(); out.push({ t: 'same', w: A[i] }); i++; j++; }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { adds.push(B[j]); j++; }
    else { dels.push(A[i]); i++; }
  }
  flush();
  return out;
}

export function errorCopy(code) {
  switch (code) {
    case 'not_granted':
    case 'sampling_disabled':
    case 'not_declared':
    case 'capability_disabled':
    case 'capability_removed':
      return `Claude non ha il permesso di correggere in questa pagina. Puoi consentirlo dal menu Autorizzazioni dell'artifact.`;
    case 'rate_limited':
      return 'Troppe richieste a Claude in poco tempo o limite di utilizzo raggiunto. Riprova tra qualche minuto.';
    case 'session_expired':
      return 'La sessione è scaduta: accedi di nuovo a Claude e riprova.';
    case 'invalid_json':
      return 'La correzione è arrivata in un formato illeggibile. Riprova.';
    case 'cancelled':
      return 'Correzione annullata.';
    default:
      return 'Qualcosa è andato storto durante la correzione. Il tuo testo è salvato: riprova.';
  }
}
