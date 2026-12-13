import { test } from "node:test";
import assert from "node:assert/strict";
import { Screen } from "../lib/vt.mjs";

test("writes text and advances the cursor", () => {
  const s = new Screen(20, 4);
  s.write("hello");
  assert.equal(s.textLines()[0], "hello");
  assert.equal(s.cursor.c, 5);
});

test("carriage return and newline act on the cursor, not the text", () => {
  const s = new Screen(20, 4);
  s.write("abc\r\ndef");
  assert.deepEqual(s.textLines().slice(0, 2), ["abc", "def"]);
  assert.equal(s.cursor.r, 1);
});

test("cursor positioning via CSI H", () => {
  const s = new Screen(20, 4);
  s.write("\x1b[2;3Hok");
  assert.equal(s.textLines()[1], "  ok");
});

test("erase line clears only the requested part", () => {
  const s = new Screen(20, 4);
  s.write("abcdef\x1b[2;1H\x1b[K");
  assert.equal(s.textLines()[0], "abcdef");
  assert.equal(s.textLines()[1], "");
});

test("erase display mode 2 wipes the screen", () => {
  const s = new Screen(20, 4);
  s.write("something\nmore\n\x1b[2J");
  assert.deepEqual(s.textLines().filter(Boolean), []);
});

test("SGR colours are applied to cells", () => {
  const s = new Screen(10, 2);
  s.write("\x1b[31mred\x1b[0m plain");
  const row = s.snapshot().lines[0];
  assert.equal(row[0].fg, 1);
  assert.equal(row[0].ch, "r");
  assert.equal(row[4].fg, -1);
});

test("256-colour SGR is parsed", () => {
  const s = new Screen(10, 2);
  s.write("\x1b[38;5;196mx");
  assert.equal(s.snapshot().lines[0][0].fg, 196);
});

test("truecolor SGR is parsed", () => {
  const s = new Screen(10, 2);
  s.write("\x1b[38;2;10;20;30mx");
  assert.equal(s.snapshot().lines[0][0].fg, (10 << 16) | (20 << 8) | 30);
});

test("scrolling pushes rows into scrollback", () => {
  const s = new Screen(10, 3);
  s.write("one\ntwo\nthree\nfour");
  assert.equal(s.textLines().at(-1), "four");
  assert.ok(s.allLines().includes("one"));
  assert.ok(s.scrollback.length >= 1);
});

test("alternate screen restores the previous buffer", () => {
  const s = new Screen(20, 4);
  s.write("primary");
  s.write("\x1b[?1049h");
  s.write("alt view");
  assert.equal(s.textLines()[0], "alt view");
  assert.equal(s.alt, true);
  s.write("\x1b[?1049l");
  assert.equal(s.textLines()[0], "primary");
  assert.equal(s.alt, false);
});

test("a split escape sequence survives across writes", () => {
  const s = new Screen(20, 4);
  s.write("\x1b[3");
  s.write("1mX");
  assert.equal(s.snapshot().lines[0][0].fg, 1);
});

test("OSC sequences are skipped without printing", () => {
  const s = new Screen(20, 4);
  s.write("\x1b]0;window title\x07visible");
  assert.equal(s.textLines()[0], "visible");
});

test("resize keeps existing content", () => {
  const s = new Screen(10, 3);
  s.write("keep");
  s.resize(20, 5);
  assert.equal(s.textLines()[0], "keep");
  assert.equal(s.cols, 20);
});

test("resize clamps to sane bounds", () => {
  const s = new Screen(80, 24);
  s.resize(1, 1);
  assert.equal(s.cols, 20);
  assert.equal(s.rows, 6);
});

test("backspace moves the cursor back", () => {
  const s = new Screen(20, 2);
  s.write("ab\x08X");
  assert.equal(s.textLines()[0], "aX");
});

test("a permission dialog rendered with erase sequences reads cleanly", () => {
  const s = new Screen(40, 8);
  s.write("Permission required\nrun npm test\n\n\n\n");
  s.write("\x1b[4A");
  for (const [i, label] of ["Allow once", "Always allow", "Reject"].entries()) {
    s.write(`\x1b[2K${i === 0 ? "> " : "  "}${label}\n`);
  }
  const text = s.textLines().join("\n");
  assert.match(text, /Permission required/);
  assert.match(text, /> Allow once/);
  assert.match(text, /Reject/);
});
