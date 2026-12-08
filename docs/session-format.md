# Session JSON Format

This document describes the complete JSON schema for a CILS exam session file.
AI agents generating sessions should follow this spec exactly.

---

## Top-level structure

```jsonc
{
  "id": "YYYY-MM",          // string — session identifier, e.g. "2014-06"
  "label": "...",           // string — human-readable label, e.g. "CILS C1 · Giugno 2014"
  "level": "C1",            // string — CILS level (B1, B2, C1, C2)
  "sections": {
    "ascolto":   { ... },   // listening comprehension
    "lettura":   { ... },   // reading comprehension
    "strutture": { ... },   // grammar / vocabulary
    "scritta":   { ... },   // written production
    "orale":     { ... }    // oral production
  }
}
```

---

## Section object

Every section shares this wrapper:

```jsonc
{
  "timeLimitMin": 40,       // integer — time limit in minutes for simulation mode
  "prove": [ ... ],         // array of exercise objects (see below)

  // ascolto-only optional fields:
  "audioPlays": 2,          // integer — how many times audio may be played
  "note": "..."             // string — shown when audio is unavailable
}
```

---

## Exercise object (prova)

All exercises share these base fields:

```jsonc
{
  "id":           "ascolto-1",    // string — unique within the session
  "title":        "...",          // string — shown as section heading
  "type":         "mcq",          // string — exercise type (see variants below)
  "maxPoints":    7,              // integer — maximum score for this exercise
  "instructions": "..."          // string — instruction text shown to the student
}
```

The remaining fields depend on `type`.

---

## Exercise types

### `mcq` — Multiple choice (one correct answer)

```jsonc
{
  "type": "mcq",
  "scoring": { "correct": 1, "wrong": 0 },   // points per correct/wrong answer
  "passage": {                                 // optional reading passage
    "title": "...",
    "paragraphs": [ "...", "..." ]
  },
  "audio": { "url": "/_blob/<id>" },          // ascolto only; omit for lettura
  "items": [
    {
      "n": 1,
      "stem": "Nel testo si parla di",
      "options": {
        "A": "...",
        "B": "...",
        "C": "...",
        "D": "..."
      },
      "answer": "B"                           // "A" | "B" | "C" | "D"
    }
  ]
}
```

---

### `select` — Choose N correct statements

```jsonc
{
  "type": "select",
  "scoring": { "correct": 1, "wrong": -0.5 },
  "answer": [3, 5, 7, 9, 11, 13, 14],        // array of correct item numbers
  "passage": { ... },                          // optional
  "audio":   { "url": "..." },                 // ascolto only
  "items": [
    { "n": 1, "text": "Affermazione 1." },
    { "n": 2, "text": "Affermazione 2." }
    // typically 15 items, choose 6 or 7
  ]
}
```

---

### `cloze` — Fill-in-the-blank (verb conjugation / free write)

```jsonc
{
  "type": "cloze",
  "scoring": { "correct": 1, "wrong": 0 },
  "text": "Davide tra poco (compiere) {{1}} anni. Gli (vietare) {{2}} di fare sport.",
  //       ^ verb hint in parentheses before each {{N}} gap
  //         both orders work: "(verb) {{N}}" or "{{N}} (verb)"
  "items": [
    {
      "n": 1,
      "accept": ["compie", "compirà"]   // array of accepted answers (case-insensitive)
    },
    {
      "n": 2,
      "accept": ["vietano", "è vietato"]
    }
  ]
}
```

**Verb hint convention:**  
When the exercise instructions say *"scrivi la forma corretta del verbo tra parentesi"*,
embed the infinitive in the `text` string immediately before the `{{N}}` placeholder:
`(infinitive) {{N}}`.

---

### `writing` — Written production

```jsonc
{
  "type": "writing",
  "maxPoints": 15,
  "minWords": 180,
  "maxWords": 220,
  "prompts": [
    {
      "id": "scritta-1a",
      "title": "Testo 1",
      "text": "Scrivi un articolo su..."
    },
    {
      "id": "scritta-1b",
      "title": "Testo 2",
      "text": "Scrivi una lettera..."
    }
  ]
}
```

The student chooses one prompt. `minWords` / `maxWords` are displayed as a guide.

---

### `oral` — Oral production

```jsonc
{
  "type": "oral",
  "maxPoints": 30,
  "tasks": [
    {
      "id": "orale-1",
      "title": "Monologo",
      "instructions": "Scegli uno dei due argomenti e parla per 4–5 minuti.",
      "options": [
        { "id": "A", "text": "Il ruolo dei social media nella società contemporanea." },
        { "id": "B", "text": "L'importanza del volontariato per i giovani." }
      ]
    },
    {
      "id": "orale-2",
      "title": "Conversazione",
      "instructions": "Leggi il documento e discuti con l'esaminatore.",
      "document": "Testo di stimolo per la conversazione..."
    }
  ]
}
```

---

## Audio assets

Audio URLs use the artifact asset store path `/_blob/<id>`.
When a session's audio is not available, set `"audio": { "url": "" }` and add
`"note": "Audio non disponibile."` to the section object.

The player auto-detects the actual format from magic bytes and handles MP3 files
uploaded as `video/mp4` (a common case with the CILS asset store).

---

## `data/sessions/index.json`

The home screen reads this catalogue:

```jsonc
[
  {
    "id": "2014-06",
    "label": "CILS C1 · Giugno 2014",
    "complete": {
      "ascolto":   true,
      "lettura":   true,
      "strutture": true,
      "scritta":   true,
      "orale":     true
    },
    "notes": "Optional note shown on the session card."  // omit if not needed
  }
]
```

---

## Generating sessions with an AI agent

Minimal prompt to generate a valid session JSON:

> "Generate a CILS C1 exam session JSON for session `YYYY-MM`.  
> Follow the schema in `docs/session-format.md` exactly.  
> Use Italian throughout. All exercise answers must be internally consistent with their passages/texts."

Tips:
- Always include all five sections.
- For `cloze` with *"verbo tra parentesi"* instructions, embed `(infinitive) {{N}}` in `text` for every gap.
- `select` exercises typically have 15 items; the `answer` array lists the 6 or 7 correct ones.
- Keep `accept` arrays for `cloze` items complete — include all morphologically valid forms.
