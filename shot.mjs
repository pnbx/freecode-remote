/* Screenshot a URL via CDP, waiting for real conditions instead of network idle. */
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const url = process.argv[2] || "http://localhost:4174/";
const out = process.argv[3] || "cdp.png";
const waitFor = process.argv[4] || "";
const prompt = process.argv[5] || "";

const port = 9333;
const proc = spawn(EDGE, [
  "--headless=new",
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${process.env.TEMP}\\cdp-profile-${Date.now()}`,
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  "--window-size=440,900",
  "about:blank"
], { stdio: "ignore" });

let wsUrl = null;
for (let i = 0; i < 60; i += 1) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`);
    wsUrl = (await res.json()).webSocketDebuggerUrl;
    if (wsUrl) break;
  } catch {
    /* not up yet */
  }
  await sleep(250);
}
if (!wsUrl) {
  console.error("could not reach devtools");
  proc.kill();
  process.exit(1);
}

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));

let id = 0;
const pending = new Map();
const logs = [];
let sessionId = null;

ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    return;
  }
  if (msg.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(msg.params.type)) {
    logs.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
  }
  if (msg.method === "Runtime.exceptionThrown") {
    logs.push(`exception: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
  }
});

function send(method, params = {}, sid = sessionId) {
  const messageId = ++id;
  return new Promise((resolve, reject) => {
    pending.set(messageId, { resolve, reject });
    ws.send(JSON.stringify({ id: messageId, method, params, ...(sid ? { sessionId: sid } : {}) }));
  });
}

// attach to a fresh page target
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId: sid } = await send("Target.attachToTarget", { targetId, flatten: true });
sessionId = sid;

await send("Page.enable");
await send("Runtime.enable");
// Defaults match a phone in portrait; override with SHOT_W / SHOT_H, and set
// SHOT_MOBILE=0 for a desktop-width capture (e.g. a README on GitHub).
const shotW = Number(process.env.SHOT_W || 390);
const shotH = Number(process.env.SHOT_H || 844);
const shotMobile = process.env.SHOT_MOBILE !== "0";
await send("Emulation.setDeviceMetricsOverride", {
  width: shotW, height: shotH, deviceScaleFactor: 1, mobile: shotMobile
});

await send("Page.navigate", { url });

// wait for our app to be interactive
const ready = async () => {
  const res = await send("Runtime.evaluate", {
    expression: `(() => { const d = document; return d.getElementById('input') ? 'ready' : 'no'; })()`,
    returnByValue: true
  });
  return res.result.value === "ready";
};

for (let i = 0; i < 40; i += 1) {
  if (await ready()) break;
  await sleep(200);
}

if (prompt) {
  const escaped = JSON.stringify(prompt);
  // The app attaches its listeners after HTML parse, so a click can land too
  // early. Keep nudging until the user message shows up in the transcript.
  let sent = false;
  for (let attempt = 0; attempt < 12 && !sent; attempt += 1) {
    await send("Runtime.evaluate", {
      expression: `(() => {
        const d = document;
        const box = d.getElementById('input');
        if (!box) return 'no-input';
        if (d.querySelector('.item.user')) return 'sent';
        box.value = ${escaped};
        box.dispatchEvent(new Event('input', { bubbles: true }));
        d.getElementById('send').click();
        return 'clicked';
      })()`,
      returnByValue: true
    });
    await sleep(400);
    const check = await send("Runtime.evaluate", {
      expression: `(() => {
        const d = document;
        return !!d.querySelector('.item.user');
      })()`,
      returnByValue: true
    });
    sent = check.result.value === true;
  }
  if (!sent) console.log("warning: prompt never reached the transcript");
}

if (waitFor) {
  const escaped = JSON.stringify(waitFor);
  for (let i = 0; i < 60; i += 1) {
    const res = await send("Runtime.evaluate", {
      expression: `(() => {
        const d = document;
        return d.body.innerText.includes(${escaped}) ? 'yes' : 'no';
      })()`,
      returnByValue: true
    });
    if (res.result.value === "yes") break;
    await sleep(250);
  }
} else {
  await sleep(1200);
}

if (process.argv[6] === "raw") {
  await send("Runtime.evaluate", {
    expression: `document.getElementById('btn-raw').click()`
  });
  await sleep(1500);
}

const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
await writeFile(out, Buffer.from(shot.data, "base64"));

console.log("saved", out);
if (logs.length) console.log("console:\n" + logs.map((l) => "  " + l).join("\n"));
else console.log("console: clean");

ws.close();
proc.kill();
process.exit(0);
