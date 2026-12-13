import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../lib/classify.mjs";

const kinds = (result) => result.items.map((item) => item.kind);
const texts = (result) => result.items.map((item) => item.text);

test("recognises a user prompt line", () => {
  const r = classify(["› build a tip splitter"]);
  assert.deepEqual(kinds(r), ["user"]);
  assert.equal(r.items[0].text, "build a tip splitter");
});

test("drops TUI chrome above the conversation", () => {
  const r = classify([
    "freecode 0.9.1",
    "C:\\code\\app",
    "──────────────────",
    "Type a prompt, or Ctrl+C to quit.",
    "enter send   ·   ctrl+p commands   shift+tab agent",
    "› hello"
  ]);
  assert.deepEqual(kinds(r), ["user"]);
  assert.equal(r.items[0].text, "hello");
});

test("ignores the status bar and divider rules", () => {
  const r = classify(["› go", "─────", "esc interrupt · ctrl+p commands", "working"]);
  assert.deepEqual(kinds(r), ["user", "assistant"]);
});

test("joins wrapped lines without inserting a space", () => {
  const line = "0123456789".repeat(8); // exactly 80 columns
  const r = classify(["› go", `${line.slice(0, 80)}`, "tail"], { cols: 80 });
  const assistant = r.items.find((item) => item.kind === "assistant");
  assert.equal(assistant.text, `${line.slice(0, 80)}tail`);
});

test("keeps a real space between short lines", () => {
  const r = classify(["› go", "first line", "second line"], { cols: 80 });
  const assistant = r.items.find((item) => item.kind === "assistant");
  assert.equal(assistant.text, "first line second line");
});

test("tool lines become tool items with their diff split out", () => {
  const r = classify(["› go", "write  src/app.js  +42 −0"]);
  const tool = r.items.find((item) => item.kind === "tool");
  assert.equal(tool.kind, "tool");
  assert.equal(tool.diff, "+42 −0");
  assert.match(tool.text, /src\/app\.js/);
});

test("test output counts are recognised as diffs", () => {
  const r = classify(["› go", "run    npm test  3 passed"]);
  assert.equal(r.items.find((i) => i.kind === "tool").diff, "3 passed");
});

test("a done line ends the reply", () => {
  const r = classify(["› go", "✓ tip splitter is ready."]);
  assert.deepEqual(kinds(r), ["user", "done"]);
  assert.equal(r.items[1].text, "tip splitter is ready.");
});

test("detects a permission dialog with its three options", () => {
  const r = classify([
    "› please install",
    "Permission required",
    "run npm install left-pad",
    "> Allow once",
    "  Always allow",
    "  Reject"
  ]);
  assert.equal(r.permission.visible, true);
  assert.equal(r.permission.context, "run npm install left-pad");
  assert.deepEqual(
    r.permission.options.map((o) => o.label),
    ["Allow once", "Always allow", "Reject"]
  );
  assert.equal(r.permission.selected, 0);
});

test("tracks which permission option is highlighted", () => {
  // A real dialog always shows all three options in order.
  const r = classify([
    "Permission required",
    "run rm -rf build",
    "  Allow once",
    "  Always allow",
    "> Reject"
  ]);
  assert.equal(r.permission.selected, 2);
  assert.equal(r.permission.options[2].selected, true);
});

test("permission option lines are not mistaken for user prompts", () => {
  const r = classify([
    "Permission required",
    "run npm test",
    "> Allow once",
    "  Always allow",
    "  Reject"
  ]);
  assert.ok(!r.items.some((item) => item.kind === "user"));
});

test("a resolved permission shows as meta, not a prompt", () => {
  const r = classify(["› go", "permission: Always allow", "Running…"]);
  assert.ok(r.items.some((item) => item.kind === "meta" && item.text === "Always allow"));
  assert.ok(!r.items.some((item) => item.kind === "user" && /allow/i.test(item.text)));
});

test("busy is true only when the interrupt hint is showing", () => {
  assert.equal(classify(["› go", "esc interrupt · ctrl+p commands"]).busy, true);
  assert.equal(classify(["› go", "enter send · ctrl+p commands"]).busy, false);
});

test("no permission dialog means permission is null", () => {
  assert.equal(classify(["› go", "hello"]).permission, null);
});

test("ignores a bare filesystem path line", () => {
  const r = classify(["› go", "C:\\code\\my-app", "real content"]);
  assert.ok(!r.items.some((item) => /my-app/.test(item.text)));
  assert.ok(r.items.some((item) => item.text.includes("real content")));
});

test("deduplicates identical consecutive items", () => {
  const r = classify(["› go", "same", "", "same"]);
  const occurrences = r.items.filter((item) => item.text === "same").length;
  assert.equal(occurrences, 1);
});

test("bullet lists keep their line breaks", () => {
  const r = classify(["› go", "Steps:", "- read config", "- patch entry"]);
  const assistant = r.items.find((item) => item.kind === "assistant");
  assert.match(assistant.text, /- read config\n- patch entry/);
});

test("empty input is safe", () => {
  const r = classify([]);
  assert.deepEqual(r.items, []);
  assert.equal(r.permission, null);
});

test("a very long transcript is trimmed to the tail", () => {
  const lines = [];
  for (let i = 0; i < 500; i += 1) lines.push(`› prompt ${i}`);
  const r = classify(lines);
  assert.ok(r.items.length <= 400);
});
