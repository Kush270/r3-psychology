/* Client records: the psychologist's private list of clients, pre-session notes and saved worksheet sessions. */
(function () {
  "use strict";
  const WORKSHEETS = {
    cbt: { name: "CBT explained", page: "cbt.html" },
    beliefs: { name: "Self-defeating beliefs", page: "challenging-self-defeating-beliefs.html" },
    lifetraps: { name: "Lifetraps", page: "lifetraps.html" }
  };
  const $ = s => document.querySelector(s);
  let db, userId;
  let clients = [];         // { id, label, notes, archived, updated_at }
  let stats = {};           // client_id -> { count, last }
  let selected = null, sessions = [], filter = "";
  let noteTimer = null;

  const fmtDate = iso => new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso.slice(0, 10) + "T00:00:00"));
  const fmtStamp = iso => new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "class") n.className = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    kids.flat().forEach(k => k != null && k !== false && n.append(k));
    return n;
  }
  let toastTimer;
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2400); }

  // ---- data ----
  async function loadAll() {
    const [c, s] = await Promise.all([
      db.from("clients").select("id,label,notes,archived,updated_at").order("label"),
      db.from("worksheet_sessions").select("client_id,session_date")
    ]);
    if (c.error || s.error) {
      $("#detail").replaceChildren(el("div", { class: "cr-panel glass" }, el("h3", {}, "Client records are not set up yet"),
        el("p", {}, "The database tables for client records could not be read. Run supabase/add_client_worksheets.sql in the Supabase SQL Editor, then reload this page.")));
      return false;
    }
    clients = c.data || [];
    stats = {};
    (s.data || []).forEach(r => {
      const x = stats[r.client_id] || (stats[r.client_id] = { count: 0, last: null });
      x.count++; if (!x.last || r.session_date > x.last) x.last = r.session_date;
    });
    return true;
  }

  async function loadSessions(id) {
    const { data, error } = await db.from("worksheet_sessions").select("id,worksheet,session_date,updated_at,summary")
      .eq("client_id", id).order("session_date", { ascending: false }).order("updated_at", { ascending: false });
    sessions = error ? [] : data || [];
    if (error) toast("Could not load sessions");
  }

  // ---- list ----
  function renderList() {
    const q = $("#search").value.trim().toLowerCase(), showArch = $("#showArchived").checked;
    const rows = clients.filter(c => (showArch || !c.archived || c.id === (selected && selected.id)) && (!q || c.label.toLowerCase().includes(q)));
    $("#clientList").replaceChildren(...(rows.length ? rows.map(c => {
      const st = stats[c.id];
      return el("li", { class: c.archived ? "arch" : null }, el("button", { type: "button", "aria-current": selected && selected.id === c.id ? "true" : null, onclick: () => select(c.id) },
        el("strong", {}, c.label + (c.archived ? " (archived)" : "")),
        el("small", {}, st ? `${st.count} session${st.count === 1 ? "" : "s"} · last ${fmtDate(st.last)}` : "No sessions yet")));
    }) : [el("li", { class: "cr-empty" }, clients.length ? "No matching clients." : "No clients yet. Add one above.")]));
  }

  // ---- detail ----
  async function select(id, push = true) {
    if (noteTimer) await flushNotes();
    selected = clients.find(c => c.id === id) || null;
    filter = "";
    if (push && selected) history.replaceState(null, "", "#" + id);
    renderList();
    if (!selected) return renderEmpty();
    $("#detail").replaceChildren(el("p", { class: "cr-loading" }, "Loading…"));
    await loadSessions(id);
    renderDetail();
  }

  function renderEmpty() {
    $("#detail").replaceChildren(el("div", { class: "cr-panel glass" },
      el("h3", {}, clients.length ? "Choose a client" : "Add your first client"),
      el("p", {}, clients.length ? "Select a client on the left to see their notes and saved worksheets."
        : "Add a client using initials or a code. Then open a worksheet, choose the client in the bar at the top and press Save."),
      el("div", { class: "cr-start" }, ...Object.values(WORKSHEETS).map(w => el("a", { class: "btn-secondary cr-small", href: w.page }, w.name)))));
  }

  function renderDetail() {
    const c = selected, st = stats[c.id];
    const notes = el("textarea", { class: "cr-notes", id: "notes", placeholder: "Plan for next session, homework to review, risk notes…" });
    notes.value = c.notes || "";
    const noteState = el("span", { class: "cr-note-state", id: "noteState" }, c.notes ? `Last edited ${fmtStamp(c.updated_at)}` : "");
    notes.addEventListener("input", () => { $("#noteState").textContent = "Unsaved…"; clearTimeout(noteTimer); noteTimer = setTimeout(flushNotes, 1200); });
    notes.addEventListener("blur", () => { if (noteTimer) flushNotes(); });

    const top = el("section", { class: "cr-panel glass" },
      el("div", { class: "cr-top" },
        el("div", {}, el("h2", {}, c.label), el("p", { class: "cr-meta" },
          (st ? `${st.count} saved session${st.count === 1 ? "" : "s"} · last ${fmtDate(st.last)}` : "No saved sessions yet") + (c.archived ? " · archived" : ""))),
        el("div", { class: "cr-actions" },
          el("button", { class: "btn-secondary cr-small", type: "button", onclick: rename }, "Rename"),
          el("button", { class: "btn-secondary cr-small", type: "button", onclick: toggleArchive }, c.archived ? "Restore" : "Archive"),
          el("button", { class: "btn-secondary cr-small cr-danger", type: "button", onclick: removeClient }, "Delete"))),
      el("div", { class: "cr-start" }, el("span", { class: "cr-meta" }, "Start a worksheet:"),
        ...Object.values(WORKSHEETS).map(w => el("a", { class: "btn-primary cr-small", href: `${w.page}?client=${encodeURIComponent(c.id)}` }, w.name))));

    const prep = el("section", { class: "cr-panel glass" },
      el("h3", {}, "Before the next session"),
      el("label", { for: "notes", class: "cr-meta" }, "Your notes for this client (private to your account)"), notes, noteState);

    const shown = sessions.filter(s => !filter || s.worksheet === filter);
    const used = [...new Set(sessions.map(s => s.worksheet))];
    const hist = el("section", { class: "cr-panel glass" },
      el("h3", {}, "Saved worksheets"),
      used.length > 1 ? el("div", { class: "cr-filter" },
        el("button", { type: "button", "aria-pressed": String(!filter), onclick: () => { filter = ""; renderDetail(); } }, "All"),
        ...used.map(k => el("button", { type: "button", "aria-pressed": String(filter === k), onclick: () => { filter = k; renderDetail(); } }, WORKSHEETS[k].name))) : null,
      shown.length ? el("div", { class: "cr-sessions" }, ...shown.map((s, i) => sessionItem(s, i === 0)))
        : el("p", { class: "cr-empty" }, "No worksheets saved for this client yet."));

    $("#detail").replaceChildren(top, prep, hist);
  }

  function sessionItem(s, open) {
    const w = WORKSHEETS[s.worksheet] || { name: s.worksheet, page: "" };
    return el("details", { class: "cr-session", open: open || null },
      el("summary", {}, el("strong", {}, fmtDate(s.session_date)), el("span", {}, w.name), el("small", {}, "updated " + fmtStamp(s.updated_at))),
      el("div", { class: "cr-body" },
        el("pre", { class: "cr-summary" }, s.summary || "No summary recorded."),
        el("div", { class: "cr-actions" },
          w.page ? el("a", { class: "btn-primary cr-small", href: `${w.page}?session=${encodeURIComponent(s.id)}` }, "Open in worksheet") : null,
          el("button", { class: "btn-secondary cr-small", type: "button", onclick: () => copy(s.summary) }, "Copy summary"),
          el("button", { class: "btn-secondary cr-small cr-danger", type: "button", onclick: () => removeSession(s) }, "Delete"))));
  }

  // ---- actions ----
  async function flushNotes() {
    clearTimeout(noteTimer); noteTimer = null;
    const box = $("#notes"); if (!box || !selected) return;
    const notes = box.value, c = selected;
    const { data, error } = await db.from("clients").update({ notes, updated_at: new Date().toISOString() }).eq("id", c.id).select("updated_at").single();
    const state = $("#noteState");
    if (error) { if (state) state.textContent = "Not saved: check your connection"; return; }
    c.notes = notes; c.updated_at = data.updated_at;
    if (state && selected === c) state.textContent = `Saved ${fmtStamp(data.updated_at)}`;
  }

  async function addClient(e) {
    e.preventDefault();
    const label = $("#newLabel").value.trim().slice(0, 80);
    if (!label) return;
    const { data, error } = await db.from("clients").insert({ label, user_id: userId }).select("id,label,notes,archived,updated_at").single();
    if (error) return toast("Could not add the client");
    $("#newLabel").value = "";
    clients.push(data); clients.sort((a, b) => a.label.localeCompare(b.label));
    toast("Client added");
    select(data.id);
  }

  async function rename() {
    const label = (prompt("Rename client (initials or a code):", selected.label) || "").trim().slice(0, 80);
    if (!label || label === selected.label) return;
    const { error } = await db.from("clients").update({ label, updated_at: new Date().toISOString() }).eq("id", selected.id);
    if (error) return toast("Could not rename");
    selected.label = label; clients.sort((a, b) => a.label.localeCompare(b.label));
    renderList(); renderDetail();
  }

  async function toggleArchive() {
    const archived = !selected.archived;
    const { error } = await db.from("clients").update({ archived, updated_at: new Date().toISOString() }).eq("id", selected.id);
    if (error) return toast("Could not update");
    selected.archived = archived;
    toast(archived ? "Client archived" : "Client restored");
    renderList(); renderDetail();
  }

  async function removeClient() {
    const n = (stats[selected.id] || {}).count || 0;
    if (!confirm(`Permanently delete ${selected.label}, their notes and ${n} saved session${n === 1 ? "" : "s"}? This cannot be undone. (Archive hides a client without deleting anything.)`)) return;
    const { error } = await db.from("clients").delete().eq("id", selected.id);
    if (error) return toast("Could not delete");
    clients = clients.filter(c => c.id !== selected.id); delete stats[selected.id];
    selected = null; history.replaceState(null, "", location.pathname + location.search);
    toast("Client deleted"); renderList(); renderEmpty();
  }

  async function removeSession(s) {
    if (!confirm(`Permanently delete the ${WORKSHEETS[s.worksheet] ? WORKSHEETS[s.worksheet].name : ""} session of ${fmtDate(s.session_date)}? This cannot be undone.`)) return;
    const { error } = await db.from("worksheet_sessions").delete().eq("id", s.id);
    if (error) return toast("Could not delete");
    sessions = sessions.filter(x => x.id !== s.id);
    const st = stats[selected.id];
    if (st) { st.count--; st.last = sessions.length ? sessions.map(x => x.session_date).sort().pop() : null; if (!st.count) delete stats[selected.id]; }
    toast("Session deleted"); renderList(); renderDetail();
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text || ""); toast("Summary copied"); } catch { toast("Copy is not available here"); }
  }

  // ---- start ----
  (async () => {
    const session = await window.AppAuth.ready;
    db = window.AppAuth.client; userId = session.user.id;

    const next = new URLSearchParams(location.search).get("next");
    const back = Object.values(WORKSHEETS).find(w => w.page === next);
    if (back) {
      const b = $("#backBanner");
      b.replaceChildren("You're signed in. ", el("a", { href: back.page }, `Return to ${back.name} →`));
      b.hidden = false;
    }

    $("#addForm").addEventListener("submit", addClient);
    $("#search").addEventListener("input", renderList);
    $("#showArchived").addEventListener("change", renderList);
    window.addEventListener("beforeunload", e => { if (noteTimer) { flushNotes(); e.preventDefault(); e.returnValue = ""; } });

    if (!await loadAll()) return;
    renderList();
    const want = location.hash.slice(1);
    if (want && clients.some(c => c.id === want)) select(want, false); else renderEmpty();
  })();
})();
