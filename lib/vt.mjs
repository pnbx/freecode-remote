/* Minimal VT100/xterm screen model.
   Enough to render a TUI into rows of styled cells and to recover readable text. */

const DEFAULT = { ch: " ", fg: -1, bg: -1, bold: false, dim: false, inv: false };

function blank(attrs) {
  return { ch: " ", fg: attrs.fg, bg: attrs.bg, bold: attrs.bold, dim: attrs.dim, inv: attrs.inv };
}

export class Screen {
  constructor(cols = 80, rows = 24) {
    this.cols = cols;
    this.rows = rows;
    this.scrollback = [];
    this.maxScrollback = 4000;
    this.alt = false;
    this.savedScreen = null;
    this.cursor = { r: 0, c: 0, visible: true };
    this.attrs = { fg: -1, bg: -1, bold: false, dim: false, inv: false };
    this.grid = this.#makeGrid();
    this.pending = "";
  }

  #makeGrid() {
    return Array.from({ length: this.rows }, () =>
      Array.from({ length: this.cols }, () => blank(this.attrs))
    );
  }

  resize(cols, rows) {
    cols = Math.max(20, Math.min(200, cols | 0));
    rows = Math.max(6, Math.min(80, rows | 0));
    const next = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => {
        const old = this.grid[r]?.[c];
        return old ? { ...old } : blank(this.attrs);
      })
    );
    this.grid = next;
    this.cols = cols;
    this.rows = rows;
    this.cursor.r = Math.min(this.cursor.r, rows - 1);
    this.cursor.c = Math.min(this.cursor.c, cols - 1);
  }

  #scrollUp() {
    const gone = this.grid.shift();
    if (gone && !this.alt) {
      this.scrollback.push(rowText(gone));
      if (this.scrollback.length > this.maxScrollback) this.scrollback.shift();
    }
    this.grid.push(Array.from({ length: this.cols }, () => blank(this.attrs)));
  }

  #newline() {
    this.cursor.c = 0;
    this.cursor.r += 1;
    if (this.cursor.r >= this.rows) {
      this.cursor.r = this.rows - 1;
      this.#scrollUp();
    }
  }

  #put(ch) {
    if (this.cursor.c >= this.cols) {
      this.cursor.c = 0;
      this.cursor.r += 1;
      if (this.cursor.r >= this.rows) {
        this.cursor.r = this.rows - 1;
        this.#scrollUp();
      }
    }
    const row = this.grid[this.cursor.r];
    if (!row) return;
    row[this.cursor.c] = { ch, ...this.attrs };
    this.cursor.c += 1;
  }

  #eraseLine(mode) {
    const row = this.grid[this.cursor.r];
    if (!row) return;
    const from = mode === 1 ? 0 : this.cursor.c;
    const to = mode === 1 ? this.cursor.c : this.cols - 1;
    for (let c = from; c <= to; c += 1) row[c] = blank(this.attrs);
  }

  #eraseDisplay(mode) {
    if (mode === 2 || mode === 3) {
      this.grid = this.#makeGrid();
      if (mode === 3 && !this.alt) this.scrollback = [];
      return;
    }
    if (mode === 0) {
      this.#eraseLine(0);
      for (let r = this.cursor.r + 1; r < this.rows; r += 1) {
        this.grid[r] = Array.from({ length: this.cols }, () => blank(this.attrs));
      }
    } else if (mode === 1) {
      this.#eraseLine(1);
      for (let r = 0; r < this.cursor.r; r += 1) {
        this.grid[r] = Array.from({ length: this.cols }, () => blank(this.attrs));
      }
    }
  }

  #sgr(params) {
    const codes = params.length ? params : [0];
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i];
      if (code === 0) this.attrs = { fg: -1, bg: -1, bold: false, dim: false, inv: false };
      else if (code === 1) this.attrs.bold = true;
      else if (code === 2) this.attrs.dim = true;
      else if (code === 3) this.attrs.italic = true;
      else if (code === 22) { this.attrs.bold = false; this.attrs.dim = false; }
      else if (code === 23) this.attrs.italic = false;
      else if (code === 7) this.attrs.inv = true;
      else if (code === 27) this.attrs.inv = false;
      else if (code >= 30 && code <= 37) this.attrs.fg = code - 30;
      else if (code === 39) this.attrs.fg = -1;
      else if (code >= 40 && code <= 47) this.attrs.bg = code - 40;
      else if (code === 49) this.attrs.bg = -1;
      else if (code >= 90 && code <= 97) this.attrs.fg = code - 90 + 8;
      else if (code >= 100 && code <= 107) this.attrs.bg = code - 100 + 8;
      else if (code === 38 && codes[i + 1] === 5) { this.attrs.fg = codes[i + 2] ?? -1; i += 2; }
      else if (code === 48 && codes[i + 1] === 5) { this.attrs.bg = codes[i + 2] ?? -1; i += 2; }
      else if (code === 38 && codes[i + 1] === 2) { this.attrs.fg = rgb(codes.slice(i + 2, i + 5)); i += 4; }
      else if (code === 48 && codes[i + 1] === 2) { this.attrs.bg = rgb(codes.slice(i + 2, i + 5)); i += 4; }
    }
  }

  #setAlt(on) {
    if (on === this.alt) return;
    if (on) {
      this.savedScreen = {
        grid: this.grid,
        cursor: { ...this.cursor },
        scrollback: this.scrollback
      };
      this.alt = true;
      this.grid = this.#makeGrid();
      this.cursor = { r: 0, c: 0, visible: true };
      this.scrollback = [];
    } else {
      this.alt = false;
      if (this.savedScreen) {
        this.grid = this.savedScreen.grid;
        this.cursor = this.savedScreen.cursor;
        this.scrollback = this.savedScreen.scrollback;
        this.savedScreen = null;
      }
    }
  }

  write(input) {
    const data = this.pending + input;
    this.pending = "";
    let i = 0;

    while (i < data.length) {
      const ch = data[i];

      if (ch === "\x1b") {
        const rest = data.slice(i);
        // CSI
        const csi = /^\x1b\[([0-9;?]*)([A-Za-z@`])/.exec(rest);
        if (csi) {
          this.#csi(csi[1], csi[2]);
          i += csi[0].length;
          continue;
        }
        // An unterminated CSI (or a lone ESC) may be the start of a sequence
        // split across writes, so hold it until the rest arrives.
        if (/^\x1b(\[[0-9;?]*)?$/.test(rest)) {
          this.pending = rest;
          return;
        }
        // OSC — skip to BEL or ST
        if (rest.startsWith("\x1b]")) {
          const end = rest.slice(2).search(/[\x07\x1b]/);
          if (end === -1) { this.pending = rest; return; }
          const tail = rest.slice(2 + end);
          i += tail.startsWith("\x1b\\") ? 2 + end + 2 : 2 + end + 1;
          continue;
        }
        // charset selection / two-byte escapes
        const simple = /^\x1b[()#][0-9A-Za-z]/.exec(rest);
        if (simple) { i += simple[0].length; continue; }
        if (rest.length < 3) { this.pending = rest; return; }
        i += 2;
        continue;
      }

      if (ch === "\r") { this.cursor.c = 0; i += 1; continue; }
      if (ch === "\n") { this.#newline(); i += 1; continue; }
      if (ch === "\b") { this.cursor.c = Math.max(0, this.cursor.c - 1); i += 1; continue; }
      if (ch === "\t") {
        const next = Math.min(this.cols - 1, (Math.floor(this.cursor.c / 8) + 1) * 8);
        while (this.cursor.c < next) this.#put(" ");
        i += 1;
        continue;
      }
      if (ch === "\x07") { i += 1; continue; }
      if (ch === "\x00") { i += 1; continue; }
      if (ch < " ") { i += 1; continue; }

      this.#put(ch);
      i += 1;
    }
  }

  #csi(rawParams, final) {
    const priv = rawParams.startsWith("?");
    const params = rawParams.replace(/^[?=>]/, "").split(";").filter((p) => p !== "");
    const n = params.map((p) => Number.parseInt(p, 10));
    const first = Number.isFinite(n[0]) ? n[0] : 1;

    switch (final) {
      case "H":
      case "f":
        this.cursor.r = clamp((n[0] ?? 1) - 1, 0, this.rows - 1);
        this.cursor.c = clamp((n[1] ?? 1) - 1, 0, this.cols - 1);
        return;
      case "A": this.cursor.r = clamp(this.cursor.r - first, 0, this.rows - 1); return;
      case "B": this.cursor.r = clamp(this.cursor.r + first, 0, this.rows - 1); return;
      case "C": this.cursor.c = clamp(this.cursor.c + first, 0, this.cols - 1); return;
      case "D": this.cursor.c = clamp(this.cursor.c - first, 0, this.cols - 1); return;
      case "E": this.cursor.c = 0; this.cursor.r = clamp(this.cursor.r + first, 0, this.rows - 1); return;
      case "F": this.cursor.c = 0; this.cursor.r = clamp(this.cursor.r - first, 0, this.rows - 1); return;
      case "G": this.cursor.c = clamp(first - 1, 0, this.cols - 1); return;
      case "d": this.cursor.r = clamp(first - 1, 0, this.rows - 1); return;
      case "J": this.#eraseDisplay(n[0] ?? 0); return;
      case "K": this.#eraseLine(n[0] ?? 0); return;
      case "P": {
        const row = this.grid[this.cursor.r];
        if (row) row.splice(this.cursor.c, first, ...Array.from({ length: first }, () => blank(this.attrs)));
        return;
      }
      case "L": {
        for (let k = 0; k < first; k += 1) {
          this.grid.splice(this.cursor.r, 0, Array.from({ length: this.cols }, () => blank(this.attrs)));
          this.grid.pop();
        }
        return;
      }
      case "M": {
        for (let k = 0; k < first; k += 1) {
          this.grid.splice(this.cursor.r, 1);
          this.grid.push(Array.from({ length: this.cols }, () => blank(this.attrs)));
        }
        return;
      }
      case "m": this.#sgr(n); return;
      case "h":
      case "l": {
        const on = final === "h";
        if (priv && params.includes("25")) this.cursor.visible = on;
        if (priv && (params.includes("1049") || params.includes("47") || params.includes("1047"))) this.#setAlt(on);
        return;
      }
      default:
        return;
    }
  }

  /** Visible rows as strings, right-trimmed. */
  textLines() {
    return this.grid.map((row) => rowText(row));
  }

  /** Scrollback plus visible rows — the readable transcript. */
  allLines() {
    return [...this.scrollback, ...this.textLines()];
  }

  snapshot() {
    return {
      cols: this.cols,
      rows: this.rows,
      alt: this.alt,
      cursor: { ...this.cursor },
      lines: this.grid.map((row) =>
        row.map((cell) => ({ ch: cell.ch, fg: cell.fg, bg: cell.bg, bold: cell.bold, dim: cell.dim, inv: cell.inv }))
      ),
      text: this.textLines()
    };
  }
}

function rowText(row) {
  return row.map((cell) => cell.ch).join("").replace(/\s+$/, "");
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function rgb([r, g, b]) {
  const rr = clamp(Number(r) || 0, 0, 255);
  const gg = clamp(Number(g) || 0, 0, 255);
  const bb = clamp(Number(b) || 0, 0, 255);
  return (rr << 16) | (gg << 8) | bb;
}
