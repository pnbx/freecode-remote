#!/usr/bin/env node
/* A stand-in for the freecode TUI, so the remote can be tested without the real CLI.
   Emulates: streaming replies, tool step lines, a permission dialog, Esc interrupt,
   \r spinner redraws, SGR color, and Ctrl+C exit. */

const OUT = process.stdout;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  lime: (s) => `\x1b[38;5;191m${s}\x1b[0m`,
  blue: (s) => `\x1b[36m${s}\x1b[0m`,
  amber: (s) => `\x1b[33m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`
};

const folder = process.cwd();
let buffer = "";
let working = false;
let permission = null;
let interrupted = false;

function drawHeader() {
  OUT.write("\x1b[2J\x1b[H");
  OUT.write(`${c.bold("freecode")} ${c.dim("(mock TUI)")}\n`);
  OUT.write(c.dim(`${folder}\n`));
  OUT.write(c.dim("────────────────────────────────────────────\n"));
  OUT.write(`${c.dim("Type a prompt, or Ctrl+C to quit.")}\n\n`);
}

function statusLine(busy) {
  const left = busy ? `${c.amber("esc")} ${c.dim("interrupt")}` : `${c.dim("enter")} ${c.dim("send")}`;
  const right = c.dim("ctrl+p commands   shift+tab agent");
  OUT.write(`\n${left}${c.dim("   ·   ")}${right}\n`);
}

async function stream(text) {
  working = true;
  interrupted = false;
  statusLine(true);

  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧"];
  let frame = 0;
  const spinner = setInterval(() => {
    OUT.write(`\r${c.dim(frames[frame++ % frames.length] + " working…")}\x1b[K`);
  }, 90);

  await sleep(420);
  clearInterval(spinner);
  OUT.write("\r\x1b[K");

  const words = text.split(/(\s+)/);
  for (const word of words) {
    if (interrupted) break;
    OUT.write(word);
    await sleep(14);
  }
  OUT.write("\n");
  working = false;
  return !interrupted;
}

async function toolLine(verb, path, diff) {
  const pad = verb.padEnd(6, " ");
  OUT.write(`${c.dim(pad)} ${c.blue(path)}${diff ? `  ${c.green(diff)}` : ""}\n`);
  await sleep(280);
}

function askPermission(command) {
  return new Promise((resolve) => {
    permission = { options: ["Allow once", "Always allow", "Reject"], selected: 0, resolve };
    OUT.write(`\n${c.amber("Permission required")}\n`);
    OUT.write(`${c.dim("run")} ${command}\n`);
    // reserve the option rows so re-renders land on the right lines
    OUT.write("\n\n\n");
    renderOptions();
  });
}

function renderOptions() {
  OUT.write("\x1b[3A");
  for (let i = 0; i < 3; i += 1) {
    const label = permission.options[i];
    const active = i === permission.selected;
    OUT.write(`\x1b[2K${active ? c.lime(`› ${label}`) : c.dim(`  ${label}`)}\n`);
  }
}

function closePermission(choice) {
  const pending = permission;
  permission = null;
  // cursor sits after the last option row; wipe the whole dialog block
  OUT.write(`\x1b[6A\x1b[0J`);
  OUT.write(`${c.dim("permission:")} ${choice}\n\n`);
  pending.resolve(choice);
}

async function helpWanted(prompt) {
  OUT.write(`\n${c.bold("freecode")}\n`);
  OUT.write("I'm a mock, standing in for the real CLI.\n");
  OUT.write(`You said: ${c.dim(prompt)}\n\n`);
  OUT.write(`${c.dim("In the real thing, this is where the agent replies.")}\n`);
  statusLine(false);
}

const TOOLS = [
  ["read", "package.json"],
  ["read", "src/index.html"],
  ["write", "src/app.js", "+42 −0"],
  ["run", "npm test", "3 passed"]
];

async function handle(prompt) {
  const text = prompt.trim();
  OUT.write(`\n${c.dim("›")} ${text}\n\n`);

  if (/^(hi|hello|hey|help|\?)$/i.test(text)) {
    await helpWanted(text);
    return;
  }

  const wantsPermission = /\b(npm install|run|delete|rm|publish|deploy)\b/i.test(text);
  const ok = await stream(
    `Working on “${text}”. I'll keep it to one page and one interaction, check what is already there, then make the smallest change that helps.`
  );
  if (!ok) {
    OUT.write(`${c.amber("✓ interrupted")}\n`);
    statusLine(false);
    return;
  }

  for (const [verb, path, diff] of TOOLS.slice(0, 2 + (text.length % 3))) {
    await toolLine(verb, path, diff);
  }

  if (wantsPermission) {
    const choice = await askPermission("npm install left-pad");
    if (choice === "Reject") {
      OUT.write(`${c.dim("Skipped that command.")}\n`);
    } else {
      OUT.write(`${c.dim("Running…")}\n`);
      await sleep(500);
      OUT.write(`${c.green("added 1 package")}\n`);
    }
  }

  OUT.write(`\n${c.green("✓")} ${c.bold("First pass is in place.")}\n`);
  OUT.write(`${c.dim("Ask for a change, or say what looks wrong.")}\n`);
  statusLine(false);
}

function onKey(str) {
  if (permission) {
    if (str.includes("\x1b[B")) {
      permission.selected = Math.min(2, permission.selected + 1);
      renderOptions();
    } else if (str.includes("\x1b[A")) {
      permission.selected = Math.max(0, permission.selected - 1);
      renderOptions();
    } else if (str.includes("\r") || str.includes("\n")) {
      closePermission(permission.options[permission.selected]);
    }
    return;
  }

  if (str.includes("\x03")) {
    OUT.write(`\n${c.dim("─".repeat(44))}\n`);
    OUT.write(`${c.dim("session: ses_mock123")}\n`);
    OUT.write(`${c.dim("continue with:")} freecode -s ses_mock123\n`);
    process.exit(0);
  }

  if (str.includes("\x1b")) {
    if (working) interrupted = true;
    return;
  }

  for (const ch of str) {
    if (ch === "\r" || ch === "\n") {
      const prompt = buffer;
      buffer = "";
      if (prompt.trim() && !working) handle(prompt);
      else if (working) OUT.write(`${c.amber("queued")}\n`);
    } else if (ch === "\x7f" || ch === "\b") {
      buffer = buffer.slice(0, -1);
    } else if (ch >= " ") {
      buffer += ch;
    }
  }
}

if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", onKey);

drawHeader();
statusLine(false);

process.on("SIGTERM", () => process.exit(0));
