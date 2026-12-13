/* Screen-scraping heuristics.
   Converts a TUI's text rows into chat items.

   freecode's CLI has no API — the docs say scripting it is unsupported — so this
   is deliberately a "best effort" reader of the rendered screen. If their layout
   changes, tune the patterns here rather than in the UI. The raw screen view is
   always the ground truth. */

const PATTERNS = {
  permission: /permission required/i,
  option: /^\s*[>›❯»→]?\s*(allow once|always allow|reject)\s*$/i,
  selectedMark: /^\s*[>›❯»→]/,
  meta: /^\s*permission:\s*(.*)$/i,
  user: /^\s*[›❯>]\s*(\S.*)$/,
  done: /^\s*[✓✔]\s*(.*)$/,
  tool: /^\s*(read|write|edit|run|search|list|fetch|grep|glob|bash|apply|patch|delete|move|rename|ran command|write file|read file)\b\s*(\S.*)?$/i,
  toolDiff: /([+]\d+\s*[-−]\d+|[-−]\d+\s*[+]\d+|\d+ passed|\d+ failed)/i,
  statusBar: /^\s*(esc|ctrl\+|enter|↵|tab|shift\+tab)\b/i,
  divider: /^\s*[─━═—–_·•.\-_=~+*|:]+\s*$/,
  spinner: /^\s*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏|/\\-]\s*$/,
  boxEdge: /^\s*[│┃║|]\s*[│┃║|]?\s*$/,
  question: /\?\s*$/,
  // chrome that frames a TUI but is not part of the conversation
  chrome: [
    /^(type a prompt|start typing|ask .*anything)/i,
    /\b(send|quit)\b.*\b(quit|send|exit)\b/i,
    /\b(ctrl\+p|shift\+tab|ctrl\+x)\b/i,
    /\b(commands|agent|session)\b\s*$/i
  ],
  // a filesystem path sitting alone on a line
  barePath: /^([a-z]:\\|\/|~\/)[^\s]*$/i
};

const OPTION_LABELS = {
  "allow once": "Allow once",
  "always allow": "Always allow",
  reject: "Reject"
};

/**
 * @param {string[]} lines plain text rows, in order
 * @param {{selectedIndex?: number|null, cols?: number}} hints
 */
export function classify(lines, hints = {}) {
  const cols = hints.cols || 80;
  const raw = lines.map((line) => line.replace(/\s+$/, ""));
  const items = [];
  let permission = null;

  // Locate a permission dialog and cut it out of the transcript.
  const permStart = raw.findIndex((line) => PATTERNS.permission.test(line));
  let permEnd = -1;
  if (permStart !== -1) {
    const options = [];
    let selected = null;
    let end = permStart + 1;
    let context = "";
    for (let i = permStart + 1; i < Math.min(raw.length, permStart + 10); i += 1) {
      const line = raw[i];
      if (!line.trim()) { end = i; continue; }
      const match = PATTERNS.option.exec(line);
      if (match) {
        const label = OPTION_LABELS[match[1].toLowerCase()] || match[1];
        const isSelected = PATTERNS.selectedMark.test(line);
        if (isSelected) selected = options.length;
        options.push({ id: label.toLowerCase().replace(/\s+/g, "-"), label, selected: isSelected });
        end = i;
      } else if (!options.length) {
        context = context ? `${context} ${line.trim()}` : line.trim();
        end = i;
      } else {
        break;
      }
    }
    if (options.length) {
      permission = {
        visible: true,
        context,
        options,
        selected: selected ?? hints.selectedIndex ?? 0
      };
      permEnd = end;
    }
  }

  // Ignore the header block a TUI draws above the conversation.
  let start = raw.findIndex(
    (line) => PATTERNS.divider.test(line.trim()) || PATTERNS.user.test(line)
  );
  if (start === -1) start = 0;

  const body = raw.filter((line, index) => {
    if (index < start) return false;
    if (permission && index >= permStart && index <= permEnd) return false;
    return true;
  });

  /** @type {{text: string, full: boolean}[]} */
  let assistant = [];

  const flush = () => {
    if (!assistant.length) return;
    let text = "";
    assistant.forEach((line, index) => {
      const trimmed = line.text.trim();
      if (!trimmed) return;
      const isBullet = /^([-*•]|\d+\.)\s/.test(trimmed);
      if (index === 0) text = trimmed;
      else if (isBullet) text += `\n${trimmed}`;
      else if (assistant[index - 1].full) text += trimmed; // terminal wrap, not a space
      else text += ` ${trimmed}`;
    });
    text = text.replace(/[ \t]{2,}/g, " ").trim();
    if (text) push({ kind: "assistant", text });
    assistant = [];
  };

  const push = (item) => {
    const last = items[items.length - 1];
    if (last && last.kind === item.kind && last.text === item.text) return;
    items.push(item);
  };

  let busy = false;
  let status = "";

  for (const line of body) {
    const text = line.trim();
    if (!text) { flush(); continue; }
    if (PATTERNS.divider.test(text)) { flush(); continue; }
    if (PATTERNS.spinner.test(text)) continue;
    if (PATTERNS.boxEdge.test(text)) { flush(); continue; }
    if (PATTERNS.barePath.test(text)) { flush(); continue; }

    // The status bar must be checked before generic chrome: it is the only
    // place the busy hint ("esc interrupt") appears, and it also contains
    // ctrl+p, which the chrome filter would otherwise swallow first.
    if (PATTERNS.statusBar.test(text)) {
      flush();
      busy = /\besc\b/i.test(text) && /\binterrupt\b/i.test(text);
      status = text;
      continue;
    }

    if (PATTERNS.chrome.some((re) => re.test(text))) { flush(); continue; }

    const done = PATTERNS.done.exec(line);
    if (done) {
      flush();
      push({ kind: "done", text: done[1].trim() || "done" });
      continue;
    }

    const meta = PATTERNS.meta.exec(line);
    if (meta) {
      flush();
      push({ kind: "meta", text: meta[1].trim() || "resolved" });
      continue;
    }

    const user = PATTERNS.option.test(line) ? null : PATTERNS.user.exec(line);
    if (user) {
      flush();
      push({ kind: "user", text: user[1].trim() });
      continue;
    }

    const tool = PATTERNS.tool.exec(text);
    if (tool && tool[2] && !PATTERNS.question.test(text)) {
      flush();
      const diff = PATTERNS.toolDiff.exec(text);
      push({
        kind: "tool",
        text: text.replace(/\s{2,}/g, " ").trim(),
        diff: diff ? diff[1].trim() : ""
      });
      continue;
    }

    assistant.push({ text: line, full: line.length >= cols - 1 });
  }
  flush();

  // Keep the tail; the TUI scrollback can be long.
  const trimmed = items.slice(-400).map((item, index) => ({ ...item, id: index }));

  return { items: trimmed, permission, busy, status };
}
