/* Psychologist save bar for the worksheet pages.
   Signed out: the page works exactly as before, nothing is stored, and the sidebar offers a sign-in link.
   Signed in: choose a client, Save the worksheet to their record (it then autosaves), or reopen a past session.
   Each page defines window.Worksheet = { key, title, hasData(), getState(), setState(data), summary() }. */
(function () {
  "use strict";
  const W = window.Worksheet;
  const auth = window.AppAuth;
  if (!W || !auth) return;

  const POLL_MS = 1500;      // how often to look for changes
  const AUTOSAVE_MS = 2500;  // quiet time before an autosave
  const params = new URLSearchParams(location.search);

  let db = null, userId = null;
  let clients = [];
  let clientId = "";
  let sessionId = null, sessionDate = null;   // the row this worksheet is saving into
  let lastSaved = null;                       // JSON of the state last written (or loaded)
  let lastSeen = null, changedAt = 0;
  let saving = false, failed = false, savedAt = null;
  let ui = {};

  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const fmtDate = (iso) => new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso + "T00:00:00"));
  const fmtTime = (d) => d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" });
  const snapshot = () => JSON.stringify(W.getState());
  const dirty = () => W.hasData() && snapshot() !== lastSaved;

  window.Clinician = {
    /* True when leaving the page loses nothing: signed out (nothing is ever kept), or all changes are saved. */
    isClean: () => !userId ? false : !dirty()
  };

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null) continue;
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    kids.forEach(k => k != null && n.append(k));
    return n;
  }

  function setPrivacy(nodes) {
    document.querySelectorAll(".privacy").forEach(p => p.replaceChildren(...nodes.map(n => typeof n === "string" ? document.createTextNode(n) : n.cloneNode(true))));
  }

  function status(text, kind) {
    ui.status.textContent = text;
    ui.status.className = "clin-status" + (kind ? " " + kind : "");
  }

  function describeSession() {
    ui.meta.textContent = !clientId ? "Choose a client to save"
      : sessionId ? `Session of ${fmtDate(sessionDate)}` : `New session · ${fmtDate(today())}`;
    ui.fresh.hidden = !sessionId;
    ui.prev.hidden = !clientId;
    if (ui.records) ui.records.href = "clients.html" + (clientId ? "#" + clientId : "");
  }

  function refreshStatus() {
    if (saving) return status("Saving…");
    if (failed) return status("Not saved: check your connection", "warn");
    if (!clientId) return status(W.hasData() ? "Not saved" : "");
    if (!W.hasData()) return status(sessionId ? "Nothing entered" : "");
    if (dirty()) return status(sessionId ? "Unsaved changes" : "Not saved yet", "warn");
    status(sessionId ? (savedAt ? `Saved ${fmtTime(savedAt)}` : "Up to date") : "", "ok");
  }

  function fillClients() {
    const sel = ui.client;
    sel.replaceChildren(
      el("option", { value: "" }, "Choose a client…"),
      ...clients.map(c => el("option", { value: c.id }, c.label)),
      el("option", { value: "__new" }, "+ New client…"));
    sel.value = clientId;
  }

  async function loadClients() {
    const { data, error } = await db.from("clients").select("id,label").eq("archived", false).order("label");
    if (error) { status("Could not load clients", "warn"); return; }
    clients = data || [];
    fillClients();
  }

  async function loadPrevious() {
    ui.prev.replaceChildren(el("option", { value: "" }, "Previous sessions…"));
    ui.prev.disabled = true;
    if (!clientId) return;
    const { data, error } = await db.from("worksheet_sessions").select("id,session_date,updated_at")
      .eq("client_id", clientId).eq("worksheet", W.key).order("session_date", { ascending: false }).order("updated_at", { ascending: false }).limit(50);
    if (error || !data || !data.length) { ui.prev.firstChild.textContent = error ? "Could not load sessions" : "No previous sessions"; return; }
    data.forEach(s => ui.prev.append(el("option", { value: s.id }, `${fmtDate(s.session_date)}${s.id === sessionId ? " (open)" : ""}`)));
    ui.prev.disabled = false;
  }

  function confirmDiscard() {
    return !dirty() || confirm("This worksheet has changes that are not saved. Continue and lose them?");
  }

  async function chooseClient(id) {
    if (id === "__new") {
      ui.client.value = clientId;
      const label = (prompt("New client: enter initials or a client code (avoid full names).") || "").trim();
      if (!label) return;
      const { data, error } = await db.from("clients").insert({ label: label.slice(0, 80), user_id: userId }).select("id,label").single();
      if (error) { alert("Could not add the client. Please try again."); return; }
      clients.push(data); clients.sort((a, b) => a.label.localeCompare(b.label));
      id = data.id;
      fillClients();
    }
    if (id === clientId) return;
    if (sessionId && !confirmDiscard()) { ui.client.value = clientId; return; }
    clientId = id;
    if (sessionId) {        // a loaded session belongs to the previous client: start afresh, keep what is on screen
      sessionId = null; sessionDate = null; lastSaved = null;
    }
    ui.client.value = clientId;
    describeSession(); refreshStatus();
    await loadPrevious();
  }

  async function openSession(id) {
    if (!id) return;
    if (!confirmDiscard()) { ui.prev.value = ""; return; }
    const { data, error } = await db.from("worksheet_sessions").select("id,client_id,worksheet,session_date,data").eq("id", id).maybeSingle();
    ui.prev.value = "";
    if (error || !data || data.worksheet !== W.key) { alert("That session could not be opened."); return; }
    clientId = data.client_id;
    if (!clients.some(c => c.id === clientId)) {   // archived client opened from Client records
      const c = await db.from("clients").select("id,label").eq("id", clientId).maybeSingle();
      if (c.data) { clients.push(c.data); fillClients(); }
    }
    ui.client.value = clientId;
    W.setState(data.data || {});
    sessionId = data.id; sessionDate = data.session_date;
    lastSaved = snapshot(); lastSeen = lastSaved; failed = false; savedAt = null;
    describeSession(); refreshStatus();
    await loadPrevious();
  }

  function startFresh() {
    if (!confirmDiscard()) return;
    sessionId = null; sessionDate = null; lastSaved = null;
    W.setState({});
    lastSeen = snapshot();
    describeSession(); refreshStatus(); loadPrevious();
  }

  async function save(manual) {
    if (saving) return;
    if (!clientId) { if (manual) { alert("Choose a client first."); ui.client.focus(); } return; }
    if (!W.hasData()) { if (manual) alert("There is nothing to save yet."); return; }
    const state = W.getState(), json = JSON.stringify(state);
    const row = { data: state, summary: W.summary(), updated_at: new Date().toISOString() };
    saving = true; refreshStatus();
    const q = sessionId
      ? db.from("worksheet_sessions").update(row).eq("id", sessionId).select("id,session_date").single()
      : db.from("worksheet_sessions").insert({ ...row, user_id: userId, client_id: clientId, worksheet: W.key, session_date: today() }).select("id,session_date").single();
    const { data, error } = await q;
    saving = false;
    if (error) { failed = true; refreshStatus(); return; }
    const isNew = !sessionId;
    failed = false; sessionId = data.id; sessionDate = data.session_date; lastSaved = json; savedAt = new Date();
    describeSession(); refreshStatus();
    if (isNew) loadPrevious();
  }

  /* Watch for edits; once a session has been saved once, keep it saved. */
  function watch() {
    const now = snapshot();
    if (now !== lastSeen) { lastSeen = now; changedAt = Date.now(); }
    if (sessionId && !W.hasData() && lastSaved !== null) {
      // The worksheet was cleared on screen: never overwrite the saved record with an empty one.
      sessionId = null; sessionDate = null; lastSaved = null;
      describeSession(); loadPrevious();
    }
    if (sessionId && !saving && dirty() && Date.now() - changedAt >= AUTOSAVE_MS) save(false);
    refreshStatus();
  }

  function buildBar() {
    ui.client = el("select", { id: "clinClient", onchange: e => chooseClient(e.target.value) });
    ui.prev = el("select", { id: "clinPrev", "aria-label": "Open a previous session", onchange: e => openSession(e.target.value) });
    ui.meta = el("span", { class: "clin-meta" });
    ui.status = el("span", { class: "clin-status", role: "status", "aria-live": "polite" });
    ui.fresh = el("button", { class: "btn", type: "button", onclick: startFresh }, "New session");
    const bar = el("div", { class: "clin", role: "region", "aria-label": "Client record" },
      el("span", { class: "clin-tag" }, "Client record"),
      el("label", { for: "clinClient" }, "Client", ui.client),
      ui.prev, ui.meta,
      el("span", { class: "spacer" }),
      ui.status, ui.fresh,
      el("button", { class: "btn primary", type: "button", title: "Save (Ctrl/⌘ S)", onclick: () => save(true) }, "Save"),
      el("a", { class: "btn ghost", href: "clients.html" }, "Client records"));
    document.querySelector("header.top").append(bar);
    ui.records = bar.lastChild;

    const header = document.querySelector("header.top");
    const measure = () => document.documentElement.style.setProperty("--top-h", header.offsetHeight + "px");
    measure();
    if (window.ResizeObserver) new ResizeObserver(measure).observe(header);

    document.addEventListener("keydown", e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(true); }
    });
  }

  (async function init() {
    const session = await auth.ready;
    if (!session) {
      const here = location.pathname.split("/").pop() || "";
      setPrivacy([
        document.querySelector(".privacy") ? document.querySelector(".privacy").textContent + " " : "",
        el("a", { href: "clients.html?next=" + encodeURIComponent(here) }, "Psychologist sign-in"),
        " to save sessions to a client record."]);
      return;
    }
    db = auth.client; userId = session.user.id;
    buildBar();
    setPrivacy(["Signed in. Choose a client and press Save to keep this session in their record; after that it saves automatically. Nothing is stored until you save."]);
    await loadClients();

    const wantSession = params.get("session"), wantClient = params.get("client");
    if (wantSession) await openSession(wantSession);
    else if (wantClient && clients.some(c => c.id === wantClient)) await chooseClient(wantClient);
    if (wantSession || wantClient) history.replaceState(null, "", location.pathname);

    lastSeen = snapshot();
    describeSession(); refreshStatus();
    setInterval(watch, POLL_MS);
  })();
})();
