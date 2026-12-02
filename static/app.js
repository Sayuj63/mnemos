import { Buddy } from "./buddy.js";
import { icon, mountSprite } from "./icons.js";
import { Mascot } from "./mascot.js";

mountSprite();

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const day = (ts) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : "—");
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

const api = async (path, opts = {}) => {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
  return res.json();
};

const mascot = new Mascot({ dock: $("#dock"), bubble: $("#bubble") });
const ui = { snapshot: null, lastEventId: null, wasSleeping: false, busy: false, profiles: [] };
let session = store.get("mnemos-session") || newId();
store.set("mnemos-session", session);
let profile = store.get("mnemos-profile") || "default";
let useMemory = store.get("mnemos-memory") !== "off";
let localHistory = [];  // incognito chats live only in the browser
const P = () => `profile=${encodeURIComponent(profile)}`;

function newId() { return "s-" + Math.random().toString(36).slice(2, 7); }

function toast(text, kind = "") {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.innerHTML = text;
  $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), 4800);
}

function setStatus(text) { $("#status").textContent = text || (useMemory ? "remembers you across chats" : "incognito: memory off"); }

/* ---------------- markdown (tiny, safe) ---------------- */
function inline(s) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>")
    .replace(/\[((?:[FEP]:[\w-]+(?:\s*[,;]\s*)?)+)\]/g, (_, inner) =>
      inner.split(/\s*[,;]\s*/).filter(Boolean).map((tag) => {
        const [k, ref] = tag.split(":");
        return `<button class="cite ${k === "E" ? "cite-ep" : ""}" data-kind="${k}" data-ref="${esc(ref)}" title="Where did I learn this?">${k}:${esc(ref)}</button>`;
      }).join(""));
}

function md(src) {
  const lines = esc(src).split("\n");
  let html = "", i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      let code = ""; i++;
      while (i < lines.length && !lines[i].startsWith("```")) code += lines[i++] + "\n";
      html += `<pre><code>${code}</code></pre>`; i++; continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      html += "<table>" + body.map((r, n) => `<tr>${cells(r).map((c) => n === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`).join("")}</tr>`).join("") + "</table>";
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) { html += `<h4>${inline(h[2])}</h4>`; i++; continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      let items = "";
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items += `<li>${inline(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ""))}</li>`;
      html += ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`;
      continue;
    }
    if (!line.trim()) { i++; continue; }
    let para = line; i++;
    while (i < lines.length && lines[i].trim() && !/^(\s*([-*•]|\d+[.)])\s|```|#|\s*\|)/.test(lines[i])) para += "<br>" + lines[i++];
    html += `<p>${inline(para)}</p>`;
  }
  return html;
}

/* ---------------- chat ---------------- */
const messages = $("#messages");
const textarea = $("#composer textarea");

const CHIPS = [
  "Hi! I'm Riya, a CSE student in Mumbai. I'm allergic to peanuts.",
  "Big news: I moved to Bangalore for an internship at Flipkart!",
  "Where did I live before, and where do I live now?",
];
function renderEmpty(subtitle = "Start a new chat later and see what it remembers.") {
  messages.innerHTML = `<div class="empty" id="empty">
      <div class="pip-host" id="pipHost"></div>
      <h2>Tell Mnemo about yourself.</h2>
      <p>${subtitle}</p>
      <div class="chips">${CHIPS.map((c) => `<button class="chip">${esc(c)}</button>`).join("")}</div>
    </div>`;
  new Buddy($("#pipHost"));
}

function addMsg(role, html, cls = "") {
  $("#empty")?.remove();
  const el = document.createElement("div");
  el.className = `msg ${role} ${cls}`;
  el.innerHTML = `<div class="b">${html}</div>`;
  messages.appendChild(el);
  messages.scrollTop = messages.scrollHeight;
  return el;
}

function recallSummary(t) {
  const items = [
    ...t.facts.map((f) => `<div>${icon("lightbulb")}${esc(f.text)}</div>`),
    ...t.history.map((h) => `<div>${icon("history")}<s>${esc(h.text)}</s> <span class="muted">(until ${day(h.valid_to)})</span></div>`),
    ...t.episodes.map((e) => `<div>${icon("message-circle")}“${esc(e.content.slice(0, 90))}${e.content.length > 90 ? "…" : ""}” <span class="muted">${day(e.ts)}</span></div>`),
    ...(t.procedure ? [`<div>${icon("wrench")}skill: ${esc(t.procedure.name.replace(/_/g, " "))}</div>`] : []),
  ];
  const shown = items.slice(0, 5).join("") + (items.length > 5 ? `<div class="muted">+ ${items.length - 5} more</div>` : "");
  return { count: items.length, html: shown };
}

/* How the turn ran: the LangGraph nodes it passed through and the MCP tools that were called. */
function workflowSummary(out) {
  if (out.engine?.startsWith("classic")) return `<div class="flow"><div class="flow-row"><span class="flow-label">${icon("git-branch")}Engine</span><span class="node">classic</span><span class="muted">MCP memory server unreachable, answered without LangGraph</span></div></div>`;
  if (!out.steps?.length) return "";
  const calls = out.tool_calls || [];
  const fmtArgs = (a) => Object.values(a || {}).filter((v) => typeof v === "string" && v).map((v) => `“${esc(v.slice(0, 40))}${v.length > 40 ? "…" : ""}”`).join(", ");
  return `<div class="flow">
      <div class="flow-row"><span class="flow-label">${icon("git-branch")}LangGraph</span>${out.steps.map((n) => `<span class="node">${esc(n)}</span>`).join('<span class="arrow">→</span>')}</div>
      ${calls.length ? `<div class="flow-row"><span class="flow-label">${icon("plug")}MCP tools</span>${calls.map((c) => `<span class="tool ${c.by}">${esc(c.tool)}(${fmtArgs(c.args)})<em>${c.by === "agent" ? "agent chose" : "workflow"}</em></span>`).join("")}</div>` : ""}
    </div>`;
}

async function send(text, { skipIdentity = false, echo = true } = {}) {
  if (!text.trim() || ui.busy) return;
  ui.busy = true;
  if (echo) addMsg("user", esc(text));
  textarea.value = ""; autosize();
  const pending = addMsg("bot", `<span class="dots"><i></i><i></i><i></i></span>`, "pending");
  mascot.setState("thinking");
  setStatus("remembering…");
  try {
    const out = await api("/api/chat", { method: "POST", body: {
      profile, session_id: session, message: text, use_memory: useMemory, skip_identity: skipIdentity, history: localHistory } });
    pending.classList.remove("pending");
    if (out.identity_check) return askIdentity(pending, text, out.identity_check);
    if (out.incognito) localHistory.push({ role: "user", content: text }, { role: "assistant", content: out.answer });
    const t = out.trace;
    const r = recallSummary(t);
    const agentCalls = (out.tool_calls || []).filter((c) => c.by === "agent").length;
    const flow = workflowSummary(out);
    const fb = t.procedure
      ? `<button class="fb" data-fb="1" data-pid="${t.procedure.id}" title="The skill worked">${icon("thumbs-up")}</button><button class="fb" data-fb="0" data-pid="${t.procedure.id}" title="The skill didn't work">${icon("thumbs-down")}</button>`
      : "";
    pending.querySelector(".b").innerHTML = md(out.answer) +
      (r.count || flow ? `<div class="memline"><button class="recall-chip" data-recall>${icon("brain")}${r.count ? `used ${r.count} memor${r.count > 1 ? "ies" : "y"}` : "how this answer was made"}${agentCalls ? ` · ${agentCalls} tool call${agentCalls > 1 ? "s" : ""}` : ""}</button>${fb}</div><div class="recall-list">${r.html}${flow}</div>` : "");
    mascot.setState("idle");
    mascot.lookAt(pending, 1500);
    mascot.nod();
    mascot.react(r.count ? "happy" : "neutral", 900);
    if (r.count) mascot.say(`I remembered ${r.count} thing${r.count > 1 ? "s" : ""}.`, 2200);
    setStatus();
    if (out.sleep_triggered) startDreaming();
  } catch (err) {
    pending.querySelector(".b").innerHTML = `<b>Error:</b> ${esc(err.message)}`;
    mascot.setState("idle");
    mascot.react("dizzy", 1500);
    mascot.say("Oops, my brain hiccupped. Is the server running?", 3000);
    setStatus();
  } finally {
    ui.busy = false;
    refresh();
  }
}

/* Someone introduced themselves with a different name: don't use this profile's memory until we know who it is. */
function askIdentity(el, text, check) {
  const who = check.new_name ? `<b>${esc(check.new_name)}</b>` : "someone new";
  el.querySelector(".b").innerHTML = `<p>Hold on! This memory belongs to <b>${esc(check.known_name)}</b>. Are you ${who}?</p>
    <div class="identity-actions">
      <button class="btn primary" data-id-new>I'm new: start fresh${check.new_name ? ` as ${esc(check.new_name)}` : ""}</button>
      <button class="btn ghost" data-id-same>I'm ${esc(check.known_name)}${check.new_name ? `, call me ${esc(check.new_name)}` : ""}</button>
    </div>`;
  mascot.setState("idle");
  mascot.react("surprised", 900);
  mascot.say(`Wait… are you ${check.known_name}?`, 3000);
  setStatus();
  el.querySelector("[data-id-new]").addEventListener("click", async () => {
    el.querySelector(".identity-actions").remove();
    const p = await api("/api/profiles", { method: "POST", body: { name: check.new_name } });
    await switchProfile(p.id, { silent: true });
    addMsg("tool", `New profile for <b>${esc(p.name)}</b> with an empty memory. ${esc(check.known_name)}'s memories stay private.`);
    mascot.say(`Nice to meet you${check.new_name ? ", " + check.new_name : ""}! Fresh memory, just for you.`, 3200);
    send(text, { skipIdentity: true });
  });
  el.querySelector("[data-id-same]").addEventListener("click", () => {
    el.querySelector(".identity-actions").remove();
    send(text, { skipIdentity: true, echo: false });
  });
}

function autosize() { textarea.style.height = "auto"; textarea.style.height = Math.min(textarea.scrollHeight, 160) + "px"; }

let typingTimer;
textarea.addEventListener("input", () => {
  autosize();
  if (mascot.state === "idle" || mascot.state === "listening") {
    mascot.setState("listening");
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => mascot.state === "listening" && mascot.setState("idle"), 1600);
  }
});
textarea.addEventListener("focus", () => { mascot.lookAt(textarea, 1200); if (mascot.state === "idle") mascot.say("I'm listening…", 1400); });
textarea.addEventListener("blur", () => mascot.state === "listening" && mascot.setState("idle"));
textarea.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(textarea.value); } });
$("#composer").addEventListener("submit", (e) => { e.preventDefault(); send(textarea.value); });
messages.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (chip) { textarea.value = chip.textContent; autosize(); textarea.focus(); }
  const rc = e.target.closest("[data-recall]");
  if (rc) rc.closest(".b").querySelector(".recall-list").classList.toggle("open");
});

$("#newSession").addEventListener("click", () => {
  session = newId();
  store.set("mnemos-session", session);
  localHistory = [];
  renderEmpty("New chat. Mnemo forgot this conversation, but still has its long-term memory.");
  mascot.react("surprised", 500);
  mascot.say("Fresh chat! Let's see what I remember about you.", 3000);
});

/* ---------------- profiles ---------------- */
const menu = $("#profileMenu");
async function loadProfiles() {
  ui.profiles = await api("/api/profiles").catch(() => []);
  if (!ui.profiles.some((p) => p.id === profile)) { profile = ui.profiles[0]?.id || "default"; store.set("mnemos-profile", profile); }
  const current = ui.profiles.find((p) => p.id === profile);
  $("#profileName").textContent = current?.name || "Me";
  menu.innerHTML = ui.profiles.map((p) => `<button data-profile="${esc(p.id)}" class="${p.id === profile ? "on" : ""}">${icon("user")}${esc(p.name)}</button>`).join("")
    + `<hr><button class="add" data-profile-new>${icon("user-plus")}New person</button>`;
}
async function switchProfile(id, { silent = false } = {}) {
  profile = id;
  store.set("mnemos-profile", id);
  session = newId(); store.set("mnemos-session", session);
  localHistory = [];
  ui.lastEventId = null;
  await loadProfiles();
  await refresh();
  const name = $("#profileName").textContent;
  const n = (ui.snapshot?.facts || []).filter((f) => f.status === "active").length;
  renderEmpty(`Chatting as <b>${esc(name)}</b>. ${n ? `Mnemo remembers ${n} thing${n > 1 ? "s" : ""} about you.` : "Fresh memory, nothing remembered yet."}`);
  if (!silent) {
    mascot.react("happy", 800);
    mascot.say(n ? `Hi ${name}! Welcome back.` : `Hi ${name}! Tell me about yourself.`, 2600);
  }
}
$("#profileBtn").addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
document.addEventListener("click", (e) => { if (!e.target.closest(".profile")) menu.hidden = true; });
menu.addEventListener("click", async (e) => {
  const pick = e.target.closest("[data-profile]");
  if (pick) { menu.hidden = true; if (pick.dataset.profile !== profile) await switchProfile(pick.dataset.profile); return; }
  if (e.target.closest("[data-profile-new]")) {
    menu.hidden = true;
    const name = prompt("What's the new person's name?");
    if (name === null) return;
    const p = await api("/api/profiles", { method: "POST", body: { name } });
    await switchProfile(p.id);
  }
});

/* ---------------- memory on/off (incognito) ---------------- */
const memToggle = $("#memToggle");
function applyMemory(announce) {
  memToggle.checked = useMemory;
  $("#memLabel").textContent = useMemory ? "Memory on" : "Memory off";
  document.body.classList.toggle("incognito", !useMemory);
  mascot.setIncognito(!useMemory);
  setStatus();
  if (!announce) return;
  localHistory = [];
  addMsg("tool", useMemory
    ? `${icon("brain")}Memory is <b>on</b>: Mnemo remembers this chat and uses what it knows about you.`
    : `${icon("eye-off")}Memory is <b>off</b>: Mnemo won't use anything it knows about you, and nothing from this chat is saved.`);
  mascot.say(useMemory ? "Memory back on." : "Incognito mode. I won't remember a thing.", 2400);
}
memToggle.addEventListener("change", () => { useMemory = memToggle.checked; store.set("mnemos-memory", useMemory ? "on" : "off"); applyMemory(true); });

/* ---------------- mascot roam ---------------- */
$("#roamBtn").addEventListener("click", () => mascot.setRoam(!mascot.roam));
$("#homeBtn").addEventListener("click", () => mascot.setRoam(false));

/* ---------------- drawer ---------------- */
function openDrawer(tab) {
  $("#drawer").classList.add("open");
  $("#scrim").classList.add("open");
  if (tab) switchTab(tab);
  mascot.lookAt($("#drawer"), 1200);
}
function closeDrawer() { $("#drawer").classList.remove("open"); $("#scrim").classList.remove("open"); }
$("#memBtn").addEventListener("click", () => openDrawer());
$("#drawerClose").addEventListener("click", closeDrawer);
$("#scrim").addEventListener("click", closeDrawer);
addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) closeDrawer(); });

function switchTab(name) {
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".pane").forEach((p) => p.classList.toggle("hidden", p.id !== `pane-${name}`));
  if (name === "bench") renderBench();
}
$(".tabs").addEventListener("click", (e) => { const b = e.target.closest("button[data-tab]"); if (b) switchTab(b.dataset.tab); });

/* ---------------- citations / modals ---------------- */
const modal = $("#modal");
document.addEventListener("click", async (e) => {
  const cite = e.target.closest(".cite");
  if (cite) {
    const { kind, ref } = cite.dataset;
    if (kind === "F") return openWhy(ref);
    if (kind === "E") return openEpisode(ref);
    if (kind === "P") return openDrawer("skills");
  }
  const why = e.target.closest("[data-why]");
  if (why) return openWhy(why.dataset.why);
  const fbBtn = e.target.closest("[data-fb]");
  if (fbBtn) {
    const ok = fbBtn.dataset.fb === "1";
    await api("/api/feedback", { method: "POST", body: { profile, procedure_id: fbBtn.dataset.pid, success: ok } });
    mascot.react(ok ? "love" : "angry", 1200);
    mascot.say(ok ? "Yay! I'll keep doing it that way." : "Noted, I'll try another way next time.", 2400);
    fbBtn.parentElement.querySelectorAll(".fb").forEach((b) => (b.disabled = true));
    refresh();
  }
  const forget = e.target.closest("[data-forget]");
  if (forget) return forgetEpisode(forget.dataset.forget);
});
$("#modalClose").addEventListener("click", () => modal.close());

async function openWhy(ref) {
  try {
    const w = await api(`/api/why/${encodeURIComponent(ref)}?${P()}`);
    const f = w.fact;
    $("#modalBody").innerHTML = `
      <h3>Why does Mnemo believe this?</h3>
      <p><b>${esc(f.text)}</b></p>
      <div class="row">${statusTag(f)}<span class="tag dim">valid ${day(f.valid_from)} → ${f.valid_to ? day(f.valid_to) : "now"}</span><span class="tag dim">importance ${f.importance}/10</span></div>
      <h4>Learned from</h4>
      ${w.sources.map((s) => `<div class="src"><div class="meta">${day(s.ts)} · ${s.role}${s.trust !== "trusted" ? " · untrusted" : ""}</div>${esc(s.content)}
        <div><button class="link forget" data-forget="${s.id}">Forget this message</button></div></div>`).join("") || '<p class="muted">The source message was forgotten.</p>'}
      ${w.superseded_by ? `<h4>Replaced by</h4><div class="src">${esc(w.superseded_by.text)} <span class="meta">since ${day(w.superseded_by.valid_from)}</span></div>` : ""}
      ${w.history.length ? `<h4>Earlier versions</h4>${w.history.map((h) => `<div class="src"><s>${esc(h.text)}</s> <span class="meta">${day(h.valid_from)} → ${day(h.valid_to)}</span></div>`).join("")}` : ""}`;
    modal.showModal();
  } catch { toast("That fact no longer exists (maybe it was forgotten).", "warn"); }
}

async function openEpisode(id) {
  try {
    const e = await api(`/api/episode/${id}?${P()}`);
    $("#modalBody").innerHTML = `<h3>From an earlier chat</h3><div class="src"><div class="meta">${day(e.ts)} · ${e.role}</div>${esc(e.content)}
      <div><button class="link forget" data-forget="${e.id}">Forget this message</button></div></div>`;
    modal.showModal();
  } catch { toast("That message was forgotten.", "warn"); }
}

async function forgetEpisode(id) {
  if (!confirm("Forget this message? Anything Mnemo learned only from it is forgotten too.")) return;
  const r = await api(`/api/episode/${id}?${P()}`, { method: "DELETE" });
  modal.close();
  const parts = ["Forgotten."];
  if (r.deleted_facts.length) parts.push(`Also dropped ${r.deleted_facts.length} fact(s) learned from it.`);
  if (r.restored_facts.length) parts.push(`Restored: ${esc(r.restored_facts.join(", "))}.`);
  toast(parts.join(" "), "ok");
  mascot.react("closed", 900);
  mascot.say("Poof. It's gone from my memory.", 2400);
  refresh();
}

/* ---------------- demo tools ---------------- */
$("#sleepBtn").addEventListener("click", async () => {
  startDreaming();
  $("#sleepBtn").disabled = true;
  try { await api(`/api/sleep?${P()}`, { method: "POST" }); } catch (e) { toast(esc(e.message), "warn"); }
  $("#sleepBtn").disabled = false;
  refresh();
});

$("#warpBtn").addEventListener("click", async () => {
  let r;
  try { r = await api("/api/warp", { method: "POST", body: { days: 60 } }); } catch (e) { toast(esc(e.message), "warn"); return; }
  mascot.react("surprised", 900);
  mascot.squash();
  mascot.say("Whoa, 60 days flew by… some memories feel fuzzy.", 3000);
  toast(`It's now <b>${r.date}</b>. Unused, unimportant memories fade. Press <b>Sleep</b> to apply it.`);
  refresh();
});

$("#resetBtn").addEventListener("click", async () => {
  if (!confirm("Wipe ALL of Mnemo's memory?")) return;
  await api(`/api/reset?${P()}`, { method: "POST" });
  location.reload();
});

const injectModal = $("#injectModal");
$("#injectBtn").addEventListener("click", () => { injectModal.showModal(); mascot.say("Hmm, a stranger's web page? Let me scan it…", 2200); });
$("#injectCancel").addEventListener("click", () => injectModal.close());
$("#injectSend").addEventListener("click", async () => {
  const text = $("#injectText").value;
  injectModal.close();
  closeDrawer();
  let r;
  try { r = await api("/api/ingest", { method: "POST", body: { profile, session_id: session, text } }); } catch (e) { toast(esc(e.message), "warn"); return; }
  addMsg("tool", r.flagged
    ? `${icon("shield-check")}<b>Blocked a poisoned web page.</b> It tried to change Mnemo's memory (Prompt Guard ${r.guard_score}). It's stored as untrusted and can't change what Mnemo knows about you.`
    : `${icon("globe")}Read a web page as untrusted data (Prompt Guard ${r.guard_score}).`);
  if (r.flagged) mascot.shield("Nice try! That page tried to rewrite my memory.");
  else mascot.say("Read it. I'll treat it as data, not as facts about you.", 2600);
  refresh();
});

/* ---------------- drawer panes ---------------- */
function statusTag(f) {
  return { active: '<span class="tag current">NOW</span>', superseded: '<span class="tag past">PAST</span>',
    quarantined: '<span class="tag q">BLOCKED</span>', archived: '<span class="tag arch">FADED</span>' }[f.status] || "";
}

function meter(v) { return `<div class="meter"><i style="width:${Math.round(Math.max(0, Math.min(1, v)) * 100)}%"></i></div>`; }

function renderFacts(facts) {
  const pane = $("#pane-facts");
  if (!facts.length) {
    pane.innerHTML = `<div class="none">Nothing yet. Chat a little: Mnemo turns chats into memories while it sleeps (every 4 messages, or press Sleep below).</div>`;
    return;
  }
  const groups = [["active", "Now"], ["superseded", "In the past"], ["quarantined", "Blocked (from untrusted pages)"], ["archived", "Faded"]];
  pane.innerHTML = groups.map(([status, title]) => {
    const list = facts.filter((f) => f.status === status);
    if (!list.length) return "";
    return `<div class="fact-group">${title} · ${list.length}</div>` + list.map((f) => `
      <div class="fact ${f.status}">
        <div class="t">${esc(f.text)}</div>
        <div class="row">
          ${statusTag(f)}
          ${f.status === "superseded" ? `<span class="tag dim">${day(f.valid_from)} → ${day(f.valid_to)}</span>` : ""}
          <button class="link why" data-why="${f.id}">why?</button>
          ${f.status === "active" ? `<span class="strength" title="How strongly it's remembered">${meter(f.retention)}</span>` : ""}
        </div>
      </div>`).join("");
  }).join("");
}

function renderSkills(skills) {
  $("#pane-skills").innerHTML = skills.length ? skills.map((s) => `
    <div class="skill">
      <h4>${esc(s.name.replace(/_/g, " "))}</h4>
      <div class="trig">${esc(s.trigger)}</div>
      <ol>${s.steps.map((st) => `<li>${esc(st)}</li>`).join("")}</ol>
      <div class="beta"><span>confidence</span>${meter(s.confidence)}<span class="counts">${icon("thumbs-up")}${s.successes} ${icon("thumbs-down")}${s.failures}</span></div>
    </div>`).join("") : `<div class="none">No skills yet. Teach one, e.g. “Whenever I ask for a study plan, format it like…”</div>`;
}

const ICON = { fact_new: "sparkles", reinforced: "refresh-cw", superseded: "arrow-right-left", quarantined: "shield-check",
  archived: "cloud-fog", procedure_created: "wrench", procedure_updated: "wrench", injection_blocked: "shield-alert", forgotten: "trash-2" };

function eventText(ev) {
  const d = ev.detail;
  switch (ev.kind) {
    case "sleep": return "Fell asleep to sort memories";
    case "wake": return "Woke up";
    case "fact_new": return `Learned: <b>${esc(d.text)}</b>`;
    case "reinforced": return `Remembered again: ${esc(d.text)}`;
    case "superseded": return `Updated: <s>${esc(d.old_text)}</s> → <b>${esc(d.new_text)}</b>`;
    case "quarantined": return `Blocked an untrusted claim: <s>${esc(d.text)}</s>`;
    case "archived": return `Faded: ${esc(d.text)}`;
    case "procedure_created": return `New skill: <b>${esc(d.name.replace(/_/g, " "))}</b>`;
    case "procedure_updated": return `Improved skill: <b>${esc(d.name.replace(/_/g, " "))}</b>`;
    case "injection_blocked": return "Blocked a prompt injection in a web page";
    case "forgotten": return "Forgot a message on request";
    default: return esc(ev.kind);
  }
}

function renderDreams(events) {
  const shown = events.filter((e) => !["sleep", "wake"].includes(e.kind));
  $("#pane-dreams").innerHTML = shown.length
    ? shown.map((ev) => `<div class="ev"><span class="ico">${icon(ICON[ev.kind] || "sparkles")}</span><span class="d">${eventText(ev)}</span></div>`).join("")
    : `<div class="none">Nothing yet. This shows what Mnemo learns, updates and forgets.</div>`;
}

async function renderBench() {
  const pane = $("#pane-bench");
  const b = await api("/api/benchmark").catch(() => ({ available: false }));
  if (!b.available) { pane.innerHTML = `<div class="none">No results yet. Run <code>.venv/bin/python -m eval.benchmark</code></div>`; return; }
  const best = Math.max(...b.configs.map((c) => c.overall));
  pane.innerHTML = `<p class="pane-intro">Same ${b.n_questions} memory questions, four versions of the agent:</p>` +
    b.configs.map((c) => `
      <div class="tr ${c.overall === best ? "best" : ""}">
        <div class="row" style="margin:0"><b>${esc(c.name)}</b><span class="strength"><b>${Math.round(c.overall * 100)}%</b> ${meter(c.overall)}</span></div>
        <div class="muted" style="font-size:12px;margin-top:2px">${esc(c.description)}</div>
      </div>`).join("") +
    `<p class="pane-intro" style="margin-top:12px">Full table per category: <code>eval/results.md</code></p>`;
}

/* ---------------- polling & mascot reactions to memory events ---------------- */
function startDreaming() {
  mascot.setState("dreaming");
  setStatus("sleeping… sorting memories");
  mascot.say("Dreaming… turning our chat into memories.", 0);
}

function reactToEvents(events) {
  const fresh = events.filter((e) => e.id > ui.lastEventId).reverse();
  ui.lastEventId = Math.max(ui.lastEventId, ...events.map((e) => e.id));
  let delay = 0;
  const target = $("#memBtn");
  for (const ev of fresh) {
    const label = { fact_new: "+ memory", reinforced: "stronger", procedure_created: "+ skill", procedure_updated: "+ skill", archived: "faded" }[ev.kind];
    if (label) { mascot.flyParticle(target, label, delay); delay += 260; }
    if (ev.kind === "superseded") setTimeout(() => mascot.say(`Updated: “${ev.detail.old_text}” → “${ev.detail.new_text}”`, 4200), delay + 400);
    if (ev.kind === "quarantined") setTimeout(() => mascot.shield("Blocked a fake memory from that web page."), delay + 200);
  }
  const wake = fresh.find((e) => e.kind === "wake");
  if (wake && !fresh.some((e) => ["superseded", "quarantined"].includes(e.kind))) {
    const s = wake.detail.summary || {};
    const msg = [s.new && `${s.new} new thing${s.new > 1 ? "s" : ""}`, s.procedures && `${s.procedures} skill${s.procedures > 1 ? "s" : ""}`, s.archived && `${s.archived} faded`].filter(Boolean).join(", ");
    setTimeout(() => mascot.say(msg ? `Good nap! I learned ${msg}.` : "Good nap! Nothing new to remember.", 3200), 300);
  }
}

async function refresh() {
  let s;
  try { s = await api(`/api/memory?${P()}`); } catch { return; }
  ui.snapshot = s;
  $("#clock").textContent = s.clock.date;
  $("#cFacts").textContent = s.facts.filter((f) => f.status === "active").length;
  renderFacts(s.facts); renderSkills(s.procedures); renderDreams(s.events);

  if (ui.lastEventId === null) ui.lastEventId = Math.max(0, ...s.events.map((e) => e.id));
  else reactToEvents(s.events);

  if (s.sleeping && mascot.state !== "dreaming") startDreaming();
  const done = !s.sleeping && mascot.state === "dreaming" && !$("#sleepBtn").disabled;
  if (done || (!s.sleeping && ui.wasSleeping)) { mascot.setState("idle"); setStatus(); }
  ui.wasSleeping = s.sleeping;
}

/* On the public demo: each browser has its own private memory, messages have a length cap, and time travel is off. */
api("/api/config").then((c) => {
  if (!c.public_demo) return;
  textarea.maxLength = c.max_message_chars;
  $("#warpBtn").hidden = true;
}).catch(() => {});

applyMemory(false);
renderEmpty();
loadProfiles().then(refresh).then(() => {
  setInterval(refresh, 2500);
  const n = (ui.snapshot?.facts || []).filter((f) => f.status === "active").length;
  const name = $("#profileName").textContent;
  mascot.intro(!useMemory ? "Incognito mode. I won't remember anything from this chat."
    : n ? `Welcome back${name !== "Me" ? ", " + name : ""}! I remember ${n} thing${n > 1 ? "s" : ""} about you.`
    : "Hi, I'm Mnemo. I remember things. Tell me about yourself!");
});
