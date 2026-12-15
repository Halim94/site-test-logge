/* Site Test Logger — phone app (offline PWA). Data stays on the phone until exported. */
"use strict";

const DEFAULTS = {
  engineer: "", projectName: "", discipline: "Mechanical", reportTitle: "T&C Test Witness Report", purgeDays: 2,
  syncUrl: "", syncKey: "", autoSync: false,
  projects: ["Mataf Extension", "HUP", "Piazza", "HSVB", "HEB"],
  systems: ["Chilled Water Pump", "Air Handling Unit (AHU)", "Fan Coil Unit (FCU)", "Fire Hose Cabinet (FHC)", "Ventilation Fans",
    "Pressure Reducing Stations (Service Water)", "Deluge Valve", "Submersible Pump", "Water Mist System", "Movable Skylight System"],
  activities: ["Pre-commissioning and Start-up", "Pre-commissioning and Commissioning", "Pre-commissioning, Startup & TAB air side",
    "TAB Air Side", "Air Balancing", "Pressure Test", "Flushing", "Functional Test"],
  issues: ["Leakage", "Pressure drop", "Vibration / Noise", "Wrong rotation", "Insulation", "Labeling / Tagging", "Supports / Hangers",
    "Incomplete installation", "Damaged component", "Electrical / Control not ready", "Readings out of range", "Access / Clearance",
    "Documents missing", "Cleanliness", "Other"],
  // Photo checklist per equipment type. First line whose keyword appears in the System name wins.
  // Format:  keyword | keyword = shot; shot; shot
  checklists: [
    "submersible = Pump nameplate; Control panel; Level / float switches; Discharge valves & check valve; Guide rail & lifting chain; Running readings (A / pressure)",
    "fan coil | fcu = Unit nameplate; General view; Drain pan & condensate line; Filter; Valves & actuator; Thermostat",
    "air handling | ahu = AHU nameplate; Fan motor nameplate; General view; Filters; Coil & drain pan; Fan / belt alignment; Dampers & actuators; DDC control panel; Running readings (airflow / ΔP / A)",
    "pump = Pump nameplate; Motor nameplate; General view; Pressure gauges (suction / discharge); Valves & strainer; Flex connectors / isolators; Control panel / VFD; Running readings (A / pressure)",
    "fan = Fan nameplate; Motor nameplate; General view; Flex connectors / isolators; Dampers; Isolator / control panel; Running readings (A / airflow)",
    "fire hose | fhc = Cabinet general view; Hose reel & hose; Landing valve; Pressure gauge reading; Nozzle; Signage & glass",
    "deluge = Valve set general view; Trim & pressure gauges; Solenoid valve; Pressure / alarm switch; Signage",
    "pressure reducing | prs = General view; PRV nameplate; Upstream / downstream gauges; Strainer; Bypass & isolation valves",
    "water mist | mist = Control panel; Pump unit nameplate; Nozzles; Pressure gauges; Signage",
    "skylight = General view; Motor / actuator nameplate; Control panel; Open position; Closed position",
    "* = Nameplate; General view; Running readings",
  ].join("\n"),
};
const FORM = "__form"; // old test-level form photos (kept for compatibility)
const FORM_SHOT = "Site test form"; // form pages are now stored inside each tag with this shot name
const isFormP = (p) => p.tagId === FORM || p.shot === FORM_SHOT;

const ZCV_SHOTS = ["Overview", "Pressure gauge reading", "Tamper – photo 1", "Tamper – photo 2", "Flow – photo 1", "Flow – photo 2", "Main – photo 1", "Main – photo 2"];
function shotsFor(system) {
  const sys = String(system || "").toLowerCase();
  if (/zone control|zcv/.test(sys)) return ZCV_SHOTS.slice(); // always: 2 photos for each of Tamper / Flow / Main
  for (const line of String(S.checklists || "").split(/\n/)) {
    const [k, v] = line.split("=");
    if (!v) continue;
    const keys = k.split("|").map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (keys.some((key) => key === "*" || sys.includes(key))) return v.split(";").map((x) => x.trim()).filter(Boolean);
  }
  return [];
}
/* "P-1FM-A (Serving AHU-1FM-A3)" x2 -> "P-1FM-A-1 (Serving …)", "P-1FM-A-2 (Serving …)" */
function expandTag(tag, n) {
  if (!(n > 1)) return [tag];
  const m = tag.match(/^(\S+)(.*)$/);
  return Array.from({ length: n }, (_, i) => `${m[1]}-${i + 1}${m[2]}`);
}
/* Remember a test's photo list as the default for that exact system name.
   Learned lines go to the top of Settings → Photo checklists, so they win next time. */
async function learnChecklist(t) {
  const sys = String(t.system || "").trim();
  const shots = (t.shots || []).map((x) => x.trim()).filter(Boolean);
  if (!sys || !shots.length) return false;
  const key = sys.toLowerCase().replace(/[|=;\n]/g, " ").trim();
  if (shotsFor(sys).join(";") === shots.join(";")) return false; // already the default
  const lines = String(S.checklists || "").split(/\n/).filter((l) => {
    const k = l.split("=")[0];
    return !(l.includes("=") && k.split("|").map((x) => x.trim().toLowerCase()).length === 1 && k.trim().toLowerCase() === key);
  });
  S.checklists = [`${key} = ${shots.join("; ")}`, ...lines].join("\n");
  await kvSet("settings", S);
  return true;
}

function nextShot(t, tagId) {
  const have = new Set(t.photos.filter((p) => p.tagId === tagId).map((p) => p.shot));
  return (t.shots || []).find((s) => !have.has(s)) || "";
}

/* ---------------- IndexedDB ---------------- */
let DB;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("site-test-logger", 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore("tests", { keyPath: "id" });
      db.createObjectStore("photos");
      db.createObjectStore("kv");
    };
    r.onsuccess = () => res((DB = r.result));
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((res, rej) => {
    const t = DB.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => (out = v));
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const dbAllTests = () => tx("tests", "readonly", (s) => req(s.getAll()));
const dbPutTest = (t) => tx("tests", "readwrite", (s) => s.put(t));
const dbDelTest = (id) => tx("tests", "readwrite", (s) => s.delete(id));
const dbPutPhoto = (id, blob) => tx("photos", "readwrite", (s) => s.put(blob, id));
const dbGetPhoto = (id) => tx("photos", "readonly", (s) => req(s.get(id)));
const dbDelPhoto = (id) => tx("photos", "readwrite", (s) => s.delete(id));
const kvGet = (k) => tx("kv", "readonly", (s) => req(s.get(k)));
const kvSet = (k, v) => tx("kv", "readwrite", (s) => s.put(v, k));

/* ---------------- State ---------------- */
let S = { ...DEFAULTS };
let TESTS = [];
const urls = new Map(); // photo id -> object URL
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const opts = (list, cur) => [...new Set([...(list || []), cur].filter(Boolean))].map((v) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(v)}</option>`).join("");
const dlist = (id, list) => `<datalist id="${id}">${(list || []).map((v) => `<option value="${esc(v)}">`).join("")}</datalist>`;

function toast(msg, ms = 2600) {
  const d = document.createElement("div");
  d.className = "toast"; d.textContent = msg; document.body.appendChild(d);
  setTimeout(() => d.remove(), ms);
}
function statusClass(s) { return String(s).startsWith("Partial") ? "Partial" : s; }
function hasWork(t) { return t.photos.length > 0 || t.tags.some((g) => g.status || g.remark); }
function needsExport(t) { return !t.photosPurged && hasWork(t) && (!t.exportedAt || (t.updatedAt || 0) > t.exportedAt); }
async function save(t) { t.updatedAt = Date.now(); await dbPutTest(t); scheduleSync(90000); }
async function photoURL(id) {
  if (urls.has(id)) return urls.get(id);
  const b = await dbGetPhoto(id);
  if (!b) return null;
  const u = URL.createObjectURL(b); urls.set(id, u); return u;
}

/* ---------------- Image capture ---------------- */
function compress(file, max = 1600, q = 0.82) {
  return new Promise((res, rej) => {
    const img = new Image();
    const u = URL.createObjectURL(file);
    img.onload = () => {
      let { width: w, height: h } = img;
      const k = Math.min(1, max / Math.max(w, h));
      w = Math.round(w * k); h = Math.round(h * k);
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(u);
      c.toBlob((b) => (b ? res({ blob: b, w, h }) : rej(new Error("compress failed"))), "image/jpeg", q);
    };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Cannot read image")); };
    img.src = u;
  });
}
let captureTarget = null; // { testId, tagId, shot }
/* ---- videos: stored whole (no compression), one list per test, shown under each tag ---- */
function addVideo(testId, tagId) { captureTarget = { testId, tagId, shot: "" }; const i = $("#vid"); i.value = ""; i.click(); }
async function onVideo(e) {
  const f = e.target.files[0]; e.target.value = "";
  if (!f || !captureTarget) return;
  const t = TESTS.find((x) => x.id === captureTarget.testId); if (!t) return;
  try {
    const id = uid(); await dbPutPhoto(id, f);
    const ext = /quicktime|\.mov$/i.test((f.type || "") + (f.name || "")) ? "mov" : (((f.name || "").split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4) || "mp4");
    (t.videos ||= []).push({ id, tagId: captureTarget.tagId || "", ext, size: f.size, at: Date.now() });
    await save(t); toast(`Video saved · ${(f.size / 1048576).toFixed(1)} MB`, 2400); renderTest(t.id, true);
  } catch (err) { toast("Video error: " + err.message); }
}
async function openVideo(testId, vid) {
  const t = TESTS.find((x) => x.id === testId); const v = (t?.videos || []).find((x) => x.id === vid); if (!v) return;
  const b = await dbGetPhoto(vid);
  if (!b) { toast("Video was cleared from this phone"); return; }
  const u = URL.createObjectURL(b);
  const bg = sheet(`<video src="${u}" controls playsinline style="width:100%;max-height:60vh;border-radius:12px;background:#000"></video>
    <div class="row" style="margin-top:12px;gap:10px"><button class="btn ghost" id="v-del" style="flex:1;color:var(--fail)">Delete video</button></div>`);
  const done = () => URL.revokeObjectURL(u);
  new MutationObserver((_, ob) => { if (!document.body.contains(bg)) { done(); ob.disconnect(); } }).observe(document.body, { childList: true });
  bg.querySelector("#v-del").onclick = async () => {
    if (!confirm("Delete this video?")) return;
    t.videos = t.videos.filter((x) => x.id !== vid); await dbDelPhoto(vid); await save(t); bg.remove(); renderTest(testId, true);
  };
}
// mode: "cam" = camera straight away, "lib" = photo library (multi-select), "any" = iPhone asks Take Photo / Photo Library
function capture(testId, tagId, mode, shot) {
  captureTarget = { testId, tagId, shot: shot || "" };
  if (mode === "any") {
    // our own choice sheet: Android's photo picker hides the camera, and some phones show nothing at all
    const bg = sheet(`<b>${esc(shot || "Add photo")}</b><div class="row" style="margin-top:12px;gap:10px">
      <button class="btn" id="cap-cam" style="flex:1;padding:16px">📷 Camera</button>
      <button class="btn ghost" id="cap-lib" style="flex:1;padding:16px">🖼 Gallery</button></div>`);
    bg.querySelector("#cap-cam").onclick = () => { bg.remove(); const i = $("#cam"); i.value = ""; i.click(); };
    bg.querySelector("#cap-lib").onclick = () => { bg.remove(); const i = $("#pick"); i.value = ""; i.click(); };
    return;
  }
  const inp = mode === true || mode === "lib" ? $("#pick") : $("#cam");
  inp.value = ""; inp.click();
}
async function onFiles(e) {
  const files = [...e.target.files];
  if (!files.length || !captureTarget) return;
  const t = TESTS.find((x) => x.id === captureTarget.testId);
  if (!t) return;
  let last;
  const isForm = captureTarget.tagId === FORM || captureTarget.shot === FORM_SHOT;
  for (const f of files) {
    try {
      const { blob, w, h } = await compress(f, isForm ? 2400 : 1600, isForm ? 0.85 : 0.82);
      const id = uid();
      await dbPutPhoto(id, blob);
      const shot = isForm ? FORM_SHOT : (files.length === 1 ? captureTarget.shot : "") || "";
      last = { id, tagId: captureTarget.tagId || "", shot, status: "A", issue: "", comment: "", w, h, at: Date.now() };
      t.photos.push(last);
    } catch (err) { toast("Photo error: " + err.message); }
  }
  await save(t);
  renderTest(t.id, true);
  if (last && files.length === 1 && !isForm) openPhoto(t.id, last.id, true);
}

/* ---------------- Routing ---------------- */
let route = { name: "home" };
function go(r) { route = r; render(); window.scrollTo(0, 0); }
$("#back").onclick = () => {
  if (route.name === "test" && route.edit) go({ name: "test", id: route.id });
  else go({ name: "home" });
};
function setHeader(title, back, right = "", large = false) {
  $("#title").textContent = title; $("#back").hidden = !back; $("#hdr-right").innerHTML = right;
  $("#back").textContent = route.name === "test" && route.edit ? "‹ Test" : "‹ Today";
  document.querySelector("header").classList.toggle("small", !large);
}
window.addEventListener("scroll", () => document.querySelector("header").classList.toggle("scrolled", window.scrollY > 30), { passive: true });

// one icon per kind of test: colour = discipline, shape = equipment
const ICONS = [
  [/mist|securifire/i, "#FF453A", '<path d="M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.5 1.5 1.5 2.5 3 2.5-1-3 0-5 0-7z"/>'],
  [/clean.*(hose|cabinet)|chr/i, "#32ADE6", '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M12 8v8M9.5 13.5l2.5 2.5 2.5-2.5"/>'],
  [/fhc|fire hose|hose cabinet|hose reel/i, "#FF453A", '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1.2"/>'],
  [/sprinkler|deluge|alarm valve|pre-?action/i, "#FF453A", '<path d="M12 4v5M7 9h10l-1 4H8z"/><path d="M8 16v.5M12 16v2M16 16v.5M10 19v.5M14 19v.5"/>'],
  [/zone control|zcv|valve/i, "#FF453A", '<path d="M4 12h5M15 12h5"/><path d="M9 8v8l6-8v8z"/><path d="M12 8V4M10 4h4"/>'],
  [/fire|ff\b|foam|fm-?200|suppression/i, "#FF453A", '<path d="M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.5 1.5 1.5 2.5 3 2.5-1-3 0-5 0-7z"/>'],
  [/ahu|air handling|fahu|pau|makeup air/i, "#0A84FF", '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="9" cy="12" r="3"/><path d="M15 9.5h3M15 12h3M15 14.5h3"/>'],
  [/fcu|fan coil/i, "#0A84FF", '<rect x="3" y="7" width="18" height="8" rx="2"/><path d="M7 18l1-2M12 19v-3M17 18l-1-2"/>'],
  [/fan|ventilat|exhaust|jet|smoke/i, "#0A84FF", '<circle cx="12" cy="12" r="1.6"/><path d="M12 10.4c0-3 1-6 3.5-6.4M13.4 12.8c2.6 1.5 4.6 4 3.6 6.3M10.6 12.8c-2.6 1.5-5.6 1.6-6.9-.6"/>'],
  [/vav|damper|duct|diffuser|air side|\btab\b/i, "#0A84FF", '<path d="M3 9h12a3 3 0 1 0-3-3M3 13h16a3 3 0 1 1-3 3M3 17h7"/>'],
  [/chiller|cooling tower|condens|split|vrf|dx|crac/i, "#30D158", '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.5 4.5 12 6l2.5-1.5M9.5 19.5 12 18l2.5 1.5"/>'],
  [/pump|booster|submersible|sump/i, "#32ADE6", '<circle cx="10" cy="13" r="6"/><circle cx="10" cy="13" r="2"/><path d="M16 13h5M10 7V3h4"/>'],
  [/pv|solar|photovolt/i, "#32ADE6", '<rect x="4" y="5" width="16" height="11" rx="1"/><path d="M4 10.5h16M9.3 5v11M14.7 5v11M7 19l1.5-1.5M12 20v-2M17 19l-1.5-1.5"/>'],
  [/trap|drain|plumb|water|tank|heater|irrigation|ablution/i, "#32ADE6", '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>'],
  [/fuel|diesel|generator|gas/i, "#FF9F0A", '<path d="M6 21V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v16M4 21h13M9 7h3M15 9l3 2v6a1.5 1.5 0 0 0 3 0V9l-2-2"/>'],
  [/bms|dcp|ddc|panel|control|i\/o|scada|mcc|vfd/i, "#5E5CE6", '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h3M8 13h3M8 17h3M14 9h2M14 13h2"/><circle cx="16" cy="17" r="1"/>'],
];
function iconFor(system, extra = "") {
  const m = ICONS.find(([re]) => re.test(system || ""));
  const [c, path] = m ? [m[1], m[2]] : ["#8E8E93", '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5L16 12l-4-4z"/>'];
  return `<span class="ico" style="${extra}background:${c}"><svg viewBox="0 0 24 24">${path}</svg></span>`;
}
const TAB_ICONS = {
  tests: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  add: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
  sync: '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5"/><path d="M12 12v8M9 15l3-3 3 3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
};
const svgI = (k) => `<svg viewBox="0 0 24 24">${TAB_ICONS[k]}</svg>`;
function render() {
  if (route.name === "home") renderHome();
  else if (route.name === "test") route.edit ? renderEdit(route.id) : renderTest(route.id);
  else if (route.name === "settings") renderSettings();
}

/* ---------------- Home ---------------- */
let HOME_FILTER = "today";
function renderHome() {
  setHeader("Today", false, S.syncUrl ? `<button id="get-plans">⬇ Get today's tests</button>` : "", true);
  const pending = TESTS.filter(needsExport).length;
  const td = today(), weekAgo = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const shown = TESTS.filter((t) => HOME_FILTER === "all" || (HOME_FILTER === "week" ? t.date >= weekAgo : t.date === td) || needsExport(t));
  const byDay = {};
  [...shown].sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).forEach((t) => (byDay[t.date] ||= []).push(t));
  const dl = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
  let h = `<div class="big">${HOME_FILTER === "today" ? "Today" : HOME_FILTER === "week" ? "This Week" : "All Tests"}</div>
    <div class="bigsub">${esc(dl)}${S.engineer ? " · " + esc(S.engineer) : ""}</div>
    <div class="seg" id="home-seg"><button data-f="today" class="${HOME_FILTER === "today" ? "on" : ""}">Today</button><button data-f="week" class="${HOME_FILTER === "week" ? "on" : ""}">This week</button><button data-f="all" class="${HOME_FILTER === "all" ? "on" : ""}">All</button></div>`;
  if (S.syncUrl && !S.sheetName) {
    h += `<div class="sec">Who are you?</div><div class="card"><div class="muted">Pick your name once — the app then downloads your tests every morning.</div>
      <div style="margin-top:10px">${teamSelect("home-me")}</div><button class="btn block" id="home-me-ok" style="margin-top:10px">Save</button></div>`;
  }
  if (S.syncUrl) {
    h += `<div class="sec">Sync</div><div class="sync-bar ${SYNC.state}" id="sync-bar">${esc(syncLabel())}</div>`;
    const empty = TESTS.filter((t) => !t.photos.length && !t.exportedAt).length;
    if (IS_DESKTOP) h += `<button class="btn ghost block" id="send-plans" style="margin-top:8px" ${empty ? "" : "disabled"}>📲 Send ${empty} to phone</button>`;
  }
  else if (TESTS.length) h += `<div class="sec">Sync</div><div class="card"><b>Auto-sync is off</b><div class="muted">Add the sync link in Settings so tests go to the laptop by themselves.</div></div>`;
  if (!S.engineer && !(S.syncUrl && !S.sheetName)) h += `<div class="card" style="margin-top:14px"><b>First time?</b><div class="muted">Add your name and project in Settings — they go on every report.</div></div>`;
  if (!shown.length) h += `<div class="empty">${TESTS.length ? "No tests here." : "No tests yet."}<br>${S.syncUrl ? "Tap <b>Get today's tests</b> above, or " : "Tap "}<b>New Test</b> below.</div>`;
  for (const [d, list] of Object.entries(byDay)) {
    const label = new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
    h += `<div class="sec">${d === td ? "Today · " : ""}${esc(label)}</div><div class="group" style="--inset:58px">`;
    for (const t of list) {
      const st = Report.testStatus(t);
      const ok = !needsExport(t);
      const state = !hasWork(t) && !t.photosPurged ? "not started" : t.photosPurged ? "photos cleared" : ok ? (S.syncUrl ? "sent ✓" : "exported ✓") : S.syncUrl ? "waiting to sync" : "not exported";
      h += `<button class="cell test" data-open="${t.id}">${iconFor(t.system)}
        <div class="main"><div class="t1">${esc(t.system || "Untitled test")}</div>
        <div class="t2">${esc([t.sr ? "Sr " + t.sr : "", t.project, t.time].filter(Boolean).join(" · "))}${t.photos.length ? ` · ${t.photos.length} photos` : ""} · <span style="${ok || !hasWork(t) ? "" : "color:var(--cmt)"}">${state}</span>${t.sheetChanged ? ` · <span style="color:var(--cmt)">sheet changed</span>` : ""}</div></div>
        <span class="chip ${statusClass(st)}">${esc(st)}</span><span class="chev">›</span></button>`;
    }
    h += `</div>`;
  }
  $("#view").innerHTML = h;
  paintSync();
  $("#home-seg").onclick = (e) => { const b = e.target.closest("[data-f]"); if (b) { HOME_FILTER = b.dataset.f; renderHome(); } };
  if ($("#home-me-ok")) $("#home-me-ok").onclick = async () => {
    const v = $("#home-me").value;
    if (!v) return toast("Choose your name");
    applyMember(v); await kvSet("settings", S); toast(`Hi ${S.engineer || S.sheetName} 👋`); renderHome(); getPlans();
  };
  if (S.syncUrl && (!S.team || !S.team.length || Date.now() - (S.teamAt || 0) > 86400000)) loadTeam().then((ch) => { if (ch && route.name === "home") renderHome(); });
  if ($("#get-plans")) $("#get-plans").onclick = getPlans;
  if ($("#send-plans")) $("#send-plans").onclick = sendPlans;
  $("#view").onclick = (e) => { const b = e.target.closest("[data-open]"); if (b) go({ name: "test", id: b.dataset.open }); };
  $("#fab").className = "fab glass tabbar";
  $("#fab").innerHTML = `<button class="on">${svgI("tests")}Tests</button><button id="new">${svgI("add")}New Test</button>
    <button id="exp" ${pending ? "" : "disabled"}>${pending ? `<span class="badge">${pending}</span>` : ""}${svgI("sync")}${S.syncUrl ? "Sync" : "Export"}</button><button id="tab-set">${svgI("gear")}Settings</button>`;
  $("#new").onclick = newTest;
  $("#exp").onclick = () => (S.syncUrl ? syncNow(true) : doExport(false));
  $("#tab-set").onclick = () => go({ name: "settings" });
}

async function newTest() {
  const t = { id: uid(), date: today(), sr: "", project: "", time: "", system: "", activity: "", witness: S.engineer, remarks: "",
    tags: [], photos: [], createdAt: Date.now() };
  TESTS.push(t); await save(t);
  go({ name: "test", id: t.id, edit: true });
}

/* ---------------- Edit test details ---------------- */
function renderEdit(id) {
  const t = TESTS.find((x) => x.id === id); if (!t) return go({ name: "home" });
  setHeader(t.system ? "Edit test" : "New test", true);
  const col = (k) => t.tags.map((g) => g[k] || "").join("\n");
  $("#view").innerHTML = `
  <div class="card">
    <div class="grid2">
      <div><label>Date</label><input type="date" id="f-date" value="${esc(t.date)}"></div>
      <div><label>Time</label><input id="f-time" value="${esc(t.time)}" placeholder="9:00" inputmode="numeric"></div>
    </div>
    <div class="grid2">
      <div><label>Sr. (from invitation)</label><input id="f-sr" value="${esc(t.sr)}" inputmode="numeric"></div>
      <div><label>Project</label><input id="f-project" list="dl-p" value="${esc(t.project)}"></div>
    </div>
    <label>Equipment / System</label><input id="f-system" list="dl-s" value="${esc(t.system)}">
    <label>Activity</label><input id="f-activity" list="dl-a" value="${esc(t.activity)}">
    <label>Witness T&amp;C Engineer</label><input id="f-witness" value="${esc(t.witness)}">
    <label>With me in the test (optional)</label><input id="f-withMe" value="${esc(t.withMe)}" placeholder="e.g. Ahmed Ali, Yasser">
    <label>Location for the summary (optional)</label><input id="f-location" value="${esc(t.location)}" placeholder="Empty = Project - Zone/Floor">
    ${dlist("dl-p", S.projects)}${dlist("dl-s", S.systems)}${dlist("dl-a", S.activities)}
  </div>
  <div class="card">
    <b>Equipment tags</b>
    <div class="hint">One per line, same order in the three boxes. Tip: in WhatsApp, press and hold the text in the invitation photo, Copy, then paste here.</div>
    <label>Equipment Tag Name</label><textarea id="f-tags" rows="4" placeholder="P-1FM-A&#10;P-1FM-E">${esc(col("tag"))}</textarea>
    <div class="grid2">
      <div><label>Qty. (optional)</label><textarea id="f-qty" rows="3" placeholder="2&#10;2" inputmode="numeric"></textarea></div>
      <div><label>Bundle</label><textarea id="f-bundles" rows="3" placeholder="HO-013">${esc(col("bundle"))}</textarea></div>
    </div>
    <label>Zone / Floor</label><textarea id="f-zones" rows="3" placeholder="FM/01-1M-051">${esc(col("zone"))}</textarea>
    <div class="hint">If a box has one line only, it's used for every tag.<br>
      Qty. 2 splits a tag into two units: P-1FM-A → P-1FM-A-1 and P-1FM-A-2. You can rename them after.</div>
  </div>
  <div class="card"><b>Photo checklist</b>
    <div class="hint">Shots needed for each tag. Filled automatically from the system name. If you change it, the new list is remembered for every test of this system.</div>
    <textarea id="f-shots" rows="5">${esc((t.shots && t.shots.length ? t.shots : shotsFor(t.system)).join("\n"))}</textarea>
    <button class="btn ghost" id="f-reshots" style="margin-top:8px">Reset from system name</button>
  </div>
  <div class="card"><label style="margin-top:0">General remarks</label><textarea id="f-remarks">${esc(t.remarks)}</textarea></div>
  <button class="btn danger block" id="del">Delete test</button>`;
  $("#fab").className = "fab glass"; $("#fab").innerHTML = `<button class="btn" id="ok">Save</button>`;
  $("#ok").onclick = async () => {
    const v = (k) => $("#f-" + k).value.trim();
    ["date", "time", "sr", "project", "system", "activity", "witness", "withMe", "location", "remarks"].forEach((k) => (t[k] = v(k)));
    const lines = (k) => v(k).split(/\n/).map((s) => s.trim()).filter(Boolean);
    const rawTags = lines("tags"), rawZones = lines("zones"), rawBundles = lines("bundles"), qty = lines("qty").map((x) => parseInt(x, 10) || 1);
    const pick = (arr, i) => arr.length === 1 ? arr[0] : arr[i] || "";
    const tags = [], zones = [], bundles = [];
    rawTags.forEach((tg, i) => expandTag(tg, pick(qty, i)).forEach((u) => { tags.push(u); zones.push(pick(rawZones, i)); bundles.push(pick(rawBundles, i)); }));
    t.shots = lines("shots");
    if (await learnChecklist(t)) toast(`Photo list saved for every "${t.system}" test`, 2600);
    const old = t.tags;
    const used = new Set();
    t.tags = tags.map((tag, i) => {
      let prev = old[i] && old[i].tag === tag ? old[i] : old.find((g) => g.tag === tag && !used.has(g.id));
      if (!prev && old[i] && !used.has(old[i].id) && !tags.includes(old[i].tag)) prev = old[i];
      if (prev) used.add(prev.id);
      return { id: prev ? prev.id : uid(), tag, zone: zones[i], bundle: bundles[i], status: prev ? prev.status : "", remark: prev ? prev.remark : "" };
    });
    const ids = new Set(t.tags.map((g) => g.id));
    t.photos.forEach((p) => { if (p.tagId && p.tagId !== FORM && !ids.has(p.tagId)) p.tagId = ""; });
    if (!t.tags.length) return toast("Add at least one equipment tag");
    await save(t);
    go({ name: "test", id: t.id });
  };
  $("#f-reshots").onclick = () => { $("#f-shots").value = shotsFor($("#f-system").value).join("\n"); };
  $("#f-system").onchange = () => { if (!$("#f-shots").value.trim() || !(t.shots && t.shots.length)) $("#f-shots").value = shotsFor($("#f-system").value).join("\n"); };
  $("#del").onclick = async () => {
    if (!confirm("Delete this test and its photos from the phone?")) return;
    for (const p of t.photos) await dbDelPhoto(p.id);
    for (const v of t.videos || []) await dbDelPhoto(v.id);
    await dbDelTest(t.id); TESTS = TESTS.filter((x) => x.id !== t.id);
    go({ name: "home" });
  };
}

/* ---------------- Test view (tags + photos) ---------------- */
async function renderTest(id, keepScroll) {
  const t = TESTS.find((x) => x.id === id); if (!t) return go({ name: "home" });
  if (!t.shots) { t.shots = shotsFor(t.system); await dbPutTest(t); }
  const y = window.scrollY;
  setHeader(t.sr ? "Sr " + t.sr : t.system || "Test", true, `<button id="edit">Edit</button>`, true);
  $("#edit").onclick = () => go({ name: "test", id, edit: true });
  const st = Report.testStatus(t);
  const thumbs = async (tagId) => {
    let h = "";
    for (const p of t.photos.filter((p) => (p.tagId || "") === tagId)) {
      const u = await photoURL(p.id);
      const f = isFormP(p);
      h += `<button class="thumb" data-photo="${p.id}">${u ? `<img src="${u}" alt="">` : `<span class="gone">cleared</span>`}${f ? "" : `<i class="${p.status}"></i>`}${f ? `<span class="cap">📄 Form</span>` : p.shot ? `<span class="cap">${esc(p.shot)}</span>` : ""}</button>`;
    }
    return h + (t.photosPurged ? "" : `<button class="add" data-cam="${tagId}" aria-label="Add photo">+</button>`);
  };
  const checklist = (g) => {
    if (!t.shots.length) return "";
    const ps = t.photos.filter((p) => p.tagId === g.id);
    const done = t.shots.filter((s) => ps.some((p) => p.shot === s)).length;
    return `<div class="shots-h">Photo checklist · ${done} of ${t.shots.length}</div><div class="shots">${t.shots.map((s) => {
      const p = ps.filter((x) => x.shot === s);
      const cls = !p.length ? "" : p.some((x) => x.status === "R") ? "R" : p.some((x) => x.status === "C") ? "C" : "A";
      return `<button class="shot ${cls ? "done " + cls : ""}" data-shot="${esc(s)}" data-tg="${g.id}" ${t.photosPurged ? "disabled" : ""}><span class="ck"></span>${esc(s)}</button>`;
    }).join("")}</div>`;
  };
  const formRow = (g) => {
    const n = t.photos.filter((p) => p.tagId === g.id && p.shot === FORM_SHOT).length;
    return `<div class="shots"><button class="shot ${n ? "done A" : "form-missing"}" data-shot="${FORM_SHOT}" data-tg="${g.id}" ${t.photosPurged ? "disabled" : ""}><span class="ck"></span>${n ? `Site test form · ${n} page(s)` : "Site test form"}</button></div>`;
  };
  const formN = t.photos.filter((p) => p.tagId === FORM).length;
  let h = `<div class="row" style="flex-wrap:nowrap;align-items:flex-start;gap:12px;margin:0 4px 2px">${iconFor(t.system, "width:40px;height:40px;border-radius:10px;margin-top:4px;")}
      <div class="big mid" style="margin:0">${esc(t.system || "Untitled test")}</div></div>
    <div class="bigsub">${esc([t.project, t.date, t.time, t.activity].filter(Boolean).join(" · "))}${t.withMe ? " · with " + esc(t.withMe) : ""}</div>
    <div class="group">
      <div class="cell" style="cursor:default"><div class="main">Result</div><span class="chip ${statusClass(st)}">${esc(st)}</span></div>
      <button class="cell" id="t-share"><div class="main" style="pointer-events:none">Summary</div><span style="color:var(--accent);pointer-events:none">Share to WhatsApp</span><span class="chev" style="pointer-events:none">›</span></button>
    </div><div style="height:14px"></div>`;
  for (const g of t.tags) {
    const s = Report.tagStatus(t, g);
    h += `<div class="card tag s-${s}">
      <div class="row" style="justify-content:space-between"><h3>${esc(g.tag)}</h3><span class="chip ${s}">${s}</span></div>
      <div class="meta">${esc([g.zone, g.bundle].filter(Boolean).join(" · "))}</div>
      <div class="seg" data-tag="${g.id}">
        <button data-st="" class="${!g.status ? "on" : ""}">Auto</button>
        <button data-st="Pass" class="pass ${g.status === "Pass" ? "on" : ""}">Pass</button>
        <button data-st="Fail" class="fail ${g.status === "Fail" ? "on" : ""}">Fail</button>
      </div>
      <input class="remark" data-tag="${g.id}" value="${esc(g.remark)}" placeholder="Remark for this tag (optional)" style="margin-top:8px">
      ${checklist(g)}
      ${formRow(g)}
      <div class="thumbs">${await thumbs(g.id)}</div>
      <div class="thumbs" style="margin-top:6px">${(t.videos || []).filter((v) => v.tagId === g.id).map((v, i) => `<button class="thumb" data-video="${v.id}" style="display:flex;align-items:center;justify-content:center;flex-direction:column;gap:2px"><span style="font-size:26px">🎬</span><span class="cap">Video ${i + 1} · ${(v.size / 1048576).toFixed(0)} MB</span></button>`).join("")}${t.photosPurged ? "" : `<button class="btn ghost" data-addvid="${g.id}" style="padding:10px 14px">🎥 Add video</button>`}</div>
    </div>`;
  }
  if (formN) h += `<div class="card"><b>Site test form (whole test)</b> <span class="chip Pass">${formN} page(s)</span>
    <div class="thumbs">${await thumbs(FORM)}</div></div>`;
  h += `<div class="sec">General photos</div><div class="card"><div class="hint" style="margin:0">Not linked to a specific tag.</div><div class="thumbs" style="margin-top:8px">${await thumbs("")}</div></div>`;
  if (S.syncUrl && !t.photosPurged) h += needsExport(t)
    ? `<button class="btn block" id="t-sync" style="margin:6px 0 8px;background:var(--pass)">Finished — Sync</button>`
      + `<button class="btn ghost block" id="t-nosync" style="margin:0 0 14px;background:transparent">Already on the laptop — mark as sent</button>`
    : `<div class="sync-bar">Sent${t.exportedAt ? " " + new Date(t.exportedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""} · on the laptop within 5 min</div><div class="hint" style="margin:0 16px 14px">Any later change needs another sync.</div>`;
  if (t.photosPurged) h += `<div class="muted" style="text-align:center">Photos were cleared from the phone ${S.purgeDays} day(s) after export. They're on the laptop.</div>`;
  $("#view").innerHTML = h;
  if (keepScroll) window.scrollTo(0, y);

  $("#view").onclick = async (e) => {
    if (e.target.id === "t-share") return shareSummary(t);
    if (e.target.id === "t-nosync") { if (!confirm("Mark this test as sent? Only do this if it's already on the laptop.")) return; t.exportedAt = Date.now(); t.updatedAt = t.exportedAt; await dbPutTest(t); toast("OK — marked as synced"); return renderTest(t.id, true); }
    if (e.target.id === "t-sync") {
      const miss = t.tags.reduce((n, g) => n + t.shots.filter((s) => !t.photos.some((p) => p.tagId === g.id && p.shot === s)).length, 0);
      const noForm = t.tags.filter((g) => !t.photos.some((p) => p.tagId === g.id && p.shot === FORM_SHOT)).length;
      const warn = [miss ? `${miss} checklist photo(s) missing` : "", noForm ? `${noForm} tag(s) without site test form` : ""].filter(Boolean).join(" and ");
      if (warn && !confirm(`Heads up: ${warn}.\nSync anyway?`)) return;
      e.target.disabled = true; e.target.textContent = "Sending…";
      await syncNow(true, t.id);
      return renderTest(t.id, true);
    }
    const sh = e.target.closest("[data-shot]");
    if (sh) return capture(t.id, sh.dataset.tg, "any", sh.dataset.shot);
    const cam = e.target.closest("[data-cam]");
    if (cam) return capture(t.id, cam.dataset.cam, "any", cam.dataset.cam && cam.dataset.cam !== FORM ? nextShot(t, cam.dataset.cam) : "");
    const vd = e.target.closest("[data-video]"); if (vd) return openVideo(t.id, vd.dataset.video);
    const av = e.target.closest("[data-addvid]"); if (av) return addVideo(t.id, av.dataset.addvid);
    const ph = e.target.closest("[data-photo]");
    if (ph) return openPhoto(t.id, ph.dataset.photo);
    const sb = e.target.closest(".seg button");
    if (sb) {
      const g = t.tags.find((x) => x.id === sb.parentElement.dataset.tag);
      if (g.status !== sb.dataset.st) { g.status = sb.dataset.st; await save(t); } renderTest(t.id, true);
    }
  };
  $("#view").onchange = async (e) => {
    if (e.target.classList.contains("remark")) {
      const g = t.tags.find((x) => x.id === e.target.dataset.tag), v = e.target.value.trim();
      if (g.remark !== v) { g.remark = v; await save(t); }
    }
  };
  $("#fab").className = "fab glass"; $("#fab").innerHTML = t.photosPurged ? "" :
    `<button class="btn ghost" id="lib">From library</button><button class="btn" id="shot">📷 Photo</button>`;
  if (!t.photosPurged) {
    const go2 = (tagId, lib) => capture(t.id, tagId, lib, tagId && tagId !== FORM ? nextShot(t, tagId) : "");
    const choose = (lib) => {
      if (!t.tags.length) return go2("", lib);
      pickTag(t, (tagId) => go2(tagId, lib));
    };
    $("#shot").onclick = () => choose(false);
    $("#lib").onclick = () => choose(true);
  }
}

async function shareSummary(t) {
  const text = Report.whatsappText(t, S);
  // photos to pick (forms last); cleared photos are skipped
  const list = [];
  for (const p of [...t.photos].sort((a, b) => isFormP(a) - isFormP(b))) { const u = await photoURL(p.id); if (u) list.push({ p, u }); }
  const tagOf = (p) => { const g = t.tags.find((x) => x.id === p.tagId); return isFormP(p) ? "Form" : g ? g.tag : "General"; };
  const bg = sheet(`<b>Summary</b><textarea id="sum-t" rows="${Math.min(8, text.split("\n").length + 1)}" style="margin-top:10px;font-size:14px">${esc(text)}</textarea>
    <div class="hint">You can edit it before sending.</div>
    ${list.length ? `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px"><b>Add photos <span id="sum-n" class="muted"></span></b><button class="btn ghost" id="sum-none" style="padding:4px 10px;font-size:13px">Clear</button></div>
    <div class="thumbs" id="sum-ph">${list.map(({ p, u }) => `<button class="thumb" data-pick="${p.id}" style="outline-offset:-3px"><img src="${u}" alt="" style="width:100%;height:100%;max-height:none;object-fit:cover;border-radius:0">
      <span class="cap">${esc(tagOf(p))}${p.shot && !isFormP(p) ? " · " + esc(p.shot) : ""}</span><b class="ck" style="display:none;position:absolute;top:4px;left:4px;background:#1f9d55;color:#fff;border-radius:50%;width:22px;height:22px;line-height:22px;font-size:13px;text-align:center">✓</b></button>`).join("")}</div>` : ""}
    <div class="row" style="margin-top:12px"><button class="btn ghost" id="sum-copy" style="flex:1">Copy</button><button class="btn" id="sum-wa" style="flex:1;background:#1f9d55">Send to WhatsApp</button></div>`);
  const val = () => bg.querySelector("#sum-t").value;
  const picked = new Set();
  const paint = () => {
    bg.querySelectorAll("[data-pick]").forEach((b) => { const on = picked.has(b.dataset.pick); b.style.outline = on ? "3px solid #1f9d55" : "none"; b.querySelector(".ck").style.display = on ? "block" : "none"; });
    const n = bg.querySelector("#sum-n"); if (n) n.textContent = picked.size ? `(${picked.size} selected)` : "(tap to select)";
  };
  paint();
  bg.querySelectorAll("[data-pick]").forEach((b) => (b.onclick = () => { const id = b.dataset.pick; picked.has(id) ? picked.delete(id) : picked.add(id); paint(); }));
  const none = bg.querySelector("#sum-none"); if (none) none.onclick = () => { picked.clear(); paint(); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(val()); return true; }
    catch { try { bg.querySelector("#sum-t").select(); document.execCommand("copy"); return true; } catch { return false; } }
  };
  bg.querySelector("#sum-copy").onclick = async () => { if (await copy()) toast("Copied ✓"); };
  bg.querySelector("#sum-wa").onclick = async () => {
    if (picked.size) {
      const files = [];
      let i = 0;
      for (const { p } of list) {
        if (!picked.has(p.id)) continue;
        const buf = await getPhotoShare(p.id); if (!buf) continue;
        const name = `${++i}_${tagOf(p)}${p.shot && !isFormP(p) ? "_" + p.shot : ""}`.replace(/[^\w\u0600-\u06FF-]+/g, "_").slice(0, 60) + ".jpg";
        files.push(new File([buf], name, { type: "image/jpeg" }));
      }
      if (!navigator.canShare || !navigator.canShare({ files })) return toast("This phone can't share photos from here — send the text, then attach the photos from WhatsApp", 4500);
      await copy();   // WhatsApp sometimes drops the text when photos are attached -> it's on the clipboard to paste as caption
      try { await navigator.share({ files, text: val() }); toast("If the text is missing, paste it as the caption (it's copied)", 4500); }
      catch (e) { if (e.name !== "AbortError") toast("Couldn't share: " + e.message, 4000); }
      return;
    }
    if (navigator.share) { try { await navigator.share({ text: val() }); return; } catch (e) { if (e.name === "AbortError") return; } }
    location.href = "https://wa.me/?text=" + encodeURIComponent(val());
  };
}
// WhatsApp-size copy of a photo (long side 1600 px)
async function getPhotoShare(id) {
  const b = await dbGetPhoto(id);
  if (!b) return null;
  try {
    const img = await new Promise((res, rej) => { const u = URL.createObjectURL(b); const im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = rej; im.src = u; });
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
  } catch { return b; }
}

function sheet(html) {
  const bg = document.createElement("div");
  bg.className = "sheet-bg";
  // ✕ close button on every pop-up (long ones fill the screen, so tapping outside isn't possible)
  bg.innerHTML = `<div class="sheet"><div style="position:sticky;top:-14px;z-index:5;height:0;text-align:right"><button class="sheet-x" aria-label="Close" style="margin-top:-4px;width:34px;height:34px;border-radius:50%;border:0;background:rgba(120,120,128,.25);font-size:17px;font-weight:700;color:inherit">✕</button></div>${html}</div>`;
  bg.querySelector(".sheet-x").addEventListener("click", (e) => { e.stopPropagation(); bg.remove(); });
  bg.onclick = (e) => { if (e.target === bg) bg.remove(); };
  document.body.appendChild(bg);
  return bg;
}
function pickTag(t, cb) {
  const bg = sheet(`<b>Photo for which tag?</b><div style="display:grid;gap:8px;margin-top:12px">
    ${t.tags.map((g) => { const n = nextShot(t, g.id); return `<button class="btn ghost" data-t="${g.id}">${esc(g.tag)}${n ? `<span class="muted" style="font-weight:500"> · next: ${esc(n)}</span>` : ""}</button>`; }).join("")}
    <button class="btn ghost" data-t="">General</button></div>`);
  bg.onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) { bg.remove(); cb(b.dataset.t); } else if (e.target === bg) bg.remove(); };
}

async function openPhoto(testId, photoId, isNew) {
  const t = TESTS.find((x) => x.id === testId);
  const p = t.photos.find((x) => x.id === photoId);
  if (!p) return;
  const u = await photoURL(p.id);
  const bg = sheet(`
    ${u ? `<img src="${u}" alt="">` : `<div class="muted">Photo cleared from phone.</div>`}
    <div class="grid2">
      <div><label>Tag</label><select id="p-tag">${t.tags.map((g) => `<option value="${g.id}"${g.id === p.tagId ? " selected" : ""}>${esc(g.tag)}</option>`).join("")}${p.tagId === FORM ? `<option value="${FORM}" selected>Site test form (whole test)</option>` : ""}<option value=""${!p.tagId ? " selected" : ""}>General</option></select></div>
      <div><label>Shot</label><select id="p-shot"><option value="">Other</option>${opts([...(t.shots || []), FORM_SHOT], p.shot)}</select></div>
    </div>
    <div class="seg" id="p-st">
      <button data-st="A" class="pass ${p.status === "A" ? "on" : ""}">Accepted</button>
      <button data-st="C" class="cmt ${p.status === "C" ? "on" : ""}">Comment</button>
      <button data-st="R" class="fail ${p.status === "R" ? "on" : ""}">Rejected</button>
    </div>
    <div id="p-iss-wrap" ${p.status === "A" ? "hidden" : ""}><label>Issue type</label><select id="p-iss"><option value="">—</option>${opts(S.issues, p.issue)}</select></div>
    <label>Comment</label><textarea id="p-cmt" placeholder="What did you see?">${esc(p.comment)}</textarea>
    <div class="row" style="margin-top:14px"><button class="btn danger" id="p-del">Delete</button>
      ${isNew ? `<button class="btn ghost" id="p-more" style="flex:1">Save + next 📷</button>` : ""}
      <button class="btn" id="p-ok" style="flex:1">Save</button></div>`);
  let status = p.status;
  bg.querySelector("#p-st").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    status = b.dataset.st;
    bg.querySelectorAll("#p-st button").forEach((x) => x.classList.toggle("on", x === b));
    bg.querySelector("#p-iss-wrap").hidden = status === "A";
  };
  const commit = async () => {
    const before = JSON.stringify([p.tagId, p.status, p.shot, p.issue, p.comment]);
    p.tagId = bg.querySelector("#p-tag").value; p.status = status;
    p.shot = p.tagId === FORM ? FORM_SHOT : bg.querySelector("#p-shot").value;
    p.issue = status === "A" ? "" : bg.querySelector("#p-iss").value;
    p.comment = bg.querySelector("#p-cmt").value.trim();
    // just opening and closing a photo is not a change -> don't ask for a new sync
    if (isNew || JSON.stringify([p.tagId, p.status, p.shot, p.issue, p.comment]) !== before) await save(t);
    bg.remove(); renderTest(t.id, true);
  };
  bg.querySelector("#p-ok").onclick = commit;
  if (isNew) bg.querySelector("#p-more").onclick = async () => {
    const tg = bg.querySelector("#p-tag").value; await commit();
    capture(t.id, tg, "any", tg && tg !== FORM ? nextShot(t, tg) : "");
  };
  bg.querySelector("#p-del").onclick = async () => {
    if (!confirm("Delete this photo?")) return;
    t.photos = t.photos.filter((x) => x.id !== p.id); await dbDelPhoto(p.id);
    await save(t); bg.remove(); renderTest(t.id, true);
  };
}

/* ---------------- Settings ---------------- */
function renderSettings() {
  setHeader("Settings", true);
  const ta = (k) => `<label>${k[0].toUpperCase() + k.slice(1)} list (one per line)</label><textarea id="s-${k}" rows="5">${esc((S[k] || []).join("\n"))}</textarea>`;
  $("#view").innerHTML = `
  <div class="card">
    <label style="margin-top:0">Who are you? (team list)</label>${teamSelect("s-member")}
    <div class="hint">Picking your name fills the two boxes below. Not in the list? Type them yourself.</div>
    <label>Your name in reports &amp; WhatsApp (English)</label><input id="s-engineer" value="${esc(S.engineer)}">
    <label>Your name as written in the invitation sheet</label><input id="s-sheetName" value="${esc(S.sheetName || "")}" placeholder="e.g. أحمد علي">
    <label>Project name (report subtitle)</label><input id="s-projectName" value="${esc(S.projectName)}" placeholder="e.g. Holy Haram Expansion">
    <div class="grid2">
      <div><label>Discipline</label><input id="s-discipline" value="${esc(S.discipline)}"></div>
      <div><label>Clear photos after (days)</label><input id="s-purgeDays" type="number" min="0" value="${esc(S.purgeDays)}"></div>
    </div>
    <label>Report title</label><input id="s-reportTitle" value="${esc(S.reportTitle)}">
  </div>
  <div class="card"><b>Auto-sync to laptop</b>
    <div class="hint">Paste the sync link and key from the setup steps. Tap "Finished — sync this test" at the bottom of each test when you're done.</div>
    <label>Sync link</label><input id="s-syncUrl" value="${esc(S.syncUrl)}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off">
    <label>Key</label><input id="s-syncKey" value="${esc(S.syncKey)}" autocapitalize="off" autocorrect="off">
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="s-autoSync" style="width:auto" ${S.autoSync ? "checked" : ""}> Also sync automatically (1.5 min after the last change)</label>
    <button class="btn ghost block" id="s-test" style="margin-top:8px">Test connection</button></div>
  <div class="card"><b>Photo checklists</b>
    <div class="hint">One line per equipment type: <code>keyword | keyword = shot; shot; shot</code>. The first line whose keyword is in the System name is used. <code>*</code> = any other system.</div>
    <textarea id="s-checklists" rows="10" style="font-size:13px">${esc(S.checklists)}</textarea>
    <button class="btn ghost" id="s-ckreset" style="margin-top:8px">Restore default checklists</button></div>
  <div class="card">${ta("issues")}${ta("projects")}${ta("systems")}${ta("activities")}</div>
  <div class="card"><b>Storage</b><div class="muted" id="s-store">Checking…</div><hr>
    <button class="btn ghost block" id="s-reexp">Share ZIP of all tests that still have photos (manual backup)</button></div>`;
  navigator.storage?.estimate?.().then((e) => { $("#s-store").textContent = `${(e.usage / 1048576).toFixed(1)} MB used · ${TESTS.length} test(s) saved`; }).catch(() => ($("#s-store").textContent = `${TESTS.length} test(s) saved`));
  $("#s-reexp").onclick = () => doExport(true);
  $("#s-test").onclick = async () => {
    const url = $("#s-syncUrl").value.trim(), key = $("#s-syncKey").value.trim();
    if (!url) return toast("Paste the sync link first");
    try { const r = await callSync(url, { key, action: "ping" }); toast(r.ok ? "Connected ✓ — files go to " + (r.folder || "Drive") : "Error: " + r.error, 3500); }
    catch (e) { toast("Can't reach the link: " + e.message, 4000); }
  };
  $("#s-ckreset").onclick = () => { $("#s-checklists").value = DEFAULTS.checklists; };
  $("#fab").className = "fab glass"; $("#fab").innerHTML = `<button class="btn" id="s-ok">Save settings</button>`;
  $("#s-member").onchange = (e) => {
    const m = (S.team || []).find((x) => x.ar === e.target.value);
    if (m) { $("#s-engineer").value = m.en || m.ar; $("#s-sheetName").value = m.ar; }
  };
  if (S.syncUrl) loadTeam().then((ch) => { if (ch && route.name === "settings") { const v = $("#s-member").value; $("#s-member").outerHTML = teamSelect("s-member"); renderSettings(); } });
  $("#s-ok").onclick = async () => {
    ["engineer", "sheetName", "projectName", "discipline", "reportTitle"].forEach((k) => (S[k] = $("#s-" + k).value.trim()));
    const m = (S.team || []).find((x) => normName(x.ar) === normName(S.sheetName));
    S.myAliases = m ? m.aliases || [] : [];
    S.purgeDays = Math.max(0, parseFloat($("#s-purgeDays").value) || 0);
    S.checklists = $("#s-checklists").value.trim();
    S.syncUrl = $("#s-syncUrl").value.trim(); S.syncKey = $("#s-syncKey").value.trim(); S.autoSync = $("#s-autoSync").checked;
    ["issues", "projects", "systems", "activities"].forEach((k) => (S[k] = $("#s-" + k).value.split(/\n/).map((x) => x.trim()).filter(Boolean)));
    await kvSet("settings", S); toast("Saved"); go({ name: "home" });
  };
}

/* ---------------- Export ---------------- */
async function getPhotoBuf(id) {
  const b = await dbGetPhoto(id);
  return b ? new Uint8Array(await b.arrayBuffer()) : null;
}
// Smaller copy for the Word report (full-size photos still go in the folder) — keeps uploads light
async function getPhotoSmall(id) {
  const b = await dbGetPhoto(id);
  if (!b) return null;
  try {
    const img = await new Promise((res, rej) => { const u = URL.createObjectURL(b); const im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = rej; im.src = u; });
    const k = Math.min(1, 1100 / Math.max(img.width, img.height));
    if (k >= 1) return new Uint8Array(await b.arrayBuffer());
    const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const sb = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.72));
    return new Uint8Array(await sb.arrayBuffer());
  } catch { return new Uint8Array(await b.arrayBuffer()); }
}
async function doExport(all) {
  const list = TESTS.filter((t) => all ? !t.photosPurged : needsExport(t));
  if (!list.length) return toast("Nothing new to export");
  toast("Building reports…", 1800);
  try {
    const blob = await Report.buildExportZip(list, TESTS, S, getPhotoBuf, undefined, dbGetPhoto);
    const d = new Date();
    const name = `SiteTests_${today()}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}.zip`;
    const file = new File([blob], name, { type: "application/zip" });
    let done = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); done = true; }
      catch (e) { if (e.name === "AbortError") return toast("Export cancelled"); }
    }
    if (!done) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      done = confirm("Did the file save?");
    }
    if (done) {
      const now = Date.now();
      for (const t of list) { t.exportedAt = now; await dbPutTest(t); }
      toast(`Exported ${list.length} test(s) ✓`);
      render();
    }
  } catch (e) { console.error(e); alert("Export failed: " + e.message); }
}

/* ---------------- Auto-sync (Google Apps Script → Drive → laptop) ---------------- */
const SYNC = { state: "idle", last: 0, msg: "", timer: null, busy: false };
function syncLabel() {
  const n = TESTS.filter(needsExport).length;
  if (SYNC.state === "busy") return `☁︎ Syncing… ${SYNC.msg}`;
  if (SYNC.state === "offline") return `☁︎ No internet — ${n} test(s) will sync when online`;
  if (SYNC.state === "error") return `⚠︎ Sync failed: ${SYNC.msg} — tap to retry`;
  if (n) return `☁︎ ${n} test(s) not synced yet — tap to sync all`;
  return `☁︎ All synced${SYNC.last ? " · " + new Date(SYNC.last).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}`;
}
function paintSync() {
  const b = document.getElementById("sync-bar");
  const wait = SYNC.state === "idle" && TESTS.some(needsExport);
  if (b) { b.className = "sync-bar " + (wait ? "wait" : SYNC.state); b.textContent = syncLabel().replace(/^[☁︎⚠︎]+\s*/u, ""); b.onclick = () => syncNow(true); }
}
function scheduleSync(ms) {
  if (!S.syncUrl || !S.autoSync) return;
  clearTimeout(SYNC.timer);
  SYNC.timer = setTimeout(() => syncNow(false), ms);
}
async function callSync(url, payload) {
  // text/plain keeps it a "simple" request (no CORS preflight) — Apps Script accepts it
  const r = await fetch(url, { method: "POST", body: JSON.stringify(payload), redirect: "follow" });
  const txt = await r.text();
  try { return JSON.parse(txt); } catch { throw new Error(r.ok ? "unexpected reply (check the link and that access is 'Anyone')" : "HTTP " + r.status); }
}
function blobToBase64(blob) {
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
}
// Sends the ZIP in ~3 MB pieces (one big request fails on mobile data); each piece retried 3 times.
async function uploadInParts(name, b64, progress) {
  const CH = 4 * 1024 * 1024; // base64 chars, multiple of 4
  const total = Math.max(1, Math.ceil(b64.length / CH));
  for (let i = 0; i < total; i++) {
    progress(i + 1, total);
    let last;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const r = await callSync(S.syncUrl, { key: S.syncKey, action: "upload_chunk", name, index: i, total, data: b64.slice(i * CH, (i + 1) * CH) });
        if (r.ok) { last = null; break; }
        if (r.error === "unknown action") throw new Error("Update the Google sync script (new version needed for big tests)");
        last = new Error(r.error || "upload refused");
      } catch (e) {
        if (/Update the Google sync script/.test(e.message)) throw e;
        last = e; await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
      }
    }
    if (last) throw new Error(`${last.message} (part ${i + 1}/${total})`);
  }
}

// Asks Google which tests already arrived (by test id + version stamp) and marks them as sent.
// Fixes "it reached the laptop but the phone still says sync" (reply lost, app closed, weak signal).
async function checkReceipts(onlyId) {
  const list = TESTS.filter((t) => needsExport(t) && (!onlyId || t.id === onlyId));
  if (!S.syncUrl || !navigator.onLine || !list.length) return 0;
  let n = 0;
  try {
    const r = await callSync(S.syncUrl, { key: S.syncKey, action: "receipts", ids: list.map((t) => t.id) });
    if (!r.ok || !r.r) return 0;
    for (const t of list) {
      const got = r.r[t.id];
      if (got && got >= (t.updatedAt || 0)) { t.exportedAt = Date.now(); await dbPutTest(t); n++; }
    }
  } catch {}
  if (n) { if (route.name === "home") renderHome(); else if (route.name === "test") renderTest(route.id, true); paintSync(); }
  return n;
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock && !wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener?.("release", () => (wakeLock = null)); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
async function syncNow(manual, onlyId) {
  if (!S.syncUrl || SYNC.busy) return;
  await checkReceipts(onlyId);
  const list = TESTS.filter((t) => needsExport(t) && (!onlyId || t.id === onlyId));
  if (!list.length) { if (manual) toast("Everything is already sent ✓"); SYNC.state = "idle"; paintSync(); return; }
  if (!navigator.onLine) { SYNC.state = "offline"; paintSync(); if (manual) toast("No internet — will sync when you're back online"); return; }
  SYNC.busy = true; SYNC.state = "busy";
  keepAwake(true);   // screen stays on while uploading (iPhone pauses the app when the screen locks)
  let sent = 0;
  try {
    for (const t of list) {
      SYNC.msg = `${sent + 1}/${list.length}`; paintSync();
      const stamp = t.updatedAt || Date.now();
      const blob = await Report.buildExportZip([t], TESTS, S, getPhotoBuf, getPhotoSmall, dbGetPhoto);
      if (blob.size > 150 * 1048576) throw new Error(`"${t.system}" is too big (${(blob.size / 1048576).toFixed(0)} MB) — use manual export`);
      const name = `SiteTests_${t.date}_${String(t.sr || 0).padStart(2, "0")}_${t.id}_${stamp}_${Date.now()}.zip`;
      try {
        await uploadInParts(name, await blobToBase64(blob), (i, n) => { SYNC.msg = `${sent + 1}/${list.length}` + (n > 1 ? ` · part ${i}/${n}` : ""); paintSync(); });
      } catch (e) {
        // the reply may have been lost after Google already saved it -> ask before calling it a failure
        await new Promise((res) => setTimeout(res, 3000));
        const r = await callSync(S.syncUrl, { key: S.syncKey, action: "receipts", ids: [t.id] }).catch(() => null);
        if (!(r && r.ok && r.r && r.r[t.id] >= stamp)) throw e;
      }
      if ((t.updatedAt || 0) === stamp) { t.exportedAt = Date.now(); await dbPutTest(t); } // changed meanwhile → next round
      await learnChecklist(t);
      sent++;
    }
    SYNC.state = "idle"; SYNC.last = Date.now();
    if (manual) toast(`Sent ${sent} test(s) ✓ — on the laptop within 5 min`);
  } catch (e) {
    console.error(e);
    SYNC.state = navigator.onLine ? "error" : "offline"; SYNC.msg = e.message;
    if (manual) toast("Sync failed: " + e.message, 4000);
    scheduleSync(5 * 60000);
  } finally {
    keepAwake(false);
    SYNC.busy = false; paintSync();
    if (route.name === "home") renderHome();
    if (TESTS.some(needsExport) && SYNC.state === "idle") scheduleSync(90000);
  }
}

/* ---------------- Plans: tests prepared on the laptop or by Claude ----------------
   JSON: { "tests": [ { date, sr, project, time, system, activity, witness, remarks,
                        tags: [ { tag, zone, bundle, qty } ] } ] }                     */
const IS_DESKTOP = window.matchMedia && matchMedia("(pointer: fine)").matches && !/iPhone|iPad|Android/i.test(navigator.userAgent);
// Arabic-friendly name matching: أحمد = احمد, spaces/diacritics ignored
function normName(s) {
  return String(s || "").replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
}
function splitNames(s) { return String(s || "").split(/[,،\n&\/]+| و (?=\S)/).map((x) => x.trim()).filter(Boolean); }
// ---- team list (kept on Google Drive, cached on the phone) ----
async function loadTeam() {
  if (!S.syncUrl || !navigator.onLine) return false;
  try {
    const r = await callSync(S.syncUrl, { key: S.syncKey, action: "team" });
    if (!r.ok || !Array.isArray(r.members)) return false;
    const changed = JSON.stringify(r.members) !== JSON.stringify(S.team || []);
    S.team = r.members; S.teamAt = Date.now();
    const m = S.sheetName && S.team.find((x) => normName(x.ar) === normName(S.sheetName));
    if (m) S.myAliases = m.aliases || [];
    await kvSet("settings", S);
    return changed;
  } catch { return false; }
}
function teamSelect(id) {
  const list = [...(S.team || [])].sort((a, b) => (a.en || a.ar).localeCompare(b.en || b.ar));
  if (!list.length) return `<select id="${id}" disabled><option value="">Team list not loaded yet (needs internet + sync link)</option></select>`;
  return `<select id="${id}"><option value="">— Choose your name —</option>${list.map((m) =>
    `<option value="${esc(m.ar)}"${normName(m.ar) === normName(S.sheetName) ? " selected" : ""}>${esc(m.en ? `${m.en} — ${m.ar}` : m.ar)}</option>`).join("")}</select>`;
}
function applyMember(ar) {
  const m = (S.team || []).find((x) => x.ar === ar);
  if (!m) return;
  S.sheetName = m.ar; S.engineer = m.en || m.ar; S.myAliases = m.aliases || [];
}

async function getPlans() {
  if (!navigator.onLine) return toast("No internet");
  toast("Checking…", 1200);
  try {
    const r = await callSync(S.syncUrl, { key: S.syncKey, action: "plans" });
    if (!r.ok) throw new Error(r.error);
    let added = 0, skipped = 0, notMine = 0, updated = 0, flagged = 0, removed = 0;
    const team = !!S.sheetName;   // team mode: only my rows, and plans stay on Drive for the others
    const me = normName(S.sheetName);
    const mine = new Set([S.sheetName, ...(S.myAliases || [])].map(normName));
    // several publishes of the same day's sheet can be on Drive -> use only the NEWEST one per date
    const parsed = [];
    for (const pl of r.plans || []) { try { parsed.push({ pl, data: JSON.parse(pl.content) }); } catch {} }
    const newest = {};
    for (const p of parsed) {
      if (!/_xlsx_/.test(p.pl.name || "") || !p.data.rev) continue;
      const d = (p.data.tests && p.data.tests[0] && p.data.tests[0].date) || "";
      if (!newest[d] || p.data.rev > newest[d].data.rev) newest[d] = p;
    }
    const use = parsed.filter((p) => !/_xlsx_/.test(p.pl.name || "") || !p.data.rev ||
      newest[(p.data.tests && p.data.tests[0] && p.data.tests[0].date) || ""] === p);
    for (const { pl, data } of use) {
      for (const x0 of data.tests || []) {
        const names = x0.witnesses && x0.witnesses.length ? x0.witnesses : [x0.witness, ...splitNames(x0.withMe)].filter(Boolean);
        let x = x0;
        if (team) {
          // the test belongs to the FIRST name in the witness cell; the others appear as "with me"
          const first = normName(names[0]);
          if (!(mine.has(first) || (me.length > 5 && first.includes(me)))) {
            notMine++;
            // the row was moved to someone else and I haven't started it -> remove my copy
            const was = TESTS.find((t) => t.date === x0.date && String(t.sr) === String(x0.sr) && t.system === x0.system && t.planSig && !hasWork(t));
            if (was) { TESTS = TESTS.filter((t) => t !== was); await dbDelTest(was.id); removed++; }
            continue;
          }
          x = { ...x0, witness: S.engineer || S.sheetName, withMe: names.filter((n) => !mine.has(normName(n))).join("، ") };
        } else if (x0.witnesses && !x0.withMe) {
          x = { ...x0, witness: names[0] || "", withMe: names.slice(1).join("، ") };
        }
        const sig = JSON.stringify([x.time, x.project, x.activity, x.withMe, x.remarks, x.tags]);
        const mkTags = () => {
          const tags = [];
          for (const g of x.tags || []) for (const u of expandTag(String(g.tag || "").trim(), parseInt(g.qty, 10) || 1))
            tags.push({ id: uid(), tag: u, zone: g.zone || "", bundle: g.bundle || "", status: "", remark: "" });
          return tags;
        };
        const same = TESTS.find((t) => t.date === x.date && String(t.sr) === String(x.sr) && t.system === x.system);
        if (same) {
          if (same.planSig === sig) { skipped++; continue; }
          if (!hasWork(same)) {           // the sheet was edited and I haven't started -> take the new version
            Object.assign(same, { project: x.project || "", time: x.time || "", activity: x.activity || "", withMe: x.withMe || "",
              remarks: x.remarks || "", tags: mkTags(), planSig: sig, sheetChanged: false });
            await dbPutTest(same); updated++;
          } else if (!same.sheetChanged) { // already working on it -> don't touch, just flag it
            same.sheetChanged = true; same.planSig = sig; await dbPutTest(same); flagged++;
          } else skipped++;
          continue;
        }
        const t = { id: uid(), date: x.date || today(), sr: String(x.sr ?? ""), project: x.project || "", time: x.time || "", system: x.system || "",
          activity: x.activity || "", witness: x.witness || S.engineer, withMe: x.withMe || "", location: x.location || "", remarks: x.remarks || "", tags: mkTags(), photos: [], shots: shotsFor(x.system), createdAt: Date.now(), planSig: sig };
        TESTS.push(t); await dbPutTest(t); added++;
      }
      if (!team) await callSync(S.syncUrl, { key: S.syncKey, action: "delete", id: pl.id });
    }
    const bits = [added && `${added} new`, updated && `${updated} updated from the sheet`, removed && `${removed} moved to someone else`, flagged && `${flagged} changed in the sheet after you started — check them`].filter(Boolean);
    toast(bits.length ? bits.join(" · ") + " ✓" : skipped ? "Your tests are already here" : team && notMine ? "No tests for you in today's sheet" : "No new tests waiting", bits.length ? 4000 : 2600);
    render();
  } catch (e) { toast("Couldn't get tests: " + e.message, 4000); }
}
async function sendPlans() {
  const list = TESTS.filter((t) => !t.photos.length && !t.exportedAt);
  if (!list.length) return;
  if (!confirm(`Send ${list.length} test(s) to the phone?\nThey'll be removed from this computer after sending.`)) return;
  const tests = list.map((t) => ({ date: t.date, sr: t.sr, project: t.project, time: t.time, system: t.system, activity: t.activity,
    witness: t.witness, withMe: t.withMe, location: t.location, remarks: t.remarks, tags: t.tags.map((g) => ({ tag: g.tag, zone: g.zone, bundle: g.bundle, qty: 1 })) }));
  try {
    const r = await callSync(S.syncUrl, { key: S.syncKey, action: "plan_put", data: JSON.stringify({ tests }) });
    if (!r.ok) throw new Error(r.error);
    for (const t of list) await dbDelTest(t.id);
    TESTS = TESTS.filter((t) => !list.includes(t));
    toast(`Sent ✓ — on the phone tap "Get today's tests"`, 3500); render();
  } catch (e) { toast("Couldn't send: " + e.message, 4000); }
}

/* ---------------- Clean-up of exported photos ---------------- */
async function purgeOld() {
  const limit = (S.purgeDays ?? 2) * 86400000;
  for (const t of TESTS) {
    if (t.photosPurged || !t.exportedAt || (t.updatedAt || 0) > t.exportedAt) continue;
    if (Date.now() - t.exportedAt < limit) continue;
    for (const p of t.photos) { await dbDelPhoto(p.id); urls.delete(p.id); }
    for (const v of t.videos || []) await dbDelPhoto(v.id);
    t.videos = [];
    t.photosPurged = true; await dbPutTest(t);
  }
}

/* ---------------- Boot ---------------- */
(async function boot() {
  $("#vid").onchange = onVideo; $("#cam").onchange = onFiles; $("#pick").onchange = onFiles; $("#any").onchange = onFiles;
  try {
    await openDB();
    S = { ...DEFAULTS, ...((await kvGet("settings")) || {}) };
    TESTS = await dbAllTests();
    TESTS.forEach((t) => { t.tags ||= []; t.photos ||= []; });
    for (const t of TESTS) { // existing ZCV tests switch to the 2-photos-per-check list (photos already taken stay)
      if (/zone control|zcv/i.test(t.system || "") && (t.shots || []).join(";") !== ZCV_SHOTS.join(";")) { t.shots = ZCV_SHOTS.slice(); try { await dbPutTest(t); } catch (e) {} }
    }
    await purgeOld();
    navigator.storage?.persist?.();
  } catch (e) {
    $("#view").innerHTML = `<div class="empty">Storage is not available: ${esc(e.message)}.<br>Open the app from the Home Screen icon, not a private tab.</div>`;
    return;
  }
  render();
  window.addEventListener("online", () => scheduleSync(3000));
  window.addEventListener("offline", () => { SYNC.state = "offline"; paintSync(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { checkReceipts(); scheduleSync(3000); } });
  checkReceipts();
  scheduleSync(3000);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
