# Contributing

Thanks for taking a look. This project is small on purpose: plain Node, plain
HTML/CSS/JS, no build step.

## Getting set up

```bash
cd remote          # or the repo root, if you cloned just this project
npm install
npm test
npm run demo       # starts the bridge against the bundled mock TUI
```

Open the printed link (or scan the QR code) and you should see the chat view.

`--demo` runs `mock-freecode.mjs` instead of the real CLI, so you can work on the
whole pipeline without installing freecode.

## Where things live

| Area | File |
| --- | --- |
| HTTP, SSE, token gate, endpoints | `bridge.mjs` |
| PTY lifecycle, key sequences, state | `lib/session.mjs` |
| Terminal emulation | `lib/vt.mjs` |
| Screen → chat heuristics | `lib/classify.mjs` |
| Phone UI | `web/app.js`, `web/app.css`, `web/index.html` |
| Stand-in TUI | `mock-freecode.mjs` |

## The one rule that matters

**`lib/classify.mjs` is a guest in someone else's UI.** It reads a screen it does
not control. When freecode changes its layout, chat items will drift. Fix the
patterns there, not in the UI, and add a test that uses the new rows verbatim.

If a screen cannot be parsed, the answer is never "hide it" — the raw screen view
is the escape hatch and must keep working.

## Tests

```bash
npm test
```

`test/vt.test.mjs` covers the terminal model (cursor movement, erase, colours,
alternate screen, split escape sequences). `test/classify.test.mjs` covers the
transcript heuristics using real screen rows.

The suite has no dependencies — it imports only `lib/*.mjs` — so CI runs it
without `npm install`.

## Changing the protocol

The endpoints in `bridge.mjs` are documented at the bottom of the README. If you
add one, say whether it needs the token (all of them do), what it returns, and
what the phone does when it fails.

## Screenshots

`screenshots/` is generated with `shot.mjs`, which drives headless Edge over the
DevTools protocol:

```bash
node shot.mjs "http://localhost:8787/?t=demo123" screenshots/chat.png "First pass is in place" "build a focus timer"
```

Arguments are: URL, output path, text to wait for, prompt to send, and an
optional trailing `raw` to capture the terminal view.
