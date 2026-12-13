/* freecode remote — phone UI */

(() => {
  "use strict";

  const params = new URLSearchParams(location.search);
  const TOKEN = params.get("t") || "";
  if (TOKEN) sessionStorage.setItem("fc-token", TOKEN);

  const token = () => TOKEN || sessionStorage.getItem("fc-token") || "";

  const $ = (id) => document.getElementById(id);
  const chat = $("chat");
  const empty = $("empty");
  const input = $("input");
  const sendBtn = $("send");
  const stopBtn = $("stop");
  const where = $("where");
  const statusDot = $("status-dot");
  const metaStatus = $("meta-status");
  const permission = $("permission");
  const permCmd = $("perm-cmd");
  const permOptions = $("perm-options");
  const raw = $("raw");
  const rawPre = $("raw-pre");
  const rawScroll = $("raw-scroll");
  const menu = $("menu");
  const toastEl = $("toast");
  const ended = $("ended");
  const endedText = $("ended-text");

  let state = null;
  let rawMode = false;
  let permitSignature = "";

  /* ── toast ───────────────────────────────────────────────────────────── */

  let toastTimer;
  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  /* ── api ─────────────────────────────────────────────────────────────── */

  async function api(path, body) {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Token": token()
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (res.status === 401) {
      showAuthWall();
      throw new Error("unauthorized");
    }
    return res.json().catch(() => ({}));
  }

  function showAuthWall() {
    document.body.classList.add("locked");
    chat.innerHTML = `
      <div class="empty">
        <p class="empty-kicker">link incomplete</p>
        <h1>Open the link from your terminal</h1>
        <p class="empty-sub">The QR code or the address the bridge printed includes the access token. This page opened without one.</p>
      </div>`;
  }

  /* ── rendering ───────────────────────────────────────────────────────── */

  function isNearBottom() {
    return chat.scrollHeight - chat.scrollTop - chat.clientHeight < 140;
  }

  function scrollDown(force = false) {
    if (force || isNearBottom()) chat.scrollTop = chat.scrollHeight;
  }

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  /** Keep one live element per item index so re-renders don't flicker. */
  const rendered = new Map();

  function renderItems(items) {
    if (!items.length) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    const fragment = document.createDocumentFragment();
    const seen = new Set();

    items.forEach((item, index) => {
      const key = `${item.kind}:${item.text.slice(0, 120)}`;
      seen.add(key);
      const existing = rendered.get(key);
      if (existing) {
        existing.dataset.index = index;
        return;
      }

      const el = node("div", `item ${item.kind}`);
      if (item.kind === "user") {
        el.append(node("span", "who", "you"));
        el.append(node("p", null, item.text));
      } else if (item.kind === "assistant") {
        el.append(node("span", "who", "freecode"));
        el.append(node("p", null, item.text));
      } else if (item.kind === "tool") {
        const row = node("div", "tool-row");
        const label = item.diff ? item.text.replace(item.diff, "").trim() : item.text;
        row.append(node("span", "tool-text", label));
        if (item.diff) row.append(node("span", "tool-diff", item.diff));
        el.append(row);
      } else if (item.kind === "done") {
        el.append(node("span", "done-text", `✓ ${item.text}`));
      } else if (item.kind === "meta") {
        el.append(node("span", "meta-text", item.text));
      }

      rendered.set(key, el);
      fragment.append(el);
    });

    // drop stale
    for (const [key, el] of rendered) {
      if (!seen.has(key)) {
        el.remove();
        rendered.delete(key);
      }
    }

    // order
    const ordered = items
      .map((item) => rendered.get(`${item.kind}:${item.text.slice(0, 120)}`))
      .filter(Boolean);
    ordered.forEach((el) => fragment.append(el));

    const wasNear = isNearBottom();
    chat.append(fragment);
    if (wasNear) scrollDown(true);
  }

  function renderPermission(perm) {
    if (!perm || !perm.visible) {
      if (!permission.hidden) {
        permission.hidden = true;
        document.body.classList.remove("has-perm");
      }
      permitSignature = "";
      return;
    }

    const signature = `${perm.context}|${perm.options.map((o) => o.label).join(",")}`;
    if (signature !== permitSignature) {
      permitSignature = signature;
      permCmd.textContent = perm.context || "permission required";
      permOptions.replaceChildren();
      perm.options.forEach((option, index) => {
        const btn = node("button", "perm-btn", option.label);
        btn.type = "button";
        btn.classList.toggle("is-selected", index === perm.selected);
        btn.addEventListener("click", () => choose(index));
        permOptions.append(btn);
      });
    } else {
      [...permOptions.children].forEach((btn, index) => {
        btn.classList.toggle("is-selected", index === perm.selected);
      });
    }

    permission.hidden = false;
    document.body.classList.add("has-perm");
  }

  function renderStatus(next) {
    const busy = next.busy || next.status === "working";
    const exited = next.status === "exited";

    statusDot.dataset.state = exited ? "off" : busy ? "busy" : next.running ? "on" : "off";
    metaStatus.textContent = exited
      ? "session ended"
      : busy
        ? "working…"
        : next.mode === "pipe"
          ? "no terminal (pipes)"
          : "ready";
    stopBtn.hidden = !busy;

    if (next.cwd) {
      const bits = next.cwd.split(/[\\/]/).filter(Boolean);
      where.textContent = bits.slice(-2).join("/");
    }
    document.body.classList.toggle("busy", busy);
  }

  function renderRaw(screen) {
    if (!rawMode || !screen) return;
    const stick = rawScroll.scrollHeight - rawScroll.scrollTop - rawScroll.clientHeight < 80;
    rawPre.textContent = screen.text.join("\n");
    if (stick) rawScroll.scrollTop = rawScroll.scrollHeight;
  }

  function applyState(next) {
    state = next;
    if (next.items) renderItems(next.items);
    renderPermission(next.permission);
    renderStatus(next);

    const dead = next.running === false && next.exit;
    ended.hidden = !dead;
    if (dead) {
      const reason =
        next.notice ||
        (next.exit.code
          ? `freecode exited with code ${next.exit.code}. Open the screen view to see why.`
          : "freecode is no longer running.");
      endedText.textContent = reason;
    }
    if (next.command) document.body.dataset.command = next.command;
  }

  /* ── actions ─────────────────────────────────────────────────────────── */

  async function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    autosize();
    try {
      const res = await api("/api/prompt", { text });
      if (!res.ok) {
        toast(
          res.error === "permission-pending"
            ? "Choose an option above first"
            : "freecode is busy — press esc to interrupt first"
        );
      }
    } catch (error) {
      if (error.message !== "unauthorized") toast("Could not reach your computer");
    }
  }

  async function choose(index) {
    const buttons = [...permOptions.children];
    buttons.forEach((b) => (b.disabled = true));
    try {
      await api("/api/permission", { index });
    } catch {
      buttons.forEach((b) => (b.disabled = false));
      toast("Could not send that choice");
    }
  }

  async function key(name) {
    try {
      await api("/api/keys", { key: name });
    } catch {
      toast("Key not sent");
    }
  }

  function autosize() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  }

  /* ── wiring ──────────────────────────────────────────────────────────── */

  sendBtn.addEventListener("click", send);

  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey || !event.shiftKey)) {
      event.preventDefault();
      send();
    }
  });

  stopBtn.addEventListener("click", () => key("esc"));

  $("ended-restart").addEventListener("click", async () => {
    ended.hidden = true;
    toast("Restarting…");
    try {
      await api("/api/restart", {});
    } catch {
      toast("Restart failed");
    }
  });

  document.querySelectorAll("[data-starter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      input.value = btn.dataset.starter;
      autosize();
      input.focus();
    });
  });

  document.querySelectorAll("[data-key]").forEach((btn) => {
    btn.addEventListener("click", () => key(btn.dataset.key));
  });

  $("btn-raw").addEventListener("click", async () => {
    rawMode = !rawMode;
    raw.hidden = !rawMode;
    document.body.classList.toggle("raw-on", rawMode);
    $("btn-raw").setAttribute("aria-pressed", String(rawMode));
    if (rawMode) {
      const screen = await api("/api/screen");
      renderRaw(screen);
      rawScroll.scrollTop = rawScroll.scrollHeight;
    }
  });

  $("btn-menu").addEventListener("click", () => {
    menu.hidden = !menu.hidden;
  });

  document.addEventListener("click", (event) => {
    if (!menu.hidden && !menu.contains(event.target) && event.target.closest("#btn-menu") === null) {
      menu.hidden = true;
    }
  });

  document.querySelectorAll("[data-menu]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      menu.hidden = true;
      const action = btn.dataset.menu;
      if (action === "restart") {
        toast("Restarting freecode…");
        try {
          await api("/api/restart", {});
        } catch {
          toast("Restart failed");
        }
      }
      if (action === "keys") {
        rawMode = true;
        raw.hidden = false;
        document.body.classList.add("raw-on");
        $("btn-raw").setAttribute("aria-pressed", "true");
      }
      if (action === "command") {
        const current = document.body.dataset.command || "freecode";
        const next = window.prompt(
          "Command to run on your computer\n(e.g. freecode, or freecode C:\\code\\my-app)",
          current
        );
        if (next && next.trim() && next !== current) {
          try {
            await api("/api/command", { command: next.trim() });
            toast("Command updated");
          } catch {
            toast("Could not update the command");
          }
        }
      }
      if (action === "copy") {
        try {
          await navigator.clipboard.writeText(location.href);
          toast("Session link copied");
        } catch {
          toast("Copy failed — long-press the address bar");
        }
      }
      if (action === "about") {
        toast("Bridge on your PC · token protected · local network only");
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && rawMode) {
      raw.hidden = true;
      rawMode = false;
      document.body.classList.remove("raw-on");
      $("btn-raw").setAttribute("aria-pressed", "false");
    }
  });

  /* ── stream ──────────────────────────────────────────────────────────── */

  async function loadInitial() {
    try {
      const initial = await api("/api/state");
      applyState(initial);
      renderRaw(initial.screen);
      document.body.classList.remove("boot");
    } catch (error) {
      if (error.message === "unauthorized") return;
      statusDot.dataset.state = "off";
      metaStatus.textContent = "no connection";
      document.body.classList.remove("boot");
      toast("Not connected to your PC");
    }
  }

  function connect() {
    const source = new EventSource(`/api/stream?t=${encodeURIComponent(token())}`);

    source.addEventListener("state", (event) => {
      const data = JSON.parse(event.data);
      applyState(data);
      if (rawMode) api("/api/screen").then(renderRaw).catch(() => {});
    });

    source.addEventListener("tick", (event) => {
      const data = JSON.parse(event.data);
      renderStatus(data);
    });

    source.addEventListener("exit", () => {
      metaStatus.textContent = "session ended";
      statusDot.dataset.state = "off";
    });

    source.addEventListener("notice", (event) => {
      const data = JSON.parse(event.data);
      toast(data.message);
    });

    source.onerror = () => {
      if (statusDot.dataset.state !== "off") {
        metaStatus.textContent = "reconnecting…";
        statusDot.dataset.state = "connecting";
      }
    };

    source.onopen = () => {
      document.body.classList.remove("boot");
      statusDot.dataset.state = "on";
    };
  }

  // poll the raw screen while it is open, since ticks are throttled
  setInterval(() => {
    if (rawMode) api("/api/screen").then(renderRaw).catch(() => {});
  }, 500);

  loadInitial();
  connect();
  autosize();
})();
