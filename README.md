# CILS Exam Player

An open-source, zero-dependency browser app for practising CILS Italian-language certification exams.

No server, no build step. Drop in a session JSON and go.

## Features

- **Practice mode** — work through exercises at your own pace with instant feedback
- **Simulation mode** — timed full-exam simulation matching real CILS conditions
- **All exercise types** — MCQ, cloze (fill-in-the-blank), statement-select, dictation, writing, oral
- **Audio support** — plays MP3 listening tracks (auto-detects format from magic bytes)
- **Score report** — section-by-section breakdown with correct/wrong counts
- **Persistent answers** — saves progress to localStorage between sessions

## Quick start

```bash
# Serve locally (required for audio and ES-module imports)
npx serve .

# Or use Python
python3 -m http.server 8080
```

Then open `http://localhost:3000` (or `8080`).

## Adding your own exam sessions

1. Create a session JSON following [`docs/session-format.md`](docs/session-format.md)
2. Drop it in `data/sessions/YYYY-MM.json`
3. Add an entry to `data/sessions/index.json`

An annotated example is at [`data/sessions/example.json`](data/sessions/example.json).

## Project structure

```
index.html            — single-page app shell (no framework)
js/
  app.js             — router & section navigator
  dom.js             — h() DOM helper (createElement with flat children)
  grading.js         — answer-checking for all exercise types
  scoring.js         — section score calculation
  schema.js          — JSON validation & normalisation
  store.js           — localStorage persistence
  timer.js           — countdown timer
  runtime.js         — artifact runtime shim
  views/
    home.js          — session picker & section cards
    objective.js     — renders MCQ, cloze, select, dictation
    writing.js       — written production prompts
    oral.js          — oral production tasks with audio cues
    sim.js           — timed simulation mode
    report.js        — results breakdown
data/
  sessions/
    index.json       — session catalogue (shown on home screen)
    example.json     — annotated example session
docs/
  session-format.md  — full JSON schema reference for AI agents & contributors
```

## Session JSON format

See [`docs/session-format.md`](docs/session-format.md) for the complete specification with every field, type, and exercise variant documented.

## Credits

App built by [@tahatravels\_](https://www.instagram.com/tahatravels_/).

Exam content is copyright © Università per Stranieri di Siena (CILS).  
This repository contains **no exam data** — you must supply your own session JSONs.

## License

MIT — the app code is free to use, modify, and redistribute.  
Exam content you add remains subject to its original copyright.
