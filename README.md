# freecode remote

Use **freecode running on your computer** from your phone. Your PC does the work;
the phone is just the remote.

<p>
  <img src="screenshots/chat.png" width="250" alt="Chat view: a prompt, a reply, and tool rows with diffs" />
  <img src="screenshots/permission.png" width="250" alt="Permission dialog rendered as three large buttons" />
  <img src="screenshots/screen.png" width="250" alt="Raw terminal view with a key bar" />
</p>

> ## Early preview (v0.1.0)
>
> This works and is genuinely useful, but it is **not production ready**.
>
> - It was developed and tested against the bundled **mock TUI**, not the real
>   freecode CLI. The screen-reading patterns are informed guesses; the raw
>   screen view is the ground truth when they miss.
> - Traffic is **plain HTTP on your LAN** with a single shared token. Do not
>   expose it to the internet.
>
> Expect to tune `lib/classify.mjs` the first time you run it against a real
> session. If that is not something you want to do, this is not ready for you
> yet.

---

## What you get

- **A chat view** on your phone: your prompts, freecode's replies, tool rows with
  diffs (`write src/app.js +42 −0`), and a `✓` line when it finishes.
- **Permission prompts as buttons.** When freecode asks to run something, you get
  *Allow once* / *Always allow* / *Reject* — no typing `y` on a phone keyboard.
- **`esc` to interrupt** while it is working, from a single tap.
- **The raw terminal** whenever you want it, with `esc`, arrows, `tab`, `enter`,
  `ctrl+p`, `ctrl+c`. If the chat view ever lies, this does not.
- **Installable**: the link can be added to your home screen and opens fullscreen.

## How it works

freecode's CLI is interactive only. Its docs say *"It needs a real terminal
window, so piping input into it or running it from a script is unsupported."*
There is no API to call, so this project drives a real terminal and reads it:

```
  phone browser
       │  HTTP + SSE, token in the URL
       ▼
  bridge.mjs ─────────────► web/  chat UI, raw screen, key bar
       │
       ├─ lib/vt.mjs          bytes ──► rows of styled cells
       ├─ lib/classify.mjs    rows  ──► chat items + permission dialog
       │
       ▼
  PTY (ConPTY on Windows)
       │
       ▼
  freecode CLI ──► your project folder
```

Your prompt is written into the terminal, freecode renders its answer, and those
rendered rows are parsed back into a transcript. Nothing is simulated: every line
you see came out of the real TUI. Anything the parser cannot handle is still
readable in the screen view.

## Requirements

- **Node.js 20.11+** (developed on 22).
- **freecode installed and signed in** on the computer:

  ```bash
  npm install -g freecode-sh
  freecode login
  ```

- **Both devices on the same Wi-Fi.**

## Quick start

```bash
cd remote
npm install
node bridge.mjs
```

That runs `freecode` in the folder you started from and prints a QR code. Scan it
with your phone camera and you are talking to your PC.

Point it at a project instead, or pin the port and token:

```bash
node bridge.mjs --cwd "C:\code\my-app"
node bridge.mjs --cmd "freecode C:\code\my-app"
node bridge.mjs --port 8787 --token mytoken
```

No freecode installed yet? Try the whole thing against a stand-in TUI:

```bash
node bridge.mjs --demo
```

### Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--cmd` | `freecode` | Command to run. Quoted arguments are supported. |
| `--cwd` | current folder | Working directory for the session. |
| `--port` | `8787` | HTTP port. |
| `--token` | random | Access token. Also `FC_TOKEN`. |
| `--cols` / `--rows` | `84` / `32` | PTY size. Wider means fewer wraps. |
| `--demo` | off | Run `mock-freecode.mjs` instead of freecode. |

## Connect your phone

The bridge prints something like:

```
  On your phone     http://10.0.0.12:8787/?t=a1b2c3
```

Open it, then *Share → Add to Home Screen*. The `t` parameter is required: the API
answers `401` without it, so a neighbour on your network cannot send prompts to
your machine.

**Windows Firewall:** the first run usually asks whether Node may accept
connections. Allow it on private networks. If you dismissed the prompt, add the
rule yourself:

```powershell
New-NetFirewallRule -DisplayName "freecode remote" -Direction Inbound `
  -LocalPort 8787 -Protocol TCP -Action Allow -Profile Private
```

## Troubleshooting

| What you see | What is happening | Fix |
| --- | --- | --- |
| `'freecode' is not recognized…` and the ended panel says so | freecode is not on `PATH` | `npm install -g freecode-sh`, open a **new** terminal, restart the bridge |
| Phone says "Can't connect" but `localhost` works | Wrong network, or the firewall | Same Wi-Fi (not guest), allow Node in the firewall, check the IP printed |
| No QR code in the terminal | `qrcode` is not installed | `npm install` in the bridge folder |
| `no terminal (pipes)` in the status bar | `node-pty` failed to load | `npm install`, then `npm rebuild node-pty` |
| "freecode is busy — press esc to interrupt first" | The TUI is mid-answer and would swallow your text | Tap **esc · stop**, then send |
| "Choose an option above first" | A permission dialog is open | Answer it; a stray Enter would approve the highlighted choice |
| Chat items look wrong or missing | The screen layout differs from the patterns | Open **screen** to see the truth; tune `lib/classify.mjs` |
| Lines break mid-word, words run together | Narrow PTY wrapping | Start with `--cols 100 --rows 40` |
| Session ends immediately | freecode printed an error | Open **screen**; usually a missing `freecode login` |
| Prompt text appears twice | Typed too fast for the TUI | Resend; this is a known scraping-timing limit |

## Limitations

- **Parsing is heuristic.** `lib/classify.mjs` recognises a typical agent TUI. It
  is the only fragile part of the design, and the screen view exists for that
  reason.
- **Wrapped lines are rejoined by guesswork.** Using a wider `--cols` reduces it.
- **One session, one folder**, attached to one freecode instance.
- **No TLS, no accounts, no rate limiting.** See [SECURITY.md](SECURITY.md).
- **Windows is the tested platform.** The PTY layer also targets macOS and Linux,
  but that path has not been exercised.
- **Unofficial.** Not affiliated with or endorsed by freecode.

## Development

```bash
npm test          # 35 tests, no dependencies needed
npm run demo      # bridge against the mock TUI
node shot.mjs "http://localhost:8787/?t=demo123" shots/chat.png "First pass is in place" "build a focus timer"
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the layout and the one rule that
matters: fix the classifier, not the UI.

## Files

| Path | Purpose |
| --- | --- |
| `bridge.mjs` | HTTP + SSE server, token gate, `/api/*`, QR code |
| `lib/session.mjs` | PTY lifecycle, key sequences, state building |
| `lib/vt.mjs` | Small VT100/xterm screen model |
| `lib/classify.mjs` | Screen rows → chat items, permission detection |
| `web/` | Phone app (plain HTML/CSS/JS, installable) |
| `mock-freecode.mjs` | Stand-in TUI for `--demo` and tests |
| `test/` | VT and classifier tests |
| `shot.mjs` | Headless-Edge screenshot helper |

## API

Every endpoint needs the token (`?t=…` or `X-Token`), except the static page.

| Endpoint | Method | Body / notes |
| --- | --- | --- |
| `/api/state` | GET | transcript, status, permission, screen snapshot |
| `/api/stream` | GET | SSE: `state`, `tick`, `exit`, `notice` |
| `/api/screen` | GET | raw cells and text lines |
| `/api/prompt` | POST | `{ text }` — refused with 409 while a dialog is open |
| `/api/keys` | POST | `{ key: "esc" }` or `{ data: "\u001b" }` |
| `/api/permission` | POST | `{ index: 0 \| 1 \| 2 }` |
| `/api/command` | POST | `{ command }` — restart with a different command |
| `/api/resize` | POST | `{ cols, rows }` |
| `/api/restart` | POST | restart the session |
| `/api/ping` | GET | `{ ok, demo, authorized }` — no token needed |

## License

[MIT](LICENSE)
