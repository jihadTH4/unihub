"use strict";
/* ================= helpers ================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (name, cls = "") => `<svg class="icon ${cls}"><use href="#i-${name}"/></svg>`;
const SEP = '<span class="sep">•</span>';

async function api(path, body) {
  const opt = { headers: { "X-UniHub-Token": window.API_TOKEN } };
  if (body !== undefined) {
    opt.method = "POST";
    opt.headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(body);
  }
  let r;
  try { r = await fetch(path, opt); } catch (e) { throw new Error("البرنامج غير متصل. يتم إعادة الاتصال…"); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 403 && /الجلسة/.test(data.error || "")) { location.reload(); }
  if (!r.ok) throw new Error(data.error || "حدث خطأ غير متوقع");
  return data;
}

function toast(msg, icon = "check-circle", ms = 3800) {
  const t = $("#toast");
  t.innerHTML = ic(icon) + `<span>${esc(msg)}</span>`;
  t.classList.remove("hide");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hide"), ms);
}

const fmtDT = new Intl.DateTimeFormat("ar-u-nu-latn", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const fmtD = new Intl.DateTimeFormat("ar-u-nu-latn", { day: "numeric", month: "short", year: "numeric" });
const fmtDay = new Intl.DateTimeFormat("ar-u-nu-latn", { day: "numeric" });
const fmtMon = new Intl.DateTimeFormat("ar-u-nu-latn", { month: "short" });
const ts = (t) => (typeof t === "string" ? Date.parse(t) / 1000 : t);
const dateTime = (t) => (t ? fmtDT.format(new Date(ts(t) * 1000)) : "—");
const dateOnly = (t) => (t ? fmtD.format(new Date(ts(t) * 1000)) : "");

function ago(t) {
  t = ts(t);
  if (!t) return "لم تتم بعد";
  const s = Math.max(0, Date.now() / 1000 - t);
  if (s < 60) return "الآن";
  if (s < 3600) return `منذ ${Math.floor(s / 60)} د`;
  if (s < 86400) return `منذ ${Math.floor(s / 3600)} س`;
  if (s < 86400 * 30) return `منذ ${Math.floor(s / 86400)} يوم`;
  return dateOnly(t);
}

function until(t) {
  const s = t - Date.now() / 1000;
  if (s <= 0) return { text: "انتهى الموعد", cls: "gray" };
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  let text;
  if (d >= 2) text = `بعد ${d} أيام`;
  else if (d === 1) text = `بعد يوم و${h} س`;
  else if (h >= 1) text = `بعد ${h} ساعة`;
  else text = `بعد ${m} دقيقة`;
  return { text, cls: s < 86400 ? "red" : s < 3 * 86400 ? "amber" : "blue" };
}

function size(b) {
  if (!b) return "";
  if (b < 1024) return b + " B";
  if (b < 1048576) return (b / 1024).toFixed(0) + " KB";
  return (b / 1048576).toFixed(1) + " MB";
}

const extBox = (ext) => {
  const e = (ext || "").replace(".", "").toLowerCase();
  return `<div class="ext ${esc(e)}">${esc(e.slice(0, 4)) || ic("file")}</div>`;
};

function statusPill(a) {
  if (a.status === "submitted") return `<span class="pill green">${ic("check")}تم التسليم</span>`;
  if (a.due && a.due < Date.now() / 1000) return `<span class="pill gray">لم يُسلّم</span>`;
  if (a.status === "draft") return `<span class="pill amber">مسودة</span>`;
  return `<span class="pill red">مطلوب</span>`;
}

// tiny, safe markdown for release notes and feedback
function md(src) {
  const lines = esc(src || "").replace(/\r/g, "").split("\n");
  let html = "", inList = false;
  const inline = (s) => s.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(https?:\/\/[^\s<]+)/g, '<a data-url="$1">$1</a>');
  for (const l of lines) {
    const li = l.match(/^\s*[-*]\s+(.*)/);
    if (li) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${inline(li[1])}</li>`; continue; }
    if (inList) { html += "</ul>"; inList = false; }
    const h = l.match(/^#{1,4}\s+(.*)/);
    if (h) html += `<h4>${inline(h[1])}</h4>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
  }
  if (inList) html += "</ul>";
  return `<div class="md">${html}</div>`;
}

const openFile = (p, reveal = false) => api("/api/open", { path: p, reveal }).catch((e) => toast(e.message, "alert"));
// links open in a new tab of this same browser (needs no help from Windows); inside the Android
// app, and if the browser blocks the new tab, the engine asks the system to open the link
const openUrl = (u) => {
  if (!document.documentElement.classList.contains("on-app") && /^https?:\/\//i.test(u)) {
    try { window.open(u, "_blank", "noopener"); return Promise.resolve(); } catch (e) {}
  }
  return api("/api/openurl", { url: u }).catch((e) => toast(e.message, "alert"));
};
const sep = () => (S && S.isWindows ? "\\" : "/");

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-open],[data-reveal],[data-url],[data-course],[data-go]");
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  if (el.dataset.open) openFile(el.dataset.open);
  else if (el.dataset.reveal) openFile(el.dataset.reveal, true);
  else if (el.dataset.url) openUrl(el.dataset.url);
  else if (el.dataset.course) go("course", { id: +el.dataset.course });
  else if (el.dataset.go) go(el.dataset.go);
});

function fileRow(f, o = {}) {
  const meta = [o.showCourse && f.course, f.category, dateOnly(f.mtime), size(f.size)].filter(Boolean).map(esc).join(SEP);
  return `<div class="item clickable hit" data-open="${esc(f.path)}" title="${esc(f.path)}">
    ${extBox(f.ext)}
    <div class="body"><div class="title" dir="auto">${o.nameHtml || esc(f.name)}</div>
      <div class="meta">${meta}</div>${o.extra || ""}</div>
    <div class="actions"><button class="btn sm ghost" data-reveal="${esc(f.path)}" title="إظهار في المجلد">${ic("folder")}</button></div>
  </div>`;
}

// A JavaScript bug (TypeError…) must never show raw English text: show a clear card with retry and a copyable report.
const isCodeErr = (e) => e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError;
function errView(e, where) {
  if (!isCodeErr(e)) return `<div class="empty">${ic("alert")}<div>${esc(e?.message || e)}</div></div>`;
  window.__crash = ["UniHub " + (typeof S !== "undefined" && S ? S.version : ""), "الصفحة: " + (where || current), "الخطأ: " + (e?.message || e), String(e?.stack || "").split("\n").slice(0, 6).join("\n")].join("\n");
  return `<div class="empty">${ic("alert")}<div><b>حدث خطأ غير متوقع في هذه الصفحة</b><br><span class="small muted">ملفاتك وبياناتك سليمة. جرّب إعادة المحاولة، وإن تكرر انسخ التفاصيل وأرسلها لمطوّر البرنامج.</span></div>
    <div class="row wrap" style="justify-content:center;margin-top:14px"><button class="btn" data-crash="retry">${ic("refresh")}إعادة المحاولة</button><button class="btn ghost" data-crash="copy">${ic("copy")}نسخ تفاصيل الخطأ</button><button class="btn ghost" data-go="home">الرئيسية</button></div></div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-crash]");
  if (!b) return;
  if (b.dataset.crash === "retry") { render(true); return; }
  try { await navigator.clipboard.writeText(window.__crash || ""); toast("تم نسخ تفاصيل الخطأ", "copy"); } catch (err) { toast("تعذّر النسخ", "alert"); }
});
// a bug that leaves a page stuck on «جارٍ التحميل…» turns into the same card
for (const ev of ["error", "unhandledrejection"]) window.addEventListener(ev, (e) => {
  const err = e.error || e.reason, v = document.getElementById("view");
  if (v && isCodeErr(err) && /جارٍ التحميل/.test(v.textContent || "")) v.innerHTML = errView(err);
});
const empty = (icon, text) => `<div class="empty">${ic(icon)}<div>${text}</div></div>`;
const head = (title, sub = "", actions = "", eyebrow = "") =>
  `<div class="page-head"><div>${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ""}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div><div class="row wrap">${actions}</div></div>`;
const cardHead = (icon, title, extra = "", tone = "") => `<div class="card-head"><h2><span class="chip-ic${tone ? " c-" + tone : ""}">${ic(icon)}</span>${title}</h2>${extra}</div>`;

/* ================= theme ================= */
const mq = matchMedia("(prefers-color-scheme: dark)");
function applyTheme(t, save) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem("uh-theme", t); } catch (e) {}
  $$("[data-theme-set]").forEach((b) => b.classList.toggle("on", b.dataset.themeSet === t));
  if (save) api("/api/settings", { theme: t }).catch(() => {});
  syncBars();
}
/* ---- colour themes and fonts ----
   Every theme is generated from a few numbers (hue and saturation of the background family and of
   the accent), giving a light and a dark version that follow the light/auto/dark switch. Themes
   marked "dark" are always dark. The CSS is cached in localStorage so the page opens in the right
   colours before the script runs (see the head script in index.html). */
const PALETTES = [
  { k: "", t: "ملوّن", d: "الافتراضي: أزرق مخضر مع ألوان تدل على المعنى", h: 214, s: 28, a: 192, as: 90 },
  { k: "royal", t: "الأزرق الملكي", h: 224, s: 40, a: 224, as: 76 },
  { k: "ocean", t: "المحيط", h: 205, s: 40, a: 205, as: 88 },
  { k: "emerald", t: "زمردي", h: 162, s: 30, a: 158, as: 84 },
  { k: "forest", t: "الغابة", h: 135, s: 22, a: 140, as: 58 },
  { k: "olive", t: "زيتوني", h: 75, s: 18, a: 80, as: 56 },
  { k: "sand", t: "رملي", h: 36, s: 26, a: 32, as: 80 },
  { k: "sunset", t: "الغروب", h: 16, s: 30, a: 16, as: 88 },
  { k: "crimson", t: "قرمزي", h: 355, s: 30, a: 352, as: 74 },
  { k: "rose", t: "وردي", h: 335, s: 30, a: 334, as: 76 },
  { k: "lavender", t: "لافندر", h: 252, s: 30, a: 256, as: 70 },
  { k: "violet", t: "بنفسجي", h: 266, s: 34, a: 268, as: 74 },
  { k: "slate", t: "رمادي هادئ", h: 215, s: 12, a: 215, as: 28 },
  { k: "mono", t: "أبيض وأسود", h: 0, s: 0, a: 0, as: 0 },
  { k: "midnight", t: "منتصف الليل", d: "داكن دائماً", h: 232, s: 40, a: 196, as: 80, dark: true },
  { k: "oled", t: "أسود كامل", d: "داكن دائماً، يوفّر بطارية الجوال", h: 0, s: 0, a: 192, as: 80, dark: true, black: true },
  { k: "dracula", t: "دراكولا", d: "داكن دائماً", h: 250, s: 22, a: 290, as: 80, dark: true },
];
const hsl = (h, s, l, a) => a == null ? `hsl(${h} ${s}% ${l}%)` : `hsl(${h} ${s}% ${l}% / ${a})`;
function paletteVars(p, dark) {
  const { h, s, a, as } = p, gray = s === 0 && as === 0;
  if (!dark) return {
    "--bg": hsl(h, s * 0.5, 96.5), "--surface": "#ffffff", "--surface-2": hsl(h, s * 0.4, 98.3),
    "--ink": hsl(h, Math.min(40, s * 0.9), 13), "--ink-2": hsl(h, s * 0.4, 30), "--muted": hsl(h, s * 0.22, 47),
    "--line": hsl(h, s * 0.4, 90), "--line-2": hsl(h, s * 0.4, 94.5),
    "--accent": gray ? hsl(0, 0, 20) : hsl(a, as, 38), "--accent-2": gray ? hsl(0, 0, 45) : hsl(a, as, 52),
    "--accent-soft": gray ? hsl(0, 0, 93) : hsl(a, as, 94), "--accent-ink": gray ? hsl(0, 0, 15) : hsl(a, as, 28),
    "--primary": gray ? hsl(0, 0, 15) : hsl(a, as, 38), "--primary-ink": "#ffffff", "--primary-hover": gray ? hsl(0, 0, 28) : hsl(a, as, 30),
    "--mark": gray ? hsl(50, 90, 80) : hsl(a, Math.max(as, 60), 84),
    "--side": "#ffffff", "--side-2": "#ffffff", "color-scheme": "light",
  };
  const bg = p.black ? "#000000" : hsl(h, s * 0.5, 7), sf = p.black ? hsl(h, 0, 7) : hsl(h, s * 0.42, 11);
  return {
    "--bg": bg, "--surface": sf, "--surface-2": p.black ? hsl(0, 0, 4.5) : hsl(h, s * 0.42, 9),
    "--ink": hsl(h, s * 0.3, 93), "--ink-2": hsl(h, s * 0.25, 80), "--muted": hsl(h, s * 0.2, 62),
    "--line": p.black ? hsl(0, 0, 16) : hsl(h, s * 0.4, 19), "--line-2": p.black ? hsl(0, 0, 11) : hsl(h, s * 0.4, 15),
    "--accent": gray ? hsl(0, 0, 80) : hsl(a, as, 62), "--accent-2": gray ? hsl(0, 0, 90) : hsl(a, as, 72),
    "--accent-soft": gray ? hsl(0, 0, 100, 0.1) : hsl(a, as, 62, 0.14), "--accent-ink": gray ? hsl(0, 0, 88) : hsl(a, as, 74),
    "--primary": gray ? hsl(0, 0, 92) : hsl(a, as, 44), "--primary-ink": gray ? hsl(h, s, 9) : "#ffffff", "--primary-hover": gray ? hsl(0, 0, 100) : hsl(a, as, 52),
    "--mark": gray ? hsl(50, 90, 60, 0.35) : hsl(a, as, 70, 0.35),
    "--side": p.black ? "#050505" : hsl(h, s * 0.6, 9), "--side-2": p.black ? "#000000" : hsl(h, s * 0.6, 9),
    "--shadow-sm": "none", "--shadow": "0 1px 0 rgba(255,255,255,.02) inset, 0 10px 30px -16px rgba(0,0,0,.6)", "color-scheme": "dark",
  };
}
const varsCSS = (o) => Object.entries(o).map(([k, v]) => `${k}:${v}`).join(";");
function paletteCSS(k) {
  const p = PALETTES.find((x) => x.k === k);
  if (!p || !k) return "";
  const sel = `:root:root[data-palette="${k}"]`, L = varsCSS(paletteVars(p, p.dark)), D = varsCSS(paletteVars(p, true));
  if (p.dark) return `${sel}{${D}}`;
  return `${sel}{${L}}${sel}[data-theme="dark"]{${D}}@media (prefers-color-scheme: dark){${sel}:not([data-theme="light"]){${D}}}`;
}
// fonts: the device's own fonts, plus Arabic web fonts (Google Fonts, downloaded once when chosen)
const FONTS = [
  { k: "", t: "Noto Kufi (الافتراضي)", f: `"Noto Kufi Arabic", "Segoe UI", Tahoma, sans-serif` },
  { k: "system", t: "خط النظام", f: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Noto Sans Arabic", Tahoma, sans-serif` },
  { k: "tahoma", t: "Tahoma", f: `Tahoma, "Segoe UI", sans-serif` },
  { k: "naskh", t: "نسخ تقليدي", f: `"Noto Naskh Arabic", "Traditional Arabic", "Simplified Arabic", "Times New Roman", serif` },
  { k: "cairo", t: "Cairo", g: "Cairo:wght@400;600;700" },
  { k: "tajawal", t: "Tajawal", g: "Tajawal:wght@400;500;700" },
  { k: "almarai", t: "Almarai", g: "Almarai:wght@400;700" },
  { k: "plex", t: "IBM Plex", g: "IBM+Plex+Sans+Arabic:wght@400;500;600;700", n: "IBM Plex Sans Arabic" },
  { k: "readex", t: "Readex Pro", g: "Readex+Pro:wght@400;600;700", n: "Readex Pro" },
  { k: "changa", t: "Changa", g: "Changa:wght@400;600;700" },
  { k: "messiri", t: "El Messiri", g: "El+Messiri:wght@400;600;700", n: "El Messiri" },
  { k: "rubik", t: "Rubik", g: "Rubik:wght@400;600;700" },
  { k: "amiri", t: "Amiri", g: "Amiri:wght@400;700" },
];
const fontFamily = (f) => f.f || `"${f.n || f.t}", "Segoe UI", Tahoma, sans-serif`;
const fontLink = (f, text) => `https://fonts.googleapis.com/css2?family=${f.g}&display=swap${text ? "&text=" + encodeURIComponent(text) : ""}`;
function loadFont(f, text) {
  if (!f?.g) return;
  const id = "gf-" + f.k + (text ? "-p" : "");
  if (document.getElementById(id)) return;
  const l = document.createElement("link");
  l.id = id; l.rel = "stylesheet"; l.href = fontLink(f, text);
  document.head.appendChild(l);
}
const LOOK_DEFAULT = { palette: "", font: "", scale: 100, lh: "" };
function lookPref() {
  try { return { ...LOOK_DEFAULT, ...JSON.parse(localStorage.getItem("uh-look") || "{}") }; } catch (e) { return { ...LOOK_DEFAULT }; }
}
// applyLook sets the colour theme, font, text size and line spacing; save=true also stores it in the settings
function applyLook(o, save) {
  const L = { ...lookPref(), ...o };
  const f = FONTS.find((x) => x.k === L.font) || FONTS[0];
  if (!PALETTES.some((p) => p.k === L.palette)) L.palette = "";
  L.scale = Math.min(140, Math.max(80, +L.scale || 100));
  let css = paletteCSS(L.palette);
  if (f.k) css += `:root body,:root button,:root input,:root select,:root textarea{font-family:${fontFamily(f)}}`;
  css += `:root{--uz:${L.scale / 100};--lh:${L.lh === "relaxed" ? 1.9 : L.lh === "compact" ? 1.5 : 1.65}}`;
  if (L.palette) H.dataset.palette = L.palette; else delete H.dataset.palette;
  let el = document.getElementById("look-css");
  if (!el) { el = document.createElement("style"); el.id = "look-css"; document.head.appendChild(el); }
  el.textContent = css;
  loadFont(f);
  try {
    localStorage.setItem("uh-look", JSON.stringify(L));
    localStorage.setItem("uh-look-css", css);
    localStorage.setItem("uh-look-font", f.g ? fontLink(f) : "");
  } catch (e) {}
  if (save) api("/api/settings", { palette: L.palette, font: L.font, fontScale: L.scale, lineHeight: L.lh }).catch(() => {});
  syncBars();
  return L;
}
const rgbHex = (c) => { const m = String(c).match(/\d+(\.\d+)?/g); return m && m.length >= 3 ? "#" + m.slice(0, 3).map((x) => Math.round(+x).toString(16).padStart(2, "0")).join("") : ""; };
// inside the Android app: colour the phone's status and navigation bars like the page
function syncBars() {
  if (!window.UniHubApp?.setBars) return;
  requestAnimationFrame(() => {
    const cs = getComputedStyle(document.documentElement);
    const dark = cs.colorScheme.trim() === "dark";
    try { window.UniHubApp.setBars(rgbHex(getComputedStyle(document.body).backgroundColor) || (dark ? "#0a0d19" : "#f5f3ee"), dark); } catch (e) {}
  });
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-theme-set]"); if (b) applyTheme(b.dataset.themeSet, true); });
mq.addEventListener?.("change", syncBars);

/* ================= state ================= */
let S = null;
let current = "home";
let params = {};
let bootId = null;
let offline = false;
let themeSynced = false;

async function refresh() {
  try {
    S = await api("/api/state");
  } catch (e) {
    offline = true;
    $("#sync-line").textContent = "البرنامج متوقف أو يُعاد تشغيله…";
    $("#sync-dot").className = "dot off";
    waitForServer();
    return;
  }
  if (bootId && S.bootId !== bootId) { location.reload(); return; }
  bootId = S.bootId;
  offline = false;
  if (!themeSynced) { themeSynced = true; applyTheme(S.theme || "auto", false); }
  document.documentElement.classList.toggle("on-app", S.platform === "android");

  $("#who").textContent = S.linked ? (S.fullName || S.siteName || "UniHub") : "غير مربوط بالمودل";
  $("#ver").textContent = "الإصدار " + S.version;
  const pending = (S.assignments || []).filter((a) => a.status !== "submitted" && a.due > S.now).length;
  setBadge("#badge-assign", pending);
  setBadge("#tb-assign", pending);
  setBadge("#badge-notif", S.newNotif);
  setBadge("#badge-vid", S.videos === "manual" ? S.videosWaiting || 0 : 0);
  updateQuickbar();
  setBadge("#badge-fb", S.fbUnread);
  setBadge("#tb-more", S.fbUnread);
  const sy = S.sync;
  const dot = $("#sync-dot");
  if (sy.running) {
    dot.className = "dot busy";
    $("#sync-line").textContent = (sy.phase || "مزامنة") + (sy.total ? ` (${sy.done}/${sy.total})` : "");
  } else {
    dot.className = "dot" + (!S.linked ? " off" : S.lastError ? " err" : "");
    $("#sync-line").textContent = S.linked ? "آخر مزامنة " + ago(S.lastSync) : "غير مربوط";
  }
  const ix = S.index;
  $("#index-line").textContent = ix.running ? `فهرسة ${ix.done} من ${ix.total}` : `${ix.text.toLocaleString("en")} ملف جاهز للبحث`;
  $("#btn-sync").disabled = sy.running || !S.linked;
  $("#btn-sync").classList.toggle("spinning", sy.running);
  if (current === "search") listChanged();
  renderNavLinks();
  renderBanners();
  if (S.update.justUpdated && !$("#modal").dataset.shown) showWhatsNew();
  if (!S.linked && !["settings", "setup", "search", "import", "feedback", "links", "images"].includes(current)) go("setup");
  else if (["home", "assignments", "notifications", "courses"].includes(current) && !document.activeElement?.closest("#view")) render();
}

async function waitForServer() {
  if (waitForServer.busy) return;
  waitForServer.busy = true;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const r = await fetch("/api/ping");
      if (r.ok) { location.reload(); return; }
    } catch (e) {}
  }
}

function setBadge(sel, n) {
  const b = $(sel);
  b.textContent = n;
  b.classList.toggle("hide", !n);
}

function go(view, p = {}, fromHash = false) {
  current = view;
  params = p;
  if (!fromHash) {
    const h = "#" + view + (p.id ? "/" + p.id : "");
    if (location.hash !== h) history.pushState(null, "", h);
  }
  $$("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.view === view || (view === "course" && a.dataset.view === "courses")));
  if (typeof markTabs === "function") { markTabs(); closeSide(); }
  const v = $("#view");
  v.onclick = null;
  v.style.animation = "none";
  void v.offsetWidth;
  v.style.animation = "";
  render(true);
  window.scrollTo({ top: 0 });
  if (view === "notifications" && S?.newNotif) api("/api/notifications/seen", {}).then(refresh);
}

$$("#nav a").forEach((a) => a.addEventListener("click", () => go(a.dataset.view)));
$("#btn-sync").addEventListener("click", async () => {
  await api("/api/sync", {});
  toast("بدأت المزامنة مع المودل", "refresh");
  setTimeout(refresh, 600);
});

const views = {};
let lastHTML = "";
// is a finger or mouse button down? live pages wait before redrawing so a click is never lost
const PTR = { down: false, at: 0 };
document.addEventListener("pointerdown", () => { PTR.down = true; PTR.at = Date.now(); }, true);
for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => { PTR.down = false; PTR.at = Date.now(); }, true);
function render(fresh) {
  if (!S) return;
  if (!fresh && (PTR.down || Date.now() - PTR.at < 700)) return;
  const v = $("#view");
  const fn = views[current] || views.home;
  if (fresh || !["search", "import", "settings", "setup", "course", "feedback", "links", "images", "videos", "calendar", "status"].includes(current)) {
    let html;
    try { html = fn(v, fresh); } catch (e) { v.innerHTML = errView(e); lastHTML = ""; return; }
    // the 5-second refresh rebuilds the page only when something changed (smoother on weak devices)
    if (typeof html === "string" && (fresh || html !== lastHTML)) v.innerHTML = html;
    lastHTML = typeof html === "string" ? html : "";
  }
}

/* ================= performance ================= */
// "auto" watches the first seconds: if the device can't keep a smooth frame rate,
// it switches to the light mode (fewer effects, shorter animations) and remembers it.
function perfPref() { try { return localStorage.getItem("uh-perf") || "auto"; } catch (e) { return "auto"; } }
function applyPerf(p) {
  try { localStorage.setItem("uh-perf", p); } catch (e) {}
  let detected = "";
  try { detected = localStorage.getItem("uh-perf-detected") || ""; } catch (e) {}
  const n = navigator, mem = n.deviceMemory || 8, cores = n.hardwareConcurrency || 8;
  const weak = mem <= 2 || cores <= 2 || n.connection?.saveData || (/Android/.test(n.userAgent) && (mem <= 4 || cores <= 4)) || detected === "lite";
  H.classList.toggle("perf-lite", p === "lite" || (p === "auto" && weak));
}
function measurePerf() {
  if (perfPref() !== "auto" || H.classList.contains("perf-lite") || document.hidden) return;
  let frames = 0, slow = 0, last = performance.now();
  const start = last;
  const step = (t) => {
    frames++;
    if (t - last > 34) slow++; // a frame that took longer than ~30 fps
    last = t;
    if (t - start < 2500) return requestAnimationFrame(step);
    if (frames > 20 && slow / frames > 0.3) {
      try { localStorage.setItem("uh-perf-detected", "lite"); } catch (e) {}
      H.classList.add("perf-lite");
    }
  };
  requestAnimationFrame(step);
}

/* ================= banners & modal ================= */
function renderBanners() {
  const b = [];
  const u = S.update;
  if (u.installing) {
    b.push(`<div class="banner"><div class="b-ic">${ic("download")}</div><div class="b-txt"><b>جارٍ تثبيت التحديث ${esc(u.available?.version || "")}</b>
      <span>${u.progress < 100 ? "تنزيل الملف…" : S.platform === "android" ? "التحقق من الملف…" : "التحقق والتثبيت… سيُعاد تشغيل البرنامج تلقائياً"}</span>
      <div class="progress"><i style="width:${u.progress || 2}%"></i></div></div></div>`);
  } else if (u.available && u.ready === u.available.version) {
    b.push(`<div class="banner"><div class="b-ic">${ic("sparkles")}</div><div class="b-txt"><b>التحديث ${esc(u.ready)} جاهز للتثبيت</b>
      <span>تم تنزيله والتحقق منه. اضغط «تثبيت» ثم أكّد في نافذة أندرويد.</span></div>
      <button class="btn sm ghost" id="bn-notes">ما الجديد؟</button><button class="btn sm gold" id="bn-upd">${ic("download")}تثبيت</button></div>`);
  } else if (u.available && u.error) {
    b.push(`<div class="banner warn"><div class="b-ic">${ic("alert")}</div><div class="b-txt"><b>لم يكتمل التحديث إلى ${esc(u.available.version)}</b>
      <span>${esc(u.error)}</span></div><button class="btn sm gold" id="bn-upd">${ic("refresh")}إعادة المحاولة</button></div>`);
  } else if (u.available) {
    b.push(`<div class="banner"><div class="b-ic">${ic("sparkles")}</div><div class="b-txt"><b>إصدار جديد ${esc(u.available.version)} متاح</b>
      <span>بياناتك وملفاتك محفوظة بالكامل أثناء التحديث.</span></div>
      <button class="btn sm ghost" id="bn-notes">ما الجديد؟</button><button class="btn sm gold" id="bn-upd">${ic("download")}تحديث الآن</button></div>`);
  }
  if (S.lastError && S.linked && !S.sync.running) {
    const net = S.offlineErr;
    b.push(`<div class="banner ${net ? "net" : "warn"}"><div class="b-ic">${ic(net ? "wifi-off" : "alert")}</div><div class="b-txt"><b>${net ? "لا يوجد اتصال بالإنترنت" : "تعذّرت المزامنة"}</b>
      <span>${esc(S.lastError)}</span>${S.authErr ? `<span class="b-sub">${S.tokenLogin ? "دخولك بمفتاح (Microsoft/Google) ولا يمكن تجديده تلقائياً: انسخ مفتاحاً جديداً من المودل ← الملف الشخصي ← مفاتيح الأمان." : S.savedPass ? "سجّل الدخول مرة أخرى وسيستمر تجديد الدخول تلقائياً." : "فعّل «تذكّرني» عند تسجيل الدخول ليجدّد البرنامج الدخول بنفسه مستقبلاً."}</span>` : ""}${net ? `<span class="b-sub">ملفاتك وبحثك وواجباتك المحفوظة تعمل كالمعتاد${S.lastSync ? "، وآخر مزامنة ناجحة " + esc(ago(S.lastSync)) : ""}. ستتم المزامنة تلقائياً عند عودة الاتصال.</span>` : ""}</div>
      ${S.authErr ? `<button class="btn sm gold" id="bn-relogin">${ic("link")}تسجيل الدخول من جديد</button>` : `<button class="btn sm ghost" id="bn-sync">${ic("refresh")}إعادة المحاولة</button>`}</div>`);
  }
  if (S.canInstall && !S.installed && !S.hideInstall) {
    b.push(`<div class="banner"><div class="b-ic">${ic("install")}</div><div class="b-txt"><b>ثبّت البرنامج على جهازك</b>
      <span>يضيف اختصاراً في قائمة ابدأ وسطح المكتب، ويجعل التحديثات التلقائية أسهل.</span></div>
      <button class="btn sm ghost" id="bn-later">لاحقاً</button><button class="btn sm primary" id="bn-install">تثبيت</button></div>`);
  }
  const html = b.join("");
  const box = $("#banners");
  if (box.dataset.html !== html) {
    box.dataset.html = html;
    box.innerHTML = html;
    $("#bn-upd")?.addEventListener("click", startUpdate);
    $("#bn-relogin")?.addEventListener("click", () => go("setup"));
    $("#bn-sync")?.addEventListener("click", async () => { await api("/api/sync", {}); toast("بدأت المزامنة مع المودل", "refresh"); setTimeout(refresh, 800); });
    $("#bn-notes")?.addEventListener("click", () => showNotes(S.update.available));
    $("#bn-later")?.addEventListener("click", () => {
      S.hideInstall = true; renderBanners();
      api("/api/settings", { hideInstall: true }).catch(() => {});
      toast("لن تظهر هذه الرسالة مرة أخرى. يمكنك التثبيت لاحقاً من الإعدادات", "install", 5000);
    });
    $("#bn-install")?.addEventListener("click", async () => {
      try { await api("/api/install", {}); toast("تم التثبيت. يُعاد تشغيل البرنامج من مكانه الجديد…", "install", 6000); waitForServer(); }
      catch (e) { toast(e.message, "alert"); }
    });
  }
}

async function startUpdate() {
  await api("/api/update/apply", {});
  toast(S.update.ready ? "افتح نافذة التثبيت وأكّد" : "بدأ تنزيل التحديث", "download");
  setTimeout(refresh, 500);
}

function modal(html) {
  const m = $("#modal");
  m.innerHTML = `<div class="sheet">${html}</div>`;
  m.classList.remove("hide");
  m.onclick = (e) => { if (e.target === m || e.target.closest("[data-close]")) closeModal(); };
}
function closeModal() { $("#modal").classList.add("hide"); }

function showNotes(rel) {
  modal(`<div class="row"><span class="chip-ic" style="width:42px;height:42px;border-radius:13px;display:flex;align-items:center;justify-content:center;background:var(--gold-soft);color:var(--accent-ink)">${ic("sparkles", "lg")}</span>
    <div><div class="eyebrow">الإصدار ${esc(rel.version)}</div><h2 style="font-size:19px">ما الجديد</h2></div></div>
    <div style="margin:16px 0">${rel.notes ? md(rel.notes) : '<p class="muted">لا توجد ملاحظات لهذا الإصدار.</p>'}</div>
    <div class="row"><span class="spacer"></span><button class="btn ghost" data-close>إغلاق</button><button class="btn gold" id="m-upd">${ic("download")}تحديث الآن</button></div>`);
  $("#m-upd").addEventListener("click", () => { closeModal(); startUpdate(); });
}

function showWhatsNew() {
  $("#modal").dataset.shown = "1";
  modal(`<div style="text-align:center;margin-bottom:10px"><img src="icon.svg" style="width:64px;height:64px"></div>
    <div style="text-align:center"><div class="eyebrow">تم التحديث بنجاح</div><h2 style="justify-content:center;font-size:20px">أنت الآن على الإصدار ${esc(S.version)}</h2>
    <p class="muted small">من الإصدار ${esc(S.update.justUpdated)} · كل بياناتك وإعداداتك كما هي</p></div>
    <div style="margin:14px 0">${S.update.notes ? md(S.update.notes) : ""}</div>
    <div class="row"><span class="spacer"></span><button class="btn primary" data-close>رائع</button></div>`);
  api("/api/update/dismiss-notes", {});
}

/* ================= home ================= */
function upcoming() {
  const now = S.now, items = [];
  for (const a of S.assignments || []) {
    if (a.due && a.due > now - 3600 && a.status !== "submitted")
      items.push({ name: a.name, course: a.course, time: a.due, kind: "واجب", url: a.url, folder: a.folder });
  }
  for (const e of S.events || []) {
    if (e.time > now - 3600 && !(e.kind === "assign" && items.some((i) => i.time === e.time)))
      items.push({ name: e.name, course: e.course, time: e.time, kind: e.kind === "quiz" ? "اختبار" : "موعد", url: e.url });
  }
  return items.sort((x, y) => x.time - y.time);
}

function deadlineRow(i) {
  const u = until(i.time);
  const d = new Date(i.time * 1000);
  return `<div class="item">
    <div class="when ${u.cls}"><b>${fmtDay.format(d)}</b><span>${fmtMon.format(d)}</span></div>
    <div class="body"><div class="title">${esc(i.name)}</div>
      <div class="meta"><span class="pill ${u.cls}">${ic("clock")}${u.text}</span>${esc(i.kind)}${SEP}${esc(i.course)}</div></div>
    <div class="actions">
      ${i.folder ? `<button class="btn sm ghost" title="مجلد الواجب" data-reveal="${esc(i.folder + sep() + "تفاصيل الواجب.html")}">${ic("folder")}</button>` : ""}
      ${i.url ? `<button class="btn sm" data-url="${esc(i.url)}">${ic("external")}المودل</button>` : ""}
    </div></div>`;
}

function notifRow(n) {
  return `<div class="item">
    <div class="kind-ic" style="background:var(--blue-soft);color:var(--blue)">${ic("bell")}</div>
    <div class="body"><div class="title">${n.isNew ? '<span class="newdot"></span>' : ""}${esc(n.subject)}</div>
      ${n.text && n.text !== n.subject ? `<div class="snip">${esc(n.text.slice(0, 240))}</div>` : ""}
      <div class="meta">${esc(ago(n.time))}</div></div>
    ${n.url ? `<div class="actions"><button class="btn sm ghost" data-url="${esc(n.url)}">${ic("external")}</button></div>` : ""}
  </div>`;
}

// home summary cards: each one opens its own section
const statLink = (view, icon, tone, n, label) =>
  `<a class="stat link solid tone-${tone}${tone === "pink" && !n ? " quiet" : ""}" data-go="${view}" role="button" tabindex="0" aria-label="${esc(label)}: ${esc(String(n))}"><div class="ic">${ic(icon, "lg")}</div><div><b>${n}</b><span>${label}</span></div><span class="go">${ic("chevron")}</span></a>`;

document.addEventListener("keydown", (e) => {
  const el = e.target.closest?.(".stat.link");
  if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); go(el.dataset.go); }
});

const gpaCards = () => {
  if (!S.linked) return "";
  const g = S.gpa, a = S.gradeAvg;
  const gv = g ? `${g.value.toLocaleString("en", { maximumFractionDigits: 2 })}${g.scale ? `<small> / ${g.scale}</small>` : ""}` : "—";
  const gsub = g ? (g.source === "manual" ? "المعدل التراكمي (أدخلتَه أنت)" : "المعدل التراكمي (من ملفك في المودل)") : "المعدل التراكمي";
  return `<div class="stats gpa-stats">
    <div class="stat soft gpa-card"><div class="ic green">${ic("cap", "lg")}</div><div><b dir="ltr" class="gpa-v">${gv}</b><span>${gsub}</span>
      ${g ? "" : `<span class="gpa-hint">لا يخزّنه المودل غالباً؛ أدخله من كشف درجاتك</span>`}</div>
      <button class="btn sm ghost gpa-edit" data-gpa-edit>${ic("pencil")}${g?.source === "manual" ? "تعديل" : g ? "تصحيح" : "إدخاله"}</button></div>
    ${a ? `<div class="stat soft gpa-card"><div class="ic violet">${ic("gauge", "lg")}</div><div><b dir="ltr" class="gpa-v">${a.percent.toLocaleString("en", { maximumFractionDigits: 1 })}%</b><span>متوسط درجات موادك الحالية (${a.courses} ${a.courses > 10 ? "مادة" : "مواد"} في المودل)</span></div></div>` : ""}
  </div>`;
};

document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-gpa-edit]")) return;
  const g = S.gpa;
  modal(`<h2>${ic("cap")}المعدل التراكمي</h2>
    <p class="muted" style="margin:10px 0 14px">يقرؤه البرنامج من ملفك في المودل إن وُجد فيه، وإلا فأدخله من كشف درجاتك الرسمي في صفحة الطالب. يُحفظ على هذا الجهاز فقط.</p>
    <div class="row wrap"><input class="in" id="gpa-v" inputmode="decimal" dir="ltr" placeholder="مثال: 3.45" value="${g ? g.value : ""}" style="flex:1;min-width:120px">
      <div class="seg" id="gpa-s">${[4, 5, 100].map((s) => `<button data-s="${s}" class="${(g?.scale || 4) === s ? "on" : ""}">من ${s}</button>`).join("")}</div></div>
    <div class="row" style="margin-top:16px"><button class="btn ghost danger" id="gpa-rm" ${S.gpa?.source === "manual" ? "" : "hidden"}>حذف ما أدخلته</button><span class="spacer"></span><button class="btn ghost" data-close>رجوع</button><button class="btn gold" id="gpa-ok">حفظ</button></div>`);
  let scale = g?.scale || 4;
  $$("#gpa-s button").forEach((b) => b.addEventListener("click", () => { scale = +b.dataset.s; $$("#gpa-s button").forEach((x) => x.classList.toggle("on", x === b)); }));
  const send = async (value) => { try { await api("/api/gpa", { value, scale }); closeModal(); await refresh(); render(true); } catch (er) { toast(er.message, "alert"); } };
  $("#gpa-ok").addEventListener("click", () => { const v = parseFloat(($("#gpa-v").value || "").replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace("٫", ".").replace(",", ".")); if (!(v > 0 && v <= scale)) { toast(`اكتب رقماً بين 0 و ${scale}`, "alert"); return; } send(v); });
  $("#gpa-rm").addEventListener("click", () => send(0));
});

// every course keeps its own colour everywhere (picked from its id), so it is recognisable at a glance
const TONES = ["blue", "violet", "teal", "green", "amber", "pink", "red"];
const courseToneByName = (n) => courseTone((S.courses || []).find((c) => c.name === n) || { name: n });
const courseTone = (c) => TONES[Math.abs(+c.id || [...String(c.name || "")].reduce((a, ch) => a + ch.charCodeAt(0), 0)) % TONES.length];

// «اليوم»: the one thing to know right now (nearest deadline) plus a few quick counters
function todayStrip(up, pending) {
  const next = up[0], u = next ? until(next.time) : null;
  const dayAgo = S.now - 86400, fresh = (S.recent || []).filter((f) => f.downloaded > dayAgo).length;
  const main = next
    ? `<div class="today-eyebrow">${ic("clock")}أقرب موعد</div><div class="today-title" dir="auto">${esc(next.name)}</div>
       <div class="meta"><span class="pill ${u.cls}">${ic("clock")}${u.text}</span>${esc(next.kind)}${SEP}${esc(next.course)}</div>`
    : `<div class="today-eyebrow">${ic("check-circle")}أقرب موعد</div><div class="today-title">لا توجد مواعيد قريبة، استمتع بوقتك</div>`;
  const act = next && (next.url || next.folder)
    ? `<div class="today-act">${next.folder ? `<button class="btn sm ghost" title="مجلد الواجب" data-reveal="${esc(next.folder + sep() + "تفاصيل الواجب.html")}">${ic("folder")}</button>` : ""}${next.url ? `<button class="btn sm" data-url="${esc(next.url)}">${ic("external")}المودل</button>` : ""}</div>` : "";
  const chip = (view, n, label, cls = "") => `<a class="chip ${cls}" data-go="${view}" role="button" tabindex="0"><b>${n}</b><span>${label}</span></a>`;
  return `<div class="card today ${next ? u.cls : ""}"><div class="today-main">${main}</div>${act}
    <div class="today-chips">${chip("assignments", pending, "واجب معلّق", pending ? "warn" : "")}${chip("courses", fresh, "ملف جديد اليوم")}${S.newNotif ? chip("notifications", S.newNotif, "إشعار جديد", "hot") : ""}</div></div>`;
}

views.home = () => {
  const up = upcoming();
  const pending = (S.assignments || []).filter((a) => a.status !== "submitted" && a.due > S.now).length;
  const hour = new Date().getHours();
  const greet = hour < 12 ? "صباح الخير" : hour < 18 ? "مساء الخير" : "مساء النور";
  const first = (S.fullName || "").split(" ")[0];
  return head(`${greet}${first ? "، " + esc(first) : ""}`, "هذه نظرة سريعة على دراستك اليوم", "", dateOnly(S.now)) + `
  ${todayStrip(up, pending)}
  <div class="stats">
    ${statLink("assignments", "tasks", "amber", pending, "واجب بانتظار التسليم")}
    ${statLink("courses", "book", "blue", (S.courses || []).length, "مادة دراسية")}
    ${statLink("search", "search", "teal", S.index.text.toLocaleString("en"), "ملف قابل للبحث")}
    ${statLink("notifications", "bell", "pink", S.newNotif || 0, "إشعار جديد")}
  </div>
  ${gpaCards()}
  <div class="grid g2">
    <div class="card">${cardHead("calendar", "المواعيد القادمة", up.length > 6 ? `<a data-go="assignments" class="small">عرض الكل</a>` : "", "amber")}
      <div class="list">${up.slice(0, 6).map(deadlineRow).join("") || empty("check-circle", "لا توجد مواعيد قادمة. استمتع بوقتك")}</div></div>
    <div class="card">${cardHead("bell", "آخر الإشعارات", (S.notifications || []).length > 5 ? `<a data-go="notifications" class="small">عرض الكل</a>` : "", "pink")}
      <div class="list">${(S.notifications || []).slice(0, 5).map(notifRow).join("") || empty("bell", "لا توجد إشعارات")}</div></div>
    <div class="card span-all">${cardHead("inbox", "وصل حديثاً من المودل", "", "teal")}
      <div class="list">${(S.recent || []).slice(0, 8).map((f) => fileRow({ path: f.localPath, name: f.name, ext: "." + f.name.split(".").pop(), course: f.course, category: f.category, mtime: f.downloaded, size: f.size }, { showCourse: true })).join("") || empty("inbox", "لم يتم تنزيل ملفات بعد")}</div></div>
  </div>
  ${(S.links || []).length ? `<div class="links-row"><span class="lr-t">${ic("link")}روابطي</span>${S.links.map((l) => `<a class="lr-pill" data-url="${esc(l.url)}" title="${esc(l.url)}"><b dir="auto">${esc(l.title)}</b></a>`).join("")}<a data-go="links" class="small">تعديل</a></div>` : ""}
  ${pinnedCard()}`;
};

/* ================= courses ================= */
views.courses = () => {
  const hidden = new Set(S.hidden || []);
  const list = (S.courses || []).filter((c) => !hidden.has(c.id));
  const pend = {};
  for (const a of S.assignments || []) if (a.status !== "submitted" && a.due > S.now) pend[a.courseId] = (pend[a.courseId] || 0) + 1;
  return head("المواد", `${list.length} مادة في هذا الفصل`) + `
  <div class="grid g3">${list.map((c) => `
    <div class="card course-card" data-course="${c.id}">
      <div class="cic tone-${courseTone(c)}">${ic("book")}</div>
      <div class="cname">${esc(c.name)}</div>
      <div class="muted small" dir="ltr" style="text-align:right">${esc(c.shortName)}</div>
      <div style="margin-top:14px">${pend[c.id] ? `<span class="pill red">${ic("clock")}${pend[c.id]} واجب مطلوب</span>` : `<span class="pill green">${ic("check")}لا واجبات معلّقة</span>`}</div>
    </div>`).join("") || `<div class="card span-all">${empty("book", "لا توجد مواد بعد. اضغط زر المزامنة")}</div>`}</div>`;
};

views.course = (v) => {
  v.innerHTML = empty("refresh", "جارٍ التحميل…");
  api("/api/course?id=" + params.id).then((d) => {
    const c = d.course;
    d.files = d.files || [];
    const cats = ["الكل", "محاضرات", "فيديوهات المحاضرات", "واجبات", "امتحانات", "ملفات أخرى"].filter((t, i) => i !== 2 || d.files.some((f) => f.category === t));
    const tab = params.tab || "الكل";
    const catOf = (f) => f.category || "ملفات أخرى";
    const count = (t) => (t === "الكل" ? d.files.length : d.files.filter((f) => catOf(f) === t).length);
    const files = tab === "الكل" ? d.files : d.files.filter((f) => catOf(f) === tab);
    v.innerHTML = head(esc(c.name), esc(c.shortName),
      `<button class="btn" data-reveal="${esc(c.folder)}">${ic("folder")}مجلد المادة</button><button class="btn" data-url="${esc(c.url)}">${ic("external")}فتح في المودل</button>`,
      `<a data-go="courses">المواد</a>`) + `
      ${d.assignments?.length ? `<div class="card" style="margin-bottom:20px">${cardHead("tasks", "واجبات المادة")}<div class="list">
        ${d.assignments.map((a) => `<div class="item"><div class="body"><div class="title">${esc(a.name)}</div>
          <div class="meta">${ic("calendar")}${esc(dateTime(a.due))}</div></div>${statusPill(a)}
          <div class="actions"><button class="btn sm ghost" title="مجلد الحل" data-reveal="${esc(a.folder + sep() + "حلّي")}">${ic("folder")}</button>
          <button class="btn sm" data-url="${esc(a.url)}">${ic("external")}تسليم</button></div></div>`).join("")}</div></div>` : ""}
      <div class="row wrap" style="margin-bottom:14px"><div class="seg">${cats.map((t) => `<button class="${t === tab ? "on" : ""}" data-tab="${t}">${t} <span class="muted">${count(t)}</span></button>`).join("")}</div></div>
      <div class="card"><div class="list">${files.map((f) => fileRow(f)).join("") || empty("folder", "لا توجد ملفات هنا")}</div></div>`;
    $$("[data-tab]", v).forEach((b) => b.addEventListener("click", () => { params.tab = b.dataset.tab; views.course(v); }));
  }).catch((e) => (v.innerHTML = errView(e, "course")));
};

/* ================= status ================= */
views.status = (v) => {
  v.innerHTML = head("حالة البرنامج", "", "", `<a data-go="settings">الإعدادات</a>`) + empty("refresh", "جارٍ التحميل…");
  api("/api/status").then((d) => {
    v.innerHTML = head("حالة البرنامج", "تفاصيل تساعدك على معرفة سبب أي مشكلة، ويمكنك إرسالها لمطوّر البرنامج", `<button class="btn" id="st-copy">${ic("copy")}نسخ التقرير</button>`, `<a data-go="settings">الإعدادات</a>`) +
      `<div class="card"><div class="list">${(d.items || []).map((i) => `<div class="item"><div class="body"><div class="title">${esc(i.k)}</div><div class="meta">${esc(i.v)}</div></div></div>`).join("")}</div></div>`;
    $("#st-copy").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(d.text || ""); toast("تم نسخ التقرير، الصقه في الرسالة", "copy"); } catch (e) { toast("تعذّر النسخ", "alert"); }
    });
  }).catch((e) => (v.innerHTML = errView(e, "status")));
};

/* ================= lecture videos ================= */
let VID = null, vidTimer = null, vidFilter = "all", vidQuery = "";
// courses whose video section the user folded (remembered on this device)
const vidFold = new Set((() => { try { return JSON.parse(localStorage.getItem("vidFold") || "[]"); } catch { return []; } })());
const saveFold = () => { try { localStorage.setItem("vidFold", JSON.stringify([...vidFold])); } catch {} };
// Arabic-friendly matching for the videos search: no diacritics, one form of alef/yaa/taa marbuta
const normAr = (t) => String(t || "").toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي");
const vidModes = { auto: "تلقائي", manual: "يدوي", off: "إيقاف" };
const vidStatus = {
  new: ["gray", "download", "لم يُنزّل"], queued: ["blue", "clock", "في الانتظار"], downloading: ["gold", "download", "جارٍ التنزيل"],
  done: ["green", "check", "على جهازك"], paused: ["amber", "pause", "متوقف مؤقتاً"], error: ["red", "alert", "تعذّر"], hidden: ["gray", "eye-off", "متجاهل"], missing: ["amber", "alert", "نُقل أو حُذف"],
};
function speedTxt(b) { return b > 0 ? size(b) + "/ث" : ""; }
function etaTxt(p) {
  if (!(p.speed > 0) || !(p.total > p.done)) return "";
  const s = Math.round((p.total - p.done) / p.speed);
  return s < 60 ? "أقل من دقيقة" : s < 3600 ? `${Math.ceil(s / 60)} دقيقة متبقية` : `${(s / 3600).toFixed(1)} ساعة متبقية`;
}
async function loadVideos() { VID = await api("/api/videos"); return VID; }
const srcName = { gdrive: "Google Drive", youtube: "يوتيوب", vimeo: "Vimeo", zoom: "تسجيل Zoom", stream: "Microsoft Stream", web: "رابط مباشر" };
const srcIc = (s) => (s === "gdrive" ? "folder" : s === "zoom" || s === "stream" ? "video" : "play");

function addVideoLink() {
  const courses = S.courses || [];
  modal(`<h2>${ic("link")}إضافة رابط فيديو أو مجلد</h2>
    <p class="muted small" style="margin-top:6px">الصق رابط فيديو يوتيوب، أو ملف أو مجلد Google Drive، أو Vimeo أو Zoom أو Microsoft Stream، أو رابطاً مباشراً لملف فيديو. مجلدات Drive العامة يقرأها البرنامج وينزّل ما فيها، ويعيد فحصها مع كل مزامنة.</p>
    <label class="f" for="l-url">الرابط</label>
    <input class="in" id="l-url" dir="ltr" placeholder="https://drive.google.com/drive/folders/…" autocomplete="off" spellcheck="false">
    <label class="f" for="l-course">المادة</label>
    <select class="in" id="l-course">${courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}<option value="0">بدون مادة (روابط عامة)</option></select>
    <label class="f" for="l-title">العنوان <span class="muted small">(اختياري)</span></label>
    <input class="in" id="l-title" dir="auto" maxlength="200" placeholder="مثال: تسجيلات محاضرات الفصل">
    <div class="row" style="margin-top:16px"><span class="spacer"></span><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="l-save">${ic("plus")}إضافة</button></div>`);
  setTimeout(() => $("#l-url")?.focus(), 50);
  $("#l-url").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#l-save").click(); });
  $("#l-save").addEventListener("click", async () => {
    const url = $("#l-url").value.trim();
    if (!/^https?:\/\//i.test(url)) return toast("الصق رابطاً يبدأ بـ https://", "alert");
    try {
      const r = await api("/api/videos/addlink", { url, courseId: +$("#l-course").value, title: $("#l-title").value });
      closeModal();
      toast(r.dup ? "هذا الرابط مضاف من قبل" : r.folder ? "أُضيف المجلد، جارٍ قراءة ملفاته…" : "أُضيف الرابط", r.dup ? "info" : "check", 4500);
      if (current === "videos") { vidFilter = "all"; render(true); } else go("videos");
    } catch (e) { toast(e.message, "alert", 7000); }
  });
}

views.videos = (v) => {
  clearInterval(vidTimer);
  if (!VID) v.innerHTML = empty("refresh", "جارٍ التحميل…");
  const draw = () => {
    const items = VID.items || [], p = VID.progress || {}, folders = VID.folders || [];
    const visible = items.filter((i) => i.status !== "hidden");
    const waiting = items.filter((i) => i.status === "new" || i.status === "error").length;
    const done = items.filter((i) => i.status === "done");
    // watched online: links, plus YouTube/Vimeo/Zoom videos not downloaded (the computer can download them too)
    const online = (i) => i.status === "link" || (["youtube", "vimeo", "zoom"].includes(i.source) && !["done", "hidden"].includes(i.status));
    const links = visible.filter(online);
    const total = done.reduce((s, i) => s + (i.size || 0), 0);
    // typing in the search box redraws the page: keep the cursor where it was
    const ae = document.activeElement, keepFocus = ae?.id === "v-search" ? [ae.selectionStart, ae.selectionEnd] : null;
    const words = normAr(vidQuery).split(/\s+/).filter(Boolean);
    const hit = (i) => !words.length || ((h) => words.every((w) => h.includes(w)))(normAr([i.name, i.course, i.section, i.folder, srcName[i.source] || ""].join(" ")));
    const hiddenList = items.filter((i) => i.status === "hidden");
    const shown = items.filter(hit).filter((i) => vidFilter === "all" ? i.status !== "hidden" : vidFilter === "todo" ? !["done", "hidden", "link"].includes(i.status)
      : vidFilter === "done" ? i.status === "done" : vidFilter === "links" ? online(i) : i.status === "hidden");
    const groups = {};
    for (const it of shown) (groups[it.course] = groups[it.course] || []).push(it);
    if (vidFilter === "all" && !words.length) for (const f of folders) groups[f.course] = groups[f.course] || [];
    const row = (it) => {
      const p = VID.progress || {}; // read fresh: the active row is redrawn every second
      const [cls, icn, txt] = it.status === "link" ? ["violet", srcIc(it.source), srcName[it.source] || "رابط"] : vidStatus[it.status] || vidStatus.new;
      const live = p.running && p.key === it.key;
      const pct = live && p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
      const ext = "." + (it.name.split(".").pop() || "mp4");
      const yt = it.key.startsWith("yt:") ? it.key.slice(3) : "";
      // never an empty address: the browser would open this app's own page instead of the video
      const wl = it.link || (yt ? "https://www.youtube.com/watch?v=" + encodeURIComponent(yt) : it.key.startsWith("ytl:") ? "https://www.youtube.com/playlist?list=" + encodeURIComponent(it.key.slice(4)) : "");
      const icon = it.status === "done" ? (it.doc ? "file" : "play") : it.doc ? "file" : /\.(mp3|m4a|aac|wav|ogg|oga|opus)$/i.test(ext) ? "bell" : it.status === "link" ? srcIc(it.source) : "video";
      const watch = wl && (it.status === "link" || (it.status !== "done" && (it.source || yt)));
      return `<div class="item vid-row ${it.status === "done" ? "clickable" : ""} ${it.watched ? "watched" : ""}" data-key="${esc(it.key)}" ${it.status === "done" ? `data-open="${esc(it.localPath)}"` : ""}>
        ${yt ? `<a class="vid-thumb" href="${esc(wl)}" target="_blank" rel="noopener" data-vwatch="${esc(it.key)}" title="مشاهدة على يوتيوب"><img loading="lazy" alt="" src="https://i.ytimg.com/vi/${esc(yt)}/mqdefault.jpg" onerror="this.remove()">${ic("play")}</a>`
          : `<div class="vid-ic ${it.status === "done" ? "ok" : it.status === "link" ? "link" : ""}">${ic(icon)}</div>`}
        <div class="body"><div class="title" dir="auto">${esc(it.name || "بدون عنوان")}</div>
          <div class="meta"><span class="pill ${cls}">${ic(icn)}${live ? pct + "%" : txt}${!live && it.partSize > 0 && it.size > 0 && it.status !== "done" ? " · " + Math.min(99, Math.floor((it.partSize / it.size) * 100)) + "%" : ""}</span>${it.watched ? `<span class="pill green">${ic("check")}شاهدته</span>` : ""}${[it.source && it.status !== "link" && esc(srcName[it.source] || ""), it.section && !it.folderId && esc(it.section), it.folder && `<span dir="auto">${esc(it.folder)}</span>`, it.size && `<span dir="ltr">${esc(size(it.size))}</span>`, it.updated && "نسخة محدثة", it.count && `${it.count} فيديو في القائمة، تجدها أدناه`].filter(Boolean).join(SEP)}</div>
          ${live ? `<div class="progress"><i style="width:${pct}%"></i></div><div class="meta" style="margin-top:4px">${p.stage === "tools" ? `تجهيز ${esc(p.name)} — مرة واحدة فقط` + SEP : ""}${p.done ? `<span dir="ltr">${esc(size(p.done))}</span>${p.total ? ` من <span dir="ltr">${esc(size(p.total))}</span>` : ""}` : "جارٍ البدء…"}${p.speed ? SEP + `<span dir="ltr">${esc(speedTxt(p.speed))}</span>` : ""}${etaTxt(p) ? SEP + etaTxt(p) : ""}</div>` : ""}
          ${it.error && (it.status === "error" || it.status === "link") ? `<div class="snip">${esc(it.error)}</div>` : ""}</div>
        ${((a) => `<div class="actions${/<\/svg>\s*[^<\s]/.test(a) ? "" : " icons"}">${a}`)(`
          ${it.status === "done" ? `<button class="btn sm ghost" data-reveal="${esc(it.localPath)}" title="إظهار في المجلد">${ic("folder")}</button>` : ""}
          ${watch ? `<a class="btn sm ${it.status === "link" ? "" : "ghost"}" href="${esc(wl)}" target="_blank" rel="noopener" data-vwatch="${esc(it.key)}" title="فتح في المتصفح">${ic("external")}${it.status === "link" || yt || ["youtube", "vimeo", "zoom"].includes(it.source) ? "مشاهدة" : ""}</a>` : ""}
          ${it.status === "link" ? `<button class="btn sm ghost" data-vseen="${esc(it.key)}" data-on="${it.watched ? 0 : 1}" title="${it.watched ? "إلغاء علامة «شاهدته»" : "علّمه «شاهدته»"}">${ic(it.watched ? "eye-off" : "check")}</button>` : ""}
          ${it.status === "downloading" || it.status === "queued" ? `<button class="btn sm" data-vpause="${esc(it.key)}" title="إيقاف مؤقت: يُحفظ ما نزل ويُستكمل لاحقاً">${ic("pause")}إيقاف مؤقت</button>` : ""}
          ${it.status === "paused" || (it.status === "new" && it.partSize > 0) ? `<button class="btn sm primary" data-vget="${esc(it.key)}" title="استكمال التنزيل من حيث توقف">${ic("play")}استئناف</button>` : ""}
          ${["new", "error", "missing"].includes(it.status) && !(it.status === "new" && it.partSize > 0) && (tools.supported || !(yt || ["youtube", "vimeo", "zoom"].includes(it.source))) ? `<button class="btn sm" data-vget="${esc(it.key)}">${ic("download")}تنزيل</button>` : ""}
          ${["downloading", "queued", "paused"].includes(it.status) || it.partSize > 0 ? `<button class="btn sm ghost danger" data-vcancel="${esc(it.key)}" title="إلغاء التنزيل وحذف الجزء الذي نزل">${ic("x")}إلغاء</button>` : ""}
          ${["new", "error", "link"].includes(it.status) && !(it.partSize > 0) ? `<button class="btn sm ghost" data-vhide="${esc(it.key)}" title="تجاهل">${ic("eye-off")}</button>` : ""}
          ${it.manual && !it.folderId && it.status !== "done" ? `<button class="btn sm ghost danger" data-vrm="${esc(it.key)}" title="إزالة الرابط">${ic("trash")}</button>` : ""}
          ${it.status === "hidden" ? `<button class="btn sm ghost" data-vshow="${esc(it.key)}">إظهار</button>` : ""}`)}
        </div></div>`;
    };
    drawRow = row;
    const courseBody = (course, list) => {
      const loose = list.filter((i) => !i.folderId);
      const fs = folders.filter((f) => f.course === course);
      let html = loose.length ? `<div class="list">${loose.map(row).join("")}</div>` : "";
      for (const f of fs) {
        const inside = list.filter((i) => i.folderId === f.id);
        if (!inside.length && (vidFilter !== "all" || words.length)) continue;
        const get = inside.filter((i) => i.status === "new" || i.status === "error").map((i) => i.key);
        html += `<div class="vid-folder">
          <div class="vf-head"><div class="vid-ic drive">${ic("folder")}</div>
            <div class="body"><b dir="auto">${esc(f.name || "مجلد Google Drive")}</b>
              <div class="meta">${f.error ? `<span class="pill amber">${ic("alert")}${esc(f.error)}</span>` : f.checked ? `${f.files} ملف${SEP}آخر فحص ${esc(ago(f.checked))}` : "جارٍ قراءة المجلد…"}${f.manual ? SEP + "أضفته أنت" : ""}</div></div>
            <div class="actions">${get.length ? `<button class="btn sm" data-vgetall="${esc(get.join(","))}">${ic("download")}تنزيل (${get.length})</button>` : ""}
              <button class="btn sm ghost" data-url="${esc(f.link)}" title="فتح المجلد في المتصفح">${ic("external")}</button>
              ${f.manual ? `<button class="btn sm ghost danger" data-vrm="gdf:${esc(f.id)}" title="إزالة المجلد">${ic("trash")}</button>` : ""}</div></div>
          ${inside.length ? `<div class="list">${inside.map(row).join("")}</div>` : ""}</div>`;
      }
      return html;
    };
    const mode = VID.mode, tools = VID.tools || {};
    const queuedN = items.filter((i) => i.status === "queued" || i.status === "downloading").length;
    const active = p.running || queuedN > 0;
    const cur = p.running ? items.find((i) => i.key === p.key) : null;
    const curPct = p.running && p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
    // always on screen while downloading, wherever the page is scrolled
    const dock = active ? `<div class="vid-dock" role="region" aria-label="التنزيل الجاري">
      <div class="vd-info">${ic("download")}<div><b>${queuedN ? `${queuedN} قيد التنزيل` : "جارٍ التنزيل"}</b><span dir="auto">${cur ? esc(cur.name) + (curPct ? ` · ${curPct}%` : "") : "بالانتظار…"}</span></div></div>
      <div class="vd-bar"><i style="width:${curPct}%"></i></div>
      <div class="row" style="gap:8px"><button class="btn sm" data-vstopall="1" title="يتوقف كل شيء ويبقى ما نزل، ويكمل من حيث توقف عند «تنزيل الكل»">${ic("pause")}إيقاف الكل</button><button class="btn sm danger" data-vcancelall="1" title="يتوقف كل شيء ويُحذف الجزء الناقص">${ic("x")}إلغاء الكل</button></div>
    </div>` : "";
    v.innerHTML = head("الفيديوهات", "فيديوهات المحاضرات من المودل، ومن روابط يوتيوب وGoogle Drive وZoom التي يضعها الدكتور",
      `<button class="btn" id="v-add">${ic("plus")}إضافة رابط</button>` + (active
        ? `<button class="btn" data-vstopall="1">${ic("pause")}إيقاف الكل</button><button class="btn danger" data-vcancelall="1">${ic("x")}إلغاء الكل</button>`
        : waiting ? `<button class="btn primary" id="v-all">${ic("download")}تنزيل الكل (${waiting})</button>` : "")) + `
    <div class="stats vid-stats">
      <div class="stat solid tone-violet"><div class="ic">${ic("video", "lg")}</div><div><b>${visible.length}</b><span>فيديو وملف في موادك</span></div></div>
      <div class="stat solid tone-green"><div class="ic">${ic("check", "lg")}</div><div><b>${done.length}</b><span>على جهازك${total ? ` · <span dir="ltr">${esc(size(total))}</span>` : ""}</span></div></div>
      <div class="stat solid tone-blue"><div class="ic">${ic("play", "lg")}</div><div><b>${links.filter((i) => !i.watched).length}</b><span>من يوتيوب وغيره لم تشاهدها</span></div></div>
      <div class="stat solid tone-amber"><div class="ic">${ic("download", "lg")}</div><div><b>${waiting}</b><span>لم يُنزّل بعد</span></div></div>
    </div>
    <div class="card vid-mode">
      <div><b>طريقة الجلب</b><p class="hint" style="margin:2px 0 0">${mode === "auto" ? "كل فيديو جديد (من المودل أو Google Drive) ينزل تلقائياً بعد المحاضرات والملفات" : mode === "manual" ? "يظهر الفيديو الجديد هنا، وتنزّله أنت عند الحاجة" : "لا يبحث البرنامج عن الفيديوهات"}</p></div>
      <div class="seg" id="v-mode">${Object.entries(vidModes).map(([k, t]) => `<button data-m="${k}" class="${mode === k ? "on" : ""}">${t}</button>`).join("")}</div>
    </div>
    ${tools.supported ? `<div class="card vid-mode">
      <div><b>جودة فيديوهات يوتيوب وVimeo وZoom</b><p class="hint" style="margin:2px 0 0">${tools.busy ? `جارٍ تجهيز ${esc(tools.busy)}…` : "720 مناسبة لقراءة الشرائح. عند أول تنزيل يجهّز البرنامج أدواته تلقائياً (مرة واحدة)"}</p>
        ${tools.error ? `<p class="err" style="margin:4px 0 0">${esc(tools.error)}</p>` : ""}</div>
      <div class="seg" id="v-q">${[["360", "360 خفيفة"], ["720", "720 واضحة"], ["1080", "1080 عالية"]].map(([k, t]) => `<button data-q="${k}" class="${tools.quality === k ? "on" : ""}">${t}</button>`).join("")}</div>
    </div>` : `<p class="hint" style="margin:10px 2px 0">${ic("monitor")} تنزيل فيديوهات يوتيوب متاح في نسخة الكمبيوتر؛ على الجوال تُفتح للمشاهدة.</p>`}
    <div class="row wrap" style="margin:18px 0 14px"><div class="seg" id="v-filter">${[["all", "الكل"], ["todo", "غير منزّلة"], ["done", "على جهازي"], ["links", "للمشاهدة أونلاين"], ["hidden", `متجاهلة${hiddenList.length ? ` (${hiddenList.length})` : ""}`]].map(([k, t]) => `<button data-f="${k}" class="${vidFilter === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <label class="vid-search">${ic("search")}<input id="v-search" type="search" placeholder="ابحث في الفيديوهات: اسم، مادة…" value="${esc(vidQuery)}" autocomplete="off"></label>
      ${vidFilter === "hidden" && hiddenList.length ? `<button class="btn sm" id="v-showall">${ic("eye")}إظهار الكل</button>` : ""}
      ${Object.keys(groups).length > 1 ? `<button class="btn sm ghost" id="v-fold">${ic("chev-down")}${Object.keys(groups).every((c) => vidFold.has(c)) ? "فتح كل المواد" : "طيّ كل المواد"}</button>` : ""}
      ${VID.resolving ? `<span class="muted small">${ic("refresh")}جارٍ قراءة الروابط…</span>` : folders.length ? `<button class="btn sm ghost" id="v-recheck">${ic("refresh")}فحص مجلدات Drive الآن</button>` : ""}</div>
    ${Object.entries(groups).map(([course, list]) => {
      const b = courseBody(course, list);
      if (!b) return "";
      // «تنزيل الكل» for this course only: everything not downloaded yet (paused ones continue where they stopped)
      const get = items.filter((i) => i.course === course && ["new", "error", "paused"].includes(i.status)).map((i) => i.key);
      const busy = items.filter((i) => i.course === course && ["queued", "downloading"].includes(i.status)).length;
      const extra = `<div class="row" style="gap:8px">${busy ? `<span class="pill blue">${ic("download")}${busy} قيد التنزيل</span>` : ""}${get.length ? `<button class="btn sm primary" data-vgetall="${esc(get.join(","))}" data-course-name="${esc(course)}" title="تنزيل كل ما لم يُنزّل من هذه المادة">${ic("download")}تنزيل الكل (${get.length})</button>` : ""}<span class="pill gray">${list.length}</span></div>`;
      const open = words.length > 0 || !vidFold.has(course); // searching always shows the matches
      return `<div class="card vid-card ${open ? "" : "folded"}" style="margin-bottom:16px"><div class="card-head vid-ch" data-vtoggle="${esc(course)}" role="button" tabindex="0" aria-expanded="${open}" title="${open ? "طيّ" : "فتح"} فيديوهات المادة">
        <h2><span class="chip-ic c-${courseToneByName(course)}">${ic("book")}</span>${esc(course)}</h2>${extra}<span class="vch">${ic("chev-down")}</span></div>${open ? b : ""}</div>`;
    }).join("")
      || `<div class="card">${empty("video", mode === "off" ? "جلب الفيديوهات متوقف. اختر «تلقائي» أو «يدوي»" : words.length ? `لا توجد فيديوهات تطابق «${esc(vidQuery)}»` : items.length ? "لا شيء هنا" : "لم يُعثر على فيديوهات بعد")}
        ${mode !== "off" && !items.length ? `<p class="hint" style="text-align:center;max-width:520px;margin:0 auto 6px">يبحث البرنامج في كل مادة عن ملفات الفيديو وروابط يوتيوب وGoogle Drive وZoom. إذا كان الدكتور يرسل الروابط في مجموعة واتساب أو تيليجرام، أضفها بزر «إضافة رابط».</p>` : ""}</div>`}`;
    $("#v-add").addEventListener("click", addVideoLink);
    $$("#v-q button").forEach((b) => b.addEventListener("click", async () => {
      await api("/api/settings", { videoQuality: b.dataset.q }); toast("حُفظت الجودة للتنزيلات القادمة", "check"); tick();
    }));
    $("#v-all")?.addEventListener("click", async () => { await api("/api/videos/get", {}); toast("بدأ التنزيل", "download"); tick(); });
    if (dock) v.insertAdjacentHTML("beforeend", dock);
    $("#v-fold")?.addEventListener("click", () => {
      const all = Object.keys(groups), allFolded = all.every((c) => vidFold.has(c));
      all.forEach((c) => (allFolded ? vidFold.delete(c) : vidFold.add(c)));
      saveFold(); draw();
    });
    $("#v-recheck")?.addEventListener("click", async () => { await api("/api/videos/refresh", {}); toast("جارٍ فحص المجلدات", "refresh"); setTimeout(tick, 400); });
    $$("#v-mode button").forEach((b) => b.addEventListener("click", async () => {
      await api("/api/settings", { videos: b.dataset.m });
      if (b.dataset.m !== "off") api("/api/sync", {}).catch(() => {});
      await refresh(); tick();
    }));
    $$("#v-filter button").forEach((b) => b.addEventListener("click", () => { vidFilter = b.dataset.f; draw(); }));
    const sq = $("#v-search");
    sq.addEventListener("input", () => { vidQuery = sq.value; draw(); });
    if (keepFocus) { sq.focus(); sq.setSelectionRange(keepFocus[0], keepFocus[1]); }
    $("#v-showall")?.addEventListener("click", async () => {
      await api("/api/videos/hide", { keys: hiddenList.map((i) => i.key), hide: false });
      toast(`أُظهرت ${hiddenList.length} من الفيديوهات`, "eye"); vidFilter = "all"; tick();
    });
  };
  // one click handler for the rows (they are redrawn every second while downloading)
  v.onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[data-vtoggle]")) { e.preventDefault(); e.target.click(); } };
  v.onclick = async (e) => {
    const tg = e.target.closest("[data-vtoggle]");
    if (tg && !e.target.closest("button,a")) {
      const c = tg.dataset.vtoggle;
      vidFold.has(c) ? vidFold.delete(c) : vidFold.add(c);
      saveFold(); draw(); return;
    }
    const b = e.target.closest("[data-vget],[data-vgetall],[data-vhide],[data-vshow],[data-vwatch],[data-vseen],[data-vrm],[data-vpause],[data-vcancel],[data-vstopall],[data-vcancelall]");
    if (!b) return;
    e.stopPropagation();
    const d = b.dataset;
    try {
      if (d.vstopall) { await api("/api/videos/stop", {}); toast("أُوقف كل التنزيل، وما نزل محفوظ. «تنزيل الكل» يكمل من حيث توقف", "pause", 5000); tick(); return; }
      if (d.vcancelall) {
        modal(`<h2>${ic("x")}إلغاء كل التنزيلات</h2><p class="muted" style="margin:12px 0">سيتوقف التنزيل الجاري وكل ما في الانتظار أو الموقوف مؤقتاً، ويُحذف الجزء الناقص منها فقط. الفيديوهات المكتملة على جهازك لا تُمس.</p>
          <div class="row"><span class="spacer"></span><button class="btn ghost" data-close>رجوع</button><button class="btn danger" id="vca-ok">إلغاء الكل</button></div>`);
        $("#vca-ok").addEventListener("click", async () => { closeModal(); try { await api("/api/videos/stop", { cancel: true }); toast("أُلغيت كل التنزيلات", "x"); } catch (er) { toast(er.message, "alert"); } tick(); });
        return;
      }
      if (d.vpause) { await api("/api/videos/pause", { key: d.vpause }); toast("أُوقف مؤقتاً. اضغط «استئناف» ليكمل من حيث توقف", "pause"); }
      else if (d.vcancel) {
        const it = VID.items.find((i) => i.key === d.vcancel);
        modal(`<h2>${ic("x")}إلغاء التنزيل</h2><p class="muted" style="margin:12px 0" dir="auto">سيتوقف تنزيل «${esc(it?.name || "")}» ويُحذف الجزء الذي نزل منه، ويبقى في القائمة لتنزّله لاحقاً من البداية.</p>
          <div class="row"><span class="spacer"></span><button class="btn ghost" data-close>رجوع</button><button class="btn danger" id="vc-ok">إلغاء التنزيل</button></div>`);
        $("#vc-ok").addEventListener("click", async () => { closeModal(); try { await api("/api/videos/pause", { key: d.vcancel, cancel: true }); toast("أُلغي التنزيل", "x"); } catch (er) { toast(er.message, "alert"); } tick(); });
        return;
      }
      else if (d.vget) await api("/api/videos/get", { keys: [d.vget] });
      else if (d.vgetall) { const r = await api("/api/videos/get", { keys: d.vgetall.split(",") }); toast(d.courseName ? `بدأ تنزيل ${r.queued} من «${d.courseName}»` : "بدأ تنزيل ملفات المجلد", "download"); }
      else if (d.vhide) { await api("/api/videos/hide", { keys: [d.vhide], hide: true }); toast("أُخفي. تجده في «متجاهلة» لإظهاره من جديد", "eye-off", 5000); }
      else if (d.vshow) await api("/api/videos/hide", { keys: [d.vshow], hide: false });
      else if (d.vseen) await api("/api/videos/watched", { keys: [d.vseen], on: d.on === "1" });
      else if (d.vwatch) {
        // a real link: the browser opens it in a new tab by itself; the Android app opens it through the system
        const it = VID.items.find((i) => i.key === d.vwatch);
        if (H.classList.contains("on-app")) { e.preventDefault(); if (it?.link) openUrl(it.link); }
        if (it && it.status === "link" && !it.watched) api("/api/videos/watched", { keys: [it.key], on: true });
      } else if (d.vrm) {
        await api("/api/videos/removelink", { key: d.vrm }); toast("أُزيل الرابط", "trash");
      }
    } catch (er) { toast(er.message, "alert"); }
    tick();
  };
  // a full redraw only when the list changes; while downloading, just the active row
  let sig = "", drawRow = null;
  const sigOf = () => JSON.stringify([VID.mode, VID.items, !!VID.progress?.running, VID.tools?.busy]);
  const tick = async () => {
    if (current !== "videos") { clearInterval(vidTimer); return; }
    try { await loadVideos(); } catch (e) { return; }
    // never replace the page under the finger or mouse: a click lost between press and release did nothing
    if (PTR.down || Date.now() - PTR.at < 700) return;
    const s = sigOf();
    if (s !== sig) { sig = s; draw(); return; }
    const p = VID.progress || {};
    const el = p.running && [...$$(".vid-row", v)].find((r) => r.dataset.key === p.key);
    const it = el && VID.items.find((i) => i.key === p.key);
    if (it && drawRow) el.outerHTML = drawRow(it);
  };
  if (VID) { sig = sigOf(); draw(); }
  tick();
  vidTimer = setInterval(tick, 1000);
};

/* ================= assignments & notifications ================= */
views.assignments = () => {
  const list = [...(S.assignments || [])];
  const now = S.now;
  const open = list.filter((a) => a.status !== "submitted" && (a.due === 0 || a.due > now)).sort((a, b) => (a.due || 9e12) - (b.due || 9e12));
  const rest = list.filter((a) => !open.includes(a)).sort((a, b) => b.due - a.due);
  const row = (a) => {
    const u = a.due ? until(a.due) : { text: "بدون موعد", cls: "gray" };
    const d = new Date((a.due || now) * 1000);
    return `<div class="item">
      <div class="when ${a.status === "submitted" ? "" : u.cls}"><b>${a.due ? fmtDay.format(d) : "—"}</b><span>${a.due ? fmtMon.format(d) : ""}</span></div>
      <div class="body"><div class="title">${esc(a.name)}</div>
        <div class="meta">${a.status !== "submitted" && a.due > now ? `<span class="pill ${u.cls}">${ic("clock")}${u.text}</span>` : ""}${esc(a.course)}${SEP}${esc(dateTime(a.due))}</div>
        ${a.intro ? `<div class="snip">${esc(a.intro.slice(0, 200))}</div>` : ""}</div>
      ${statusPill(a)}
      <div class="actions"><button class="btn sm ghost" title="مجلد الحل — ضع حلّك هنا" data-reveal="${esc(a.folder + sep() + "حلّي")}">${ic("folder")}</button>
      <button class="btn sm" data-url="${esc(a.url)}">${ic("external")}تسليم</button></div></div>`;
  };
  return head("الواجبات", "لكل واجب مجلد خاص فيه ملفاته وتفاصيله، ومجلد «حلّي» لتضع فيه حلّك حتى لا يضيع") + `
    <div class="card" style="margin-bottom:20px">${cardHead("clock", `مطلوبة الآن <span class="pill red">${open.length}</span>`)}<div class="list">${open.map(row).join("") || empty("check-circle", "لا توجد واجبات مطلوبة")}</div></div>
    <div class="card">${cardHead("archive", `المُسلّمة والسابقة <span class="pill gray">${rest.length}</span>`)}<div class="list">${rest.map(row).join("") || empty("archive", "—")}</div></div>`;
};

/* ================= calendar ================= */
// Everything with a date in one place: assignment deadlines, Moodle events (quizzes, course and
// site events) and the user's own appointments (weekly lectures, exams, study sessions).
const CAL_KINDS = {
  assign: { t: "واجب", i: "tasks", c: "red" },
  quiz: { t: "اختبار المودل", i: "check-circle", c: "violet" },
  moodle: { t: "حدث المودل", i: "calendar", c: "blue" },
  lecture: { t: "محاضرة", i: "cap", c: "green" },
  exam: { t: "امتحان", i: "alert", c: "amber" },
  study: { t: "دراسة", i: "book", c: "gold" },
  other: { t: "موعد", i: "clock", c: "gray" },
};
const MY_KINDS = ["lecture", "exam", "study", "other"];
const WEEKDAYS = ["السبت", "الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة"], WD_SHORT = ["س", "ح", "ن", "ث", "ر", "خ", "ج"];
const fmtMonthY = new Intl.DateTimeFormat("ar-u-nu-latn", { month: "long", year: "numeric" });
const fmtDayLong = new Intl.DateTimeFormat("ar-u-nu-latn", { weekday: "long", day: "numeric", month: "long" });
const fmtTime = new Intl.DateTimeFormat("ar-u-nu-latn", { hour: "numeric", minute: "2-digit" });
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const pad2 = (n) => String(n).padStart(2, "0");
const kindOf = (k) => CAL_KINDS[k] || CAL_KINDS.other;
const kindColor = (k) => { const c = kindOf(k).c; return c === "gray" ? "var(--muted)" : c === "gold" ? "var(--accent-ink)" : `var(--${c})`; };

let calIndex = [];
let CAL = null, calView = null, calMonth = null, calSel = null, calOff = new Set();
try { calOff = new Set(JSON.parse(localStorage.getItem("uh-cal-off") || "[]")); } catch (e) {}

async function loadCalendar() { CAL = await api("/api/calendar"); return CAL; }

// weekly appointments repeat at the same local clock time (setDate keeps it across DST)
function occurrences(e, from, to) {
  const out = [];
  if (e.repeat !== "weekly") { if (e.start >= from && e.start <= to) out.push(e.start); return out; }
  const skip = new Set(e.skip || []);
  const d = new Date(e.start * 1000);
  for (let i = 0; i < 600; i++) {
    const s = Math.floor(d.getTime() / 1000);
    if (s > to || (e.until && s > e.until + 86399)) break;
    if (s >= from && !skip.has(s)) out.push(s);
    d.setDate(d.getDate() + 7);
  }
  return out;
}

function calItems(from, to) {
  const out = [];
  if (!CAL) return out;
  for (const a of CAL.assignments || [])
    if (a.due >= from && a.due <= to) out.push({ kind: "assign", t: a.due, title: a.name, course: a.course, ref: a });
  for (const m of CAL.moodle || [])
    if (m.start >= from && m.start <= to) out.push({ kind: m.module === "quiz" ? "quiz" : "moodle", t: m.start, end: m.duration ? m.start + m.duration : 0, title: m.name, course: m.course, ref: m });
  for (const e of CAL.mine || [])
    for (const s of occurrences(e, from, to))
      out.push({ kind: e.kind, t: s, end: e.minutes ? s + e.minutes * 60 : 0, title: e.title || e.course, course: e.title ? e.course : "", ref: e, mine: true });
  return out.filter((i) => !calOff.has(i.kind)).sort((a, b) => a.t - b.t);
}

const calTime = (i) => fmtTime.format(new Date(i.t * 1000)) + (i.end ? " – " + fmtTime.format(new Date(i.end * 1000)) : "");

function calRow(i) {
  const k = kindOf(i.kind);
  const done = i.kind === "assign" && i.ref.status === "submitted";
  const u = until(i.t);
  return `<div class="item clickable cal-row" data-ci="${calIndex.push(i) - 1}">
    <div class="cal-ic" style="--k:${kindColor(i.kind)}">${ic(k.i)}</div>
    <div class="body"><div class="title" dir="auto">${esc(i.title)}</div>
      <div class="meta"><span dir="auto">${esc(calTime(i))}</span>${SEP}${esc(k.t)}${i.course ? SEP + `<span dir="auto">${esc(i.course)}</span>` : ""}${i.mine && i.ref.place ? SEP + esc(i.ref.place) : ""}</div></div>
    ${done ? `<span class="pill green">${ic("check")}تم التسليم</span>` : i.t > Date.now() / 1000 && i.t - Date.now() / 1000 < 3 * 86400 ? `<span class="pill ${u.cls}">${u.text}</span>` : ""}
  </div>`;
}

views.calendar = (v) => {
  if (!calView) calView = H.classList.contains("mode-phone") ? "agenda" : "month";
  if (!calMonth) { const n = new Date(); calMonth = new Date(n.getFullYear(), n.getMonth(), 1); }
  if (!calSel) calSel = dayKey(new Date());
  const draw = () => {
    calIndex = [];
    const now = new Date(), today = dayKey(now);
    const counts = {};
    const weekEnd = Date.now() / 1000 + 7 * 86400;
    for (const i of calItems(Date.now() / 1000, weekEnd)) counts[i.kind] = (counts[i.kind] || 0) + 1;
    const next = calItems(Date.now() / 1000 - 1800, Date.now() / 1000 + 120 * 86400).find((i) => !(i.kind === "assign" && i.ref.status === "submitted"));
    const kinds = Object.keys(CAL_KINDS);
    let body = "";
    if (calView === "month") {
      const first = calMonth, off = (first.getDay() + 1) % 7; // Saturday first
      const gridStart = new Date(first.getFullYear(), first.getMonth(), 1 - off);
      const gridEnd = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 42);
      const items = calItems(gridStart.getTime() / 1000, gridEnd.getTime() / 1000 - 1);
      const byDay = {};
      for (const i of items) (byDay[dayKey(new Date(i.t * 1000))] ||= []).push(i);
      let cells = "";
      for (let n = 0; n < 42; n++) {
        const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + n);
        const key = dayKey(d), list = byDay[key] || [];
        cells += `<button class="cal-cell ${d.getMonth() !== first.getMonth() ? "out" : ""} ${key === today ? "today" : ""} ${key === calSel ? "sel" : ""}" data-day="${key}">
          <span class="num">${d.getDate()}</span>
          <span class="chips">${list.slice(0, 3).map((i) => `<span class="cal-chip" style="--k:${kindColor(i.kind)}"><i></i><span dir="auto">${esc(i.title)}</span></span>`).join("")}${list.length > 3 ? `<span class="more">+${list.length - 3}</span>` : ""}</span>
          <span class="dots">${list.slice(0, 4).map((i) => `<i style="--k:${kindColor(i.kind)}"></i>`).join("")}</span>
        </button>`;
      }
      const [y, m, dd] = calSel.split("-").map(Number);
      const selD = new Date(y, m - 1, dd);
      const dayList = (byDay[calSel] || calItems(selD.getTime() / 1000, selD.getTime() / 1000 + 86399));
      body = `<div class="cal-layout">
        <div class="card cal-month">
          <div class="cal-nav"><button class="btn sq ghost" id="c-prev" title="الشهر السابق">${ic("prev")}</button>
            <h2>${esc(fmtMonthY.format(first))}</h2>
            <button class="btn sq ghost" id="c-next" title="الشهر التالي">${ic("next")}</button>
            <span class="spacer"></span><button class="btn sm" id="c-today">اليوم</button></div>
          <div class="cal-grid">${WEEKDAYS.map((w, n) => `<div class="wd"><span class="l">${w}</span><span class="s">${WD_SHORT[n]}</span></div>`).join("")}${cells}</div>
        </div>
        <div class="card cal-day">${cardHead("calendar", esc(fmtDayLong.format(selD)), `<button class="btn sm ghost" id="c-addday" title="إضافة موعد في هذا اليوم">${ic("plus")}</button>`)}
          <div class="list">${dayList.map(calRow).join("") || empty("calendar", "لا مواعيد في هذا اليوم")}</div></div>
      </div>`;
    } else {
      const from = startOfDay(now).getTime() / 1000, items = calItems(from, from + 90 * 86400);
      const groups = [];
      for (const i of items) {
        const k = dayKey(new Date(i.t * 1000));
        if (!groups.length || groups[groups.length - 1].k !== k) groups.push({ k, d: new Date(i.t * 1000), items: [] });
        groups[groups.length - 1].items.push(i);
      }
      const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
      body = `<div class="card">${groups.map((g) => `<div class="cal-agenda-day"><div class="cal-dh"><b>${g.k === today ? "اليوم" : g.k === tomorrow ? "غداً" : esc(fmtDayLong.format(g.d))}</b>${g.k === today || g.k === tomorrow ? `<span class="muted">${esc(fmtDayLong.format(g.d))}</span>` : ""}</div><div class="list">${g.items.map(calRow).join("")}</div></div>`).join("") || empty("calendar", "لا مواعيد خلال الأشهر الثلاثة القادمة")}</div>`;
    }
    v.innerHTML = head("التقويم", "كل مواعيدك في مكان واحد: الواجبات وتسليمها، أحداث المودل، ومحاضراتك وامتحاناتك",
      `<div class="seg" id="c-view"><button data-v="month" class="${calView === "month" ? "on" : ""}">${ic("calendar")}شهري</button><button data-v="agenda" class="${calView === "agenda" ? "on" : ""}">${ic("tasks")}قائمة</button></div>
       <button class="btn primary" id="c-add">${ic("plus")}إضافة موعد</button>`) + `
      <div class="grid cal-stats">
        <div class="card cal-next">${next ? `<div class="eyebrow">الموعد القادم</div><div class="row" style="margin-top:6px"><div class="cal-ic lg" style="--k:${kindColor(next.kind)}">${ic(kindOf(next.kind).i)}</div><div style="min-width:0"><b class="t" dir="auto">${esc(next.title)}</b><div class="muted small">${esc(fmtDayLong.format(new Date(next.t * 1000)))} · ${esc(calTime(next))}</div></div><span class="spacer"></span><span class="pill ${until(next.t).cls}">${until(next.t).text}</span></div>` : `<div class="eyebrow">الموعد القادم</div><div class="muted" style="margin-top:8px">لا مواعيد قادمة — أضف محاضراتك ليظهر جدولك هنا</div>`}</div>
        <div class="card"><div class="eyebrow">هذا الأسبوع</div><div class="cal-counts">${["assign", "quiz", "lecture", "exam"].map((k) => `<span><b>${counts[k] || 0}</b>${esc(kindOf(k).t)}</span>`).join("")}</div></div>
      </div>
      <div class="cal-filters" id="c-filter">${kinds.map((k) => `<button class="${calOff.has(k) ? "" : "on"}" data-k="${k}" style="--k:${kindColor(k)}"><i></i>${esc(kindOf(k).t)}</button>`).join("")}</div>
      ${body}`;
  };
  const rerender = () => draw();
  v.onclick = async (e) => {
    const b = e.target.closest("button, [data-ci]");
    if (!b) return;
    if (b.dataset.v) { calView = b.dataset.v; rerender(); }
    else if (b.dataset.k) { calOff.has(b.dataset.k) ? calOff.delete(b.dataset.k) : calOff.add(b.dataset.k); try { localStorage.setItem("uh-cal-off", JSON.stringify([...calOff])); } catch (er) {} rerender(); }
    else if (b.dataset.day) { calSel = b.dataset.day; const [y, m] = calSel.split("-").map(Number); if (m - 1 !== calMonth.getMonth()) calMonth = new Date(y, m - 1, 1); rerender(); if (H.classList.contains("mode-phone")) $(".cal-day")?.scrollIntoView({ behavior: "smooth", block: "start" }); }
    else if (b.id === "c-prev" || b.id === "c-next") { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + (b.id === "c-next" ? 1 : -1), 1); rerender(); }
    else if (b.id === "c-today") { const n = new Date(); calMonth = new Date(n.getFullYear(), n.getMonth(), 1); calSel = dayKey(n); rerender(); }
    else if (b.id === "c-add") editMyEvent(null);
    else if (b.id === "c-addday") { const [y, m, d] = calSel.split("-").map(Number); editMyEvent(null, new Date(y, m - 1, d, 10, 0)); }
    else if (b.dataset.ci) showCalItem(calIndex[+b.dataset.ci]);
  };
  if (CAL) draw(); else v.innerHTML = empty("refresh", "جارٍ التحميل…");
  loadCalendar().then(() => { if (current === "calendar") draw(); }).catch((e) => toast(e.message, "alert"));
  views.calendar.redraw = () => { if (current === "calendar") loadCalendar().then(draw); };
};

const detail = (icon, label, value) => value ? `<div class="cal-dl"><span>${ic(icon)}${label}</span><div dir="auto">${value}</div></div>` : "";

function showCalItem(i) {
  if (!i) return;
  const k = kindOf(i.kind), r = i.ref;
  let rows = "", actions = "", desc = "";
  if (i.kind === "assign") {
    rows = detail("book", "المقرر", esc(r.course)) + detail("clock", "آخر موعد للتسليم", esc(dateTime(r.due)) + (r.due > Date.now() / 1000 ? ` <span class="pill ${until(r.due).cls}">${until(r.due).text}</span>` : "")) +
      (r.cutoff && r.cutoff !== r.due ? detail("lock", "يُغلق التسليم نهائياً", esc(dateTime(r.cutoff))) : "") + detail("check-circle", "الحالة", statusPill(r));
    desc = r.intro;
    actions = (r.folder ? `<button class="btn ghost" data-reveal="${esc(r.folder + sep() + "حلّي")}">${ic("folder")}مجلد الحل</button>` : "") + (r.url ? `<button class="btn gold" data-url="${esc(r.url)}">${ic("external")}فتح في المودل</button>` : "");
  } else if (!i.mine) {
    const types = { course: "حدث المقرر", site: "حدث عام في الموقع", user: "حدث شخصي في المودل", group: "حدث المجموعة", category: "حدث القسم", open: "يفتح", close: "يُغلق" };
    rows = detail("book", "المقرر", esc(r.course)) + detail("clock", "الوقت", esc(fmtDayLong.format(new Date(r.start * 1000))) + " · " + esc(calTime(i))) +
      detail("info", "النوع", esc(types[r.type] || (r.module === "quiz" ? "اختبار" : "حدث")));
    desc = r.desc;
    actions = r.url ? `<button class="btn gold" data-url="${esc(r.url)}">${ic("external")}فتح في المودل</button>` : "";
  } else {
    rows = (r.title && r.course ? detail("book", "المقرر", esc(r.course)) : "") + detail("clock", "الوقت", esc(fmtDayLong.format(new Date(i.t * 1000))) + " · " + esc(calTime(i))) +
      detail("refresh", "التكرار", r.repeat === "weekly" ? "أسبوعياً" + (r.until ? " حتى " + esc(dateOnly(r.until)) : "") : "مرة واحدة") +
      detail("pin", "المكان", esc(r.place)) + detail("bell", "التذكير", r.remind ? remindTxt(r.remind) + " قبل الموعد" : "بدون تذكير");
    desc = r.note;
    actions = `<button class="btn ghost danger" id="ce-del">${ic("trash")}حذف</button><button class="btn" id="ce-edit">${ic("pencil")}تعديل</button>`;
  }
  modal(`<div class="row"><div class="cal-ic lg" style="--k:${kindColor(i.kind)}">${ic(k.i)}</div><div style="min-width:0"><div class="eyebrow">${esc(k.t)}</div><h2 style="font-size:19px" dir="auto">${esc(i.title)}</h2></div></div>
    <div class="cal-details">${rows}</div>
    ${desc ? `<div class="cal-desc" dir="auto">${esc(desc)}</div>` : ""}
    <div class="row wrap" style="margin-top:16px"><span class="spacer"></span><button class="btn ghost" data-close>إغلاق</button>${actions}</div>`);
  $("#ce-edit")?.addEventListener("click", () => editMyEvent(r));
  $("#ce-del")?.addEventListener("click", () => deleteMyEvent(r, i.t));
}

const remindTxt = (m) => m >= 1440 ? (m === 1440 ? "يوم" : m / 1440 + " أيام") : m >= 60 ? (m === 60 ? "ساعة" : m / 60 + " ساعات") : m + " دقيقة";

function deleteMyEvent(r, at) {
  const run = async (only) => {
    try { await api("/api/calendar/delete", { id: r.id, only }); closeModal(); toast("تم الحذف", "trash"); views.calendar.redraw?.(); }
    catch (e) { toast(e.message, "alert"); }
  };
  if (r.repeat !== "weekly") {
    modal(`<h2>${ic("trash")}حذف الموعد</h2><p class="muted" style="margin:12px 0" dir="auto">سيُحذف «${esc(r.title || r.course)}» من تقويمك.</p>
      <div class="row"><span class="spacer"></span><button class="btn ghost" data-close>إلغاء</button><button class="btn danger" id="d-all">حذف</button></div>`);
  } else {
    modal(`<h2>${ic("trash")}حذف موعد متكرر</h2><p class="muted" style="margin:12px 0" dir="auto">«${esc(r.title || r.course)}» يتكرر كل أسبوع. ماذا تريد أن تحذف؟</p>
      <div class="row wrap"><span class="spacer"></span><button class="btn ghost" data-close>إلغاء</button><button class="btn" id="d-one">هذا اليوم فقط</button><button class="btn danger" id="d-all">كل التكرارات</button></div>`);
    $("#d-one").addEventListener("click", () => run(at));
  }
  $("#d-all").addEventListener("click", () => run(0));
}

function editMyEvent(r, at) {
  const e = r || { kind: "lecture", minutes: 90, repeat: "none", remind: 15 };
  const d = new Date((r ? r.start : 0) * 1000 || (at || (() => { const n = new Date(); n.setMinutes(0, 0, 0); n.setHours(n.getHours() + 1); return n; })()));
  const dateV = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, timeV = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const u = e.until ? new Date(e.until * 1000) : null;
  const untilV = u ? `${u.getFullYear()}-${pad2(u.getMonth() + 1)}-${pad2(u.getDate())}` : "";
  const courses = (S.courses || []).map((c) => c.name);
  const durs = [[0, "بدون مدة"], [30, "30 دقيقة"], [45, "45 دقيقة"], [60, "ساعة"], [75, "ساعة وربع"], [90, "ساعة ونصف"], [120, "ساعتان"], [150, "ساعتان ونصف"], [180, "3 ساعات"]];
  if (!durs.some(([m]) => m === e.minutes)) durs.push([e.minutes, e.minutes + " دقيقة"]);
  const rems = [[0, "بدون تذكير"], [5, "قبل 5 دقائق"], [10, "قبل 10 دقائق"], [15, "قبل 15 دقيقة"], [30, "قبل 30 دقيقة"], [60, "قبل ساعة"], [120, "قبل ساعتين"], [1440, "قبل يوم"]];
  if (!rems.some(([m]) => m === e.remind)) rems.push([e.remind, "قبل " + remindTxt(e.remind)]);
  modal(`<h2>${ic(r ? "pencil" : "plus")}${r ? "تعديل الموعد" : "موعد جديد"}</h2>
    <label class="f">النوع</label>
    <div class="seg full" id="f-kind">${MY_KINDS.map((k) => `<button type="button" data-k="${k}" class="${e.kind === k ? "on" : ""}">${ic(CAL_KINDS[k].i)}${CAL_KINDS[k].t}</button>`).join("")}</div>
    <label class="f" for="f-course">المقرر <span class="muted small">(اختياري)</span></label>
    <input class="in" id="f-course" list="f-courses" dir="auto" value="${esc(e.course || "")}" placeholder="اختر مقرراً أو اكتب اسمه"><datalist id="f-courses">${courses.map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
    <label class="f" for="f-title">العنوان</label>
    <input class="in" id="f-title" dir="auto" maxlength="120" value="${esc(e.title || "")}" placeholder="مثال: محاضرة هياكل البيانات">
    <div class="cal-form2">
      <div><label class="f" for="f-date">التاريخ</label><input class="in" type="date" id="f-date" value="${dateV}"></div>
      <div><label class="f" for="f-time">الوقت</label><input class="in" type="time" id="f-time" value="${timeV}"></div>
      <div><label class="f" for="f-min">المدة</label><select class="in" id="f-min">${durs.map(([m, t]) => `<option value="${m}" ${m === e.minutes ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div><label class="f" for="f-rem">التذكير</label><select class="in" id="f-rem">${rems.map(([m, t]) => `<option value="${m}" ${m === e.remind ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    </div>
    <div style="margin-top:14px">${toggle("f-weekly", "يتكرر كل أسبوع", "مناسب للمحاضرات: نفس اليوم والوقت من كل أسبوع", e.repeat === "weekly")}</div>
    <div id="f-untilwrap" class="${e.repeat === "weekly" ? "" : "hide"}"><label class="f" for="f-until">حتى تاريخ <span class="muted small">(نهاية الفصل — اختياري)</span></label><input class="in" type="date" id="f-until" value="${untilV}"></div>
    <label class="f" for="f-place">المكان <span class="muted small">(اختياري)</span></label>
    <input class="in" id="f-place" dir="auto" maxlength="120" value="${esc(e.place || "")}" placeholder="مثال: قاعة 204 أو رابط المحاضرة">
    <label class="f" for="f-note">ملاحظات <span class="muted small">(اختياري)</span></label>
    <textarea class="in" id="f-note" dir="auto" style="min-height:80px">${esc(e.note || "")}</textarea>
    ${S.toasts ? "" : `<p class="muted small" style="margin-top:10px">${ic("info")}التذكير يحتاج تفعيل الإشعارات من الإعدادات.</p>`}
    <div class="row" style="margin-top:16px"><span class="spacer"></span><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="f-save">${ic("check")}حفظ</button></div>`);
  let kind = e.kind;
  $("#f-kind").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (!b) return; kind = b.dataset.k; $$("#f-kind button").forEach((x) => x.classList.toggle("on", x === b)); });
  $("#f-weekly").addEventListener("change", (ev) => $("#f-untilwrap").classList.toggle("hide", !ev.target.checked));
  $("#f-save").addEventListener("click", async () => {
    const dv = $("#f-date").value, tv = $("#f-time").value || "00:00";
    if (!dv) return toast("اختر التاريخ", "alert");
    const [y, mo, da] = dv.split("-").map(Number), [hh, mm] = tv.split(":").map(Number);
    const start = Math.floor(new Date(y, mo - 1, da, hh, mm).getTime() / 1000);
    const weekly = $("#f-weekly").checked;
    let untilTs = 0;
    if (weekly && $("#f-until").value) { const [uy, um, ud] = $("#f-until").value.split("-").map(Number); untilTs = Math.floor(new Date(uy, um - 1, ud).getTime() / 1000); }
    const body = { id: r?.id || "", title: $("#f-title").value, kind, course: $("#f-course").value, start, minutes: +$("#f-min").value, repeat: weekly ? "weekly" : "none", until: untilTs,
      skip: r && r.repeat === "weekly" && weekly && r.start === start ? r.skip || [] : [], place: $("#f-place").value, note: $("#f-note").value, remind: +$("#f-rem").value };
    try {
      await api("/api/calendar/save", body);
      closeModal(); toast(r ? "تم حفظ التعديل" : "أُضيف الموعد إلى التقويم", "calendar");
      const nd = new Date(start * 1000); calSel = dayKey(nd); calMonth = new Date(nd.getFullYear(), nd.getMonth(), 1);
      if (current === "calendar") views.calendar.redraw?.(); else go("calendar");
    } catch (er) { toast(er.message, "alert"); }
  });
  setTimeout(() => $(r ? "#f-title" : "#f-course")?.focus(), 50);
}

views.notifications = () => head("الإشعارات", "إشعارات المودل تصل هنا تلقائياً") +
  `<div class="card"><div class="list">${(S.notifications || []).map(notifRow).join("") || empty("bell", "لا توجد إشعارات")}</div></div>`;

/* ================= search ================= */
let sFilter = { type: "", course: "" };
let sSel = 0, sTimer = null, sSeq = 0;
let sOnly = "text", sLimit = 100, sShown = ""; // the list shown while the search box is empty

views.search = (v, fresh) => {
  if (!fresh && $("#results", v)) return;
  const types = [["", "الكل", "layers"], ["pdf", "PDF", "file"], ["slides", "عروض", "monitor"], ["word", "مستندات", "file"], ["sheets", "جداول", "layers"], ["code", "برمجة", "keyboard"]];
  v.innerHTML = head("البحث", "يبحث في أسماء الملفات وداخل محتواها، بالعربي والإنجليزي") + `
    <div class="filters"><div class="seg">${types.map(([k, t, i]) => `<button class="${sFilter.type === k ? "on" : ""}" data-type="${k}">${ic(i)}${t}</button>`).join("")}</div>
      <select id="s-course" class="in"><option value="">كل المواد</option></select><span class="spacer"></span><span id="s-info" class="res-info"></span></div>
    <div id="s-lists" class="s-lists hide"><div class="seg"><button data-only="text">${ic("search")}قابلة للبحث في محتواها <b></b></button><button data-only="name">${ic("file")}بالاسم فقط <b></b></button></div><p class="muted small" id="s-hint"></p></div>
    <div class="card"><div id="results" class="list">${empty("refresh", "جارٍ التحميل…")}</div></div>`;
  $$("[data-only]", v).forEach((b) => b.addEventListener("click", () => { sOnly = b.dataset.only; sLimit = 100; doSearch(); }));
  $("#results", v).addEventListener("click", (e) => { if (e.target.closest("#s-more")) { sLimit += 200; browseFiles(true); } });
  sLimit = 100;
  $$("[data-type]", v).forEach((b) => b.addEventListener("click", () => {
    sFilter.type = b.dataset.type; sLimit = 100;
    $$("[data-type]", v).forEach((x) => x.classList.toggle("on", x === b));
    doSearch();
  }));
  api("/api/courses-index").then((cs) => {
    const sel = $("#s-course", v);
    if (!sel) return;
    sel.innerHTML += cs.map((c) => `<option ${c === sFilter.course ? "selected" : ""}>${esc(c)}</option>`).join("");
    sel.addEventListener("change", () => { sFilter.course = sel.value; sLimit = 100; doSearch(); });
  });
  doSearch();
};

// the files themselves, listed while nothing is typed: content searchable, or name only (with the reason)
async function browseFiles(keep) {
  const seq = ++sSeq, st = `${S.index.docs}/${S.index.text}`;
  let d;
  try { d = await api(`/api/searchable?only=${sOnly}&limit=${sLimit}&type=${sFilter.type}&course=${encodeURIComponent(sFilter.course)}`); }
  catch (e) { if (seq === sSeq && $("#results")) $("#results").innerHTML = errView(e); return; }
  const box = $("#results");
  if (seq !== sSeq || !box) return;
  sShown = st;
  if (!keep) sSel = -1; // Enter in an empty search box must not open a file
  $("#s-lists").classList.remove("hide");
  $$("#s-lists [data-only]").forEach((b) => {
    b.classList.toggle("on", b.dataset.only === sOnly);
    $("b", b).textContent = d[b.dataset.only].toLocaleString("en");
  });
  $("#s-hint").textContent = sOnly === "text" ? "قرأ البرنامج النص داخل هذه الملفات، فأي كلمة تكتبها في مربع البحث يبحث عنها داخلها."
    : "لا يوجد في هذه الملفات نص يمكن قراءته، فتظهر في البحث عندما تكتب كلمة من اسمها أو اسم مادتها.";
  $("#s-info").textContent = S.index.running ? `جارٍ قراءة الملفات: ${S.index.done} من ${S.index.total}` : "";
  const filtered = sFilter.type || sFilter.course;
  const none = S.index.running ? "جارٍ قراءة ملفاتك، ستظهر هنا بعد قليل"
    : filtered ? "لا توجد ملفات هنا بهذا النوع أو المادة"
    : sOnly === "name" && d.text ? "كل ملفاتك قابلة للبحث في محتواها"
    : "لا توجد ملفات بعد<br><span class='small'>زامن المودل، أو أضف مجلداتك القديمة من الإعدادات</span>";
  box.innerHTML = d.hits.map((h, i) => {
    const row = fileRow(h, { showCourse: true, extra: h.why ? `<div class="meta s-why">${ic("info")}${esc(h.why)}</div>` : "" });
    return i === sSel ? row.replace('class="item', 'class="item sel') : row;
  }).join("") + (d.total > d.hits.length ? `<div class="s-more"><button class="btn" id="s-more">${ic("chev-down")}عرض المزيد (${(d.total - d.hits.length).toLocaleString("en")})</button></div>` : "")
    || empty("search", none);
}

// a finished sync or scan changes the list: refresh it without moving the page
function listChanged() {
  if (!$("#results") || $("#q").value.trim() || PTR.down) return;
  if (sShown !== `${S.index.docs}/${S.index.text}` || S.index.running || $("#s-info").textContent) browseFiles(true);
}

async function doSearch() {
  const q = $("#q").value.trim();
  const box = $("#results");
  if (!box) return;
  if (!q) return browseFiles();
  $("#s-lists").classList.add("hide");
  const seq = ++sSeq;
  let d;
  try { d = await api(`/api/search?q=${encodeURIComponent(q)}&type=${sFilter.type}&course=${encodeURIComponent(sFilter.course)}`); }
  catch (e) { box.innerHTML = errView(e); return; }
  if (seq !== sSeq) return;
  $("#s-info").textContent = `${d.total} نتيجة · ${d.ms} ملي ثانية`;
  sSel = 0;
  const words = q.split(/\s+/).filter(Boolean);
  box.innerHTML = (d.hits || []).map((h, i) => {
    const snip = h.snippet ? `<div class="snip">${esc(h.snippet).replace(/\x01/g, "<mark>").replace(/\x02/g, "</mark>")}</div>` : "";
    return fileRow(h, { showCourse: true, nameHtml: highlight(h.name, words), extra: snip }).replace('class="item', `class="item${i === 0 ? " sel" : ""}`);
  }).join("") || empty("search", `لا توجد نتائج لـ «${esc(q)}»<br><span class="small">جرّب كلمة أقصر، أو أضف مجلداتك القديمة من الإعدادات</span>`);
}

function highlight(name, words) {
  let out = esc(name);
  for (const w of words) {
    if (w.length < 2) continue;
    out = out.replace(new RegExp(esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);
  }
  return out;
}

$("#q").addEventListener("input", () => {
  if (current !== "search") go("search");
  clearTimeout(sTimer);
  sTimer = setTimeout(doSearch, 110);
});
$("#q").addEventListener("keydown", (e) => {
  const hits = $$("#results .hit");
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!hits.length) return;
    sSel = sSel < 0 ? (e.key === "ArrowDown" ? 0 : hits.length - 1) : (sSel + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
    hits.forEach((h, i) => h.classList.toggle("sel", i === sSel));
    hits[sSel].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter" && hits[sSel]) {
    openFile(hits[sSel].dataset.open, e.ctrlKey);
  } else if (e.key === "Escape") {
    $("#q").value = "";
    doSearch();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#modal").classList.contains("hide")) { closeModal(); e.stopImmediatePropagation(); return; }
  if ((e.key === "/" || (e.ctrlKey && e.key.toLowerCase() === "k")) && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
    e.preventDefault();
    $("#q").focus();
    $("#q").select();
  }
});

/* ================= setup ================= */
views.setup = (v) => {
  v.innerHTML = `<div class="setup"><div class="card" style="padding:30px 32px">
    <div class="hero"><img src="icon.svg" alt=""><div><div class="eyebrow">أهلاً بك</div><h1>لنربط حسابك في المودل</h1></div></div>
    <p class="muted">مرة واحدة فقط، وبعدها سيقوم البرنامج تلقائياً بتنزيل المحاضرات والواجبات وترتيبها، وعرض الإشعارات والمواعيد، والبحث داخل كل الملفات.</p>
    <label class="f">رابط موقع المودل في جامعتك</label>
    <input id="u-url" class="in" dir="ltr" placeholder="https://moodle.university.edu" value="${esc(S.moodleUrl || "")}">
    <div class="hint">انسخه من شريط العنوان في المتصفح وأنت داخل المودل (يكفي أول جزء منه).</div>
    <div id="pw-box">
      <label class="f">اسم المستخدم (الرقم الجامعي)</label>
      <input id="u-user" class="in" dir="ltr" autocomplete="username" value="${esc(S.username || "")}">
      <label class="f">كلمة المرور</label>
      <input id="u-pass" class="in" type="password" dir="ltr" autocomplete="current-password">
      ${S.canSavePass ? `<label class="toggle" style="margin-top:12px"><span class="t"><b>تذكّرني على هذا الجهاز</b><span>تُحفظ كلمة المرور مشفّرة بمفتاح حساب ويندوز فقط، ليجدّد البرنامج الدخول تلقائياً عندما ينتهي مفتاح المودل فتستمر المزامنة بدون أن تسجّل الدخول من جديد.</span></span><span class="switch"><input type="checkbox" id="u-remember" checked><i></i></span></label>`
        : `<div class="hint row">${ic("lock")}<span>كلمة المرور لا تُحفظ أبداً. تُستخدم مرة واحدة للحصول على مفتاح دخول مشفّر على جهازك.</span></div>`}
    </div>
    <div id="tok-box" class="hide">
      <label class="f">مفتاح الدخول (Token)</label>
      <input id="u-token" class="in" dir="ltr">
      <ol class="steps"><li>افتح المودل في المتصفح وسجّل دخولك.</li><li>الملف الشخصي ← التفضيلات ← <b>مفاتيح الأمان</b> (Security keys).</li>
        <li>انسخ المفتاح بجانب <code>Moodle mobile web service</code> والصقه هنا.</li></ol>
    </div>
    <p><a id="toggle-tok" class="small">جامعتي تستخدم الدخول عبر Microsoft أو Google</a></p>
    <div class="desk-only"><label class="f">أين تُحفظ ملفات الجامعة المرتبة؟</label>
    <div class="row"><input id="u-root" class="in grow" dir="ltr" value="${esc(S.rootDir)}">${S.isWindows ? `<button class="btn" id="pick-root">${ic("folder")}اختيار</button>` : ""}</div></div>
    <div class="err" id="u-err" style="margin-top:12px"></div>
    <div class="row" style="margin-top:14px"><button class="btn primary" id="u-go">${ic("link")}ربط الحساب وبدء الترتيب</button>
      ${S.linked ? `<button class="btn ghost" data-go="home">إلغاء</button>` : ""}</div>
  </div></div>`;
  let tokMode = false;
  $("#toggle-tok").addEventListener("click", () => {
    tokMode = !tokMode;
    $("#pw-box").classList.toggle("hide", tokMode);
    $("#tok-box").classList.toggle("hide", !tokMode);
    $("#toggle-tok").textContent = tokMode ? "الدخول باسم المستخدم وكلمة المرور" : "جامعتي تستخدم الدخول عبر Microsoft أو Google";
  });
  $("#pick-root")?.addEventListener("click", async () => { const r = await api("/api/pickfolder", {}); if (r.path) $("#u-root").value = r.path; });
  $("#u-go").addEventListener("click", async () => {
    const btn = $("#u-go"), err = $("#u-err");
    err.textContent = "";
    btn.disabled = true;
    btn.innerHTML = ic("refresh", "spin") + "جارٍ الاتصال…";
    try {
      await api("/api/settings", { rootDir: $("#u-root").value });
      const r = await api("/api/login", {
        url: $("#u-url").value, username: tokMode ? "" : $("#u-user").value,
        password: tokMode ? "" : $("#u-pass").value, token: tokMode ? $("#u-token").value : "",
        remember: !tokMode && !!$("#u-remember")?.checked,
      });
      toast(`تم الربط بنجاح يا ${r.fullName}. بدأ تنزيل المحاضرات`);
      await refresh();
      go("home");
    } catch (e) {
      err.textContent = e.message;
    } finally {
      btn.disabled = false;
      btn.innerHTML = ic("link") + "ربط الحساب وبدء الترتيب";
    }
  });
};

/* ================= feedback ================= */
const KINDS = { "خطأ": ["bug", "red"], "اقتراح": ["bulb", "blue"], "تحسين": ["wand", "gold"], "سؤال": ["help", "violet"] };
const kindIc = (k) => { const [i, c] = KINDS[k] || ["message", "gray"]; return `<div class="kind-ic" style="background:var(--${c}-soft);color:var(--${c === "gray" ? "muted" : c === "gold" ? "gold-ink" : c})">${ic(i)}</div>`; };
let fbData = null, fbFilter = "open", fbOpen = null;

views.feedback = (v) => {
  v.innerHTML = head("الملاحظات الفنية", "قناة بينك وبين صديقك لإرسال الأخطاء والاقتراحات، تُحفظ في GitHub وتصل للطرف الآخر داخل البرنامج") + empty("refresh", "جارٍ التحميل…");
  loadFeedback(v);
};

async function loadFeedback(v) {
  try { fbData = await api("/api/feedback"); } catch (e) { v.innerHTML = errView(e, "feedback"); return; }
  const d = fbData;
  d.outbox = d.outbox || []; d.threads = d.threads || []; d.unread = d.unread || {};
  if (!d.hasToken) { v.innerHTML = head("الملاحظات الفنية", "قناة بينك وبين صديقك لإرسال الأخطاء والاقتراحات") + fbConnectCard(d); bindConnect(v); return; }
  const threads = d.threads.filter((t) => fbFilter === "all" || t.state === fbFilter);
  const openCount = d.threads.filter((t) => t.state === "open").length;
  v.innerHTML = head("الملاحظات الفنية", `متصل كـ <b dir="ltr">@${esc(d.login)}</b> · المستودع <a data-url="https://github.com/${esc(d.repo)}" dir="ltr">${esc(d.repo)}</a>`,
    `<button class="btn" id="fb-copy" title="انسخ الملاحظات المفتوحة لإرسالها إلى Claude">${ic("copy")}نسخ للإصلاح</button><button class="btn" id="fb-refresh">${ic("refresh")}تحديث</button>`) + `
  <div class="grid split">
    <div class="card">${cardHead("send", "ملاحظة جديدة")}
      <div class="seg" id="fb-kind">${Object.keys(KINDS).map((k, i) => `<button class="${i === 0 ? "on" : ""}" data-k="${k}">${ic(KINDS[k][0])}${k}</button>`).join("")}</div>
      <label class="f">العنوان</label><input id="fb-title" class="in" maxlength="120" placeholder="مثال: البحث لا يجد ملفات PowerPoint">
      <label class="f">التفاصيل</label><textarea id="fb-body" class="in" placeholder="ماذا حدث؟ ماذا كنت تتوقع؟ وما الخطوات التي أدت لذلك؟"></textarea>
      <label class="f">الأولوية</label>
      <div class="seg" id="fb-pri"><button data-p="عادية" class="on">عادية</button><button data-p="مهمة">مهمة</button><button data-p="عاجلة">عاجلة</button></div>
      <label class="toggle"><span class="t"><b>إرفاق معلومات تقنية</b><span>الإصدار والنظام وآخر سطور السجل (بدون كلمات مرور)</span></span>
        <span class="switch"><input type="checkbox" id="fb-diag" checked><i></i></span></label>
      <div class="row" style="margin-top:8px"><button class="btn primary" id="fb-send">${ic("send")}إرسال</button><span class="err" id="fb-err"></span></div>
      <div class="hint">بدون إنترنت؟ لا مشكلة، تُحفظ الملاحظة وتُرسل تلقائياً عند الاتصال.</div>
    </div>
    <div>
      ${d.outbox.length ? `<div class="card" style="margin-bottom:16px">${cardHead("wifi-off", "بانتظار الإرسال", `<button class="btn sm" id="fb-retry">${ic("refresh")}إعادة المحاولة</button>`)}<div class="list">
        ${d.outbox.map((o) => `<div class="item">${kindIc(o.kind)}<div class="body"><div class="title">${esc(o.title)}</div>
          <div class="meta">${o.status === "error" ? `<span class="pill red">${esc(o.error)}</span>` : `<span class="pill amber">${ic("clock")}سيُرسل عند الاتصال</span>`}${SEP}${esc(ago(o.created))}</div></div>
          <div class="actions"><button class="btn sm ghost" data-discard="${esc(o.localId)}" title="حذف">${ic("trash")}</button></div></div>`).join("")}</div></div>` : ""}
      <div class="row" style="margin-bottom:12px"><div class="seg" id="fb-filter">
        <button data-f="open" class="${fbFilter === "open" ? "on" : ""}">قيد المتابعة <span class="muted">${openCount}</span></button>
        <button data-f="closed" class="${fbFilter === "closed" ? "on" : ""}">تم حلها <span class="muted">${d.threads.length - openCount}</span></button>
        <button data-f="all" class="${fbFilter === "all" ? "on" : ""}">الكل</button></div><span class="spacer"></span>
        <span class="res-info">${d.lastError ? esc(d.lastError) : d.lastFetch ? "آخر تحديث " + ago(d.lastFetch) : ""}</span></div>
      <div id="fb-threads">${threads.map((t) => threadCard(t, d)).join("") || `<div class="card">${empty("message", fbFilter === "open" ? "لا توجد ملاحظات مفتوحة" : "لا توجد ملاحظات هنا")}</div>`}</div>
    </div>
  </div>`;
  bindFeedback(v);
  if (fbOpen) openThread(fbOpen);
}

function avatar(login, url) {
  return `<div class="avatar">${url ? `<img src="${esc(url)}&s=68" onerror="this.remove()" alt="">` : ""}<span>${esc((login || "?").slice(0, 1).toUpperCase())}</span></div>`;
}

function threadCard(t, d) {
  const unread = d.unread && d.unread[t.number];
  return `<div class="thread ${unread ? "unread" : ""}" id="th-${t.number}">
    <div class="thread-head" data-th="${t.number}">${kindIc(t.kind)}
      <div class="body" style="flex:1;min-width:0"><div class="title">${unread ? '<span class="newdot"></span>' : ""}${esc(t.title)}</div>
        <div class="meta"><span dir="ltr">#${t.number}</span>${SEP}<span dir="ltr">@${esc(t.author)}</span>${SEP}${esc(ago(t.updated))}${t.comments ? SEP + ic("reply") + t.comments : ""}</div></div>
      ${t.state === "open" ? `<span class="pill blue">قيد المتابعة</span>` : `<span class="pill green">${ic("check")}تم الحل</span>`}
    </div><div class="convo hide" id="cv-${t.number}"></div></div>`;
}

async function openThread(n) {
  const box = $("#cv-" + n);
  if (!box) return;
  fbOpen = n;
  const t = fbData.threads.find((x) => x.number === n);
  box.classList.remove("hide");
  box.innerHTML = empty("refresh", "جارٍ تحميل المحادثة…");
  let cs = [];
  try { cs = (await api("/api/feedback/thread?n=" + n)).comments || []; fbData = await api("/api/feedback"); fbData.threads = fbData.threads || []; } catch (e) { box.innerHTML = errView(e); return; }
  $("#th-" + n)?.classList.remove("unread");
  const me = fbData.login;
  const bubble = (who, av, when, body) => `<div class="bubble ${who === me ? "me" : ""}">${avatar(who, av)}<div class="bb"><div class="who" dir="auto">@${esc(who)} · ${esc(ago(when))}</div>${md(body)}</div></div>`;
  box.innerHTML = bubble(t.author, t.avatar, t.created, t.body) + cs.map((c) => bubble(c.author, c.avatar, c.created, c.body)).join("") + `
    <textarea class="in" id="rp-${n}" style="min-height:80px" placeholder="اكتب رداً…"></textarea>
    <div class="row wrap" style="margin-top:10px"><button class="btn primary sm" data-reply="${n}">${ic("reply")}إرسال الرد</button>
      ${t.state === "open" ? `<button class="btn sm" data-state="closed" data-n="${n}">${ic("check")}تم الحل</button>` : `<button class="btn sm" data-state="open" data-n="${n}">${ic("refresh")}إعادة فتح</button>`}
      <span class="spacer"></span><button class="btn sm ghost" data-url="${esc(t.url)}">${ic("github")}فتح في GitHub</button></div>`;
  refresh();
}

function bindFeedback(v) {
  let kind = "خطأ", pri = "عادية";
  $$("#fb-kind button", v).forEach((b) => b.addEventListener("click", () => { kind = b.dataset.k; $$("#fb-kind button", v).forEach((x) => x.classList.toggle("on", x === b)); }));
  $$("#fb-pri button", v).forEach((b) => b.addEventListener("click", () => { pri = b.dataset.p; $$("#fb-pri button", v).forEach((x) => x.classList.toggle("on", x === b)); }));
  $$("#fb-filter button", v).forEach((b) => b.addEventListener("click", () => { fbFilter = b.dataset.f; loadFeedback(v); }));
  $("#fb-send").addEventListener("click", async () => {
    $("#fb-err").textContent = "";
    try {
      await api("/api/feedback/send", { kind, priority: pri, title: $("#fb-title").value, body: $("#fb-body").value, diag: $("#fb-diag").checked });
      toast("تم حفظ الملاحظة وجارٍ إرسالها", "send");
      setTimeout(() => loadFeedback(v), 2500);
      $("#fb-title").value = ""; $("#fb-body").value = "";
    } catch (e) { $("#fb-err").textContent = e.message; }
  });
  $("#fb-refresh").addEventListener("click", async () => {
    try { await api("/api/feedback/refresh", {}); toast("تم التحديث"); } catch (e) { toast(e.message, "alert"); }
    loadFeedback(v);
  });
  $("#fb-retry")?.addEventListener("click", async () => { await api("/api/feedback/retry", {}); loadFeedback(v); });
  $("#fb-copy").addEventListener("click", async () => {
    const r = await api("/api/feedback/export");
    try { await navigator.clipboard.writeText(r.text); toast("تم النسخ. الصقه في محادثة Claude ليقوم بالإصلاحات", "copy", 5000); }
    catch (e) { modal(`<h2>انسخ النص التالي</h2><textarea class="in" style="min-height:300px;margin-top:12px">${esc(r.text)}</textarea><div class="row" style="margin-top:12px"><span class="spacer"></span><button class="btn" data-close>إغلاق</button></div>`); }
  });
  v.onclick = async (e) => {
    const th = e.target.closest("[data-th]");
    if (th) {
      const n = +th.dataset.th, box = $("#cv-" + n);
      if (!box.classList.contains("hide")) { box.classList.add("hide"); fbOpen = null; } else openThread(n);
      return;
    }
    const rp = e.target.closest("[data-reply]");
    if (rp) {
      const n = +rp.dataset.reply;
      try { await api("/api/feedback/reply", { n, body: $("#rp-" + n).value }); toast("تم إرسال الرد", "reply"); fbData = await api("/api/feedback"); openThread(n); }
      catch (err) { toast(err.message, "alert"); }
      return;
    }
    const stb = e.target.closest("[data-state]");
    if (stb) {
      try { await api("/api/feedback/state", { n: +stb.dataset.n, state: stb.dataset.state }); toast(stb.dataset.state === "closed" ? "تم وضع علامة «تم الحل»" : "أُعيد فتح الملاحظة"); loadFeedback(v); }
      catch (err) { toast(err.message, "alert"); }
      return;
    }
    const ds = e.target.closest("[data-discard]");
    if (ds) { await api("/api/feedback/discard", { localId: ds.dataset.discard }); loadFeedback(v); }
  };
}

function fbConnectCard(d) {
  return `<div class="grid g2" style="align-items:start"><div class="card">${cardHead("github", "ربط حساب GitHub")}
    <p class="muted small">يتم تخزين الملاحظات في قسم Issues في مستودع المشروع، فتصل إليك وإلى صديقك أينما كنتما. هذا الإعداد يتم مرة واحدة.</p>
    <ol class="steps">
      <li>سجّل الدخول إلى GitHub (أو أنشئ حساباً مجانياً).</li>
      <li><a data-url="https://github.com/settings/tokens/new?scopes=public_repo&description=UniHub%20feedback">اضغط هنا لإنشاء مفتاح</a>، ثم انزل للأسفل واضغط <b>Generate token</b>.</li>
      <li>انسخ المفتاح (يبدأ بـ <code dir="ltr">ghp_</code>) والصقه هنا.</li>
    </ol>
    <label class="f">مفتاح GitHub</label><input id="gh-token" class="in" dir="ltr" placeholder="ghp_…">
    <label class="f">المستودع</label><input id="gh-repo" class="in" dir="ltr" placeholder="username/unihub" value="${esc(d.repo || "")}">
    <div class="hint row">${ic("shield")}<span>المفتاح يُشفَّر على جهازك ولا يُرسل إلا إلى GitHub.</span></div>
    <div class="row" style="margin-top:14px"><button class="btn primary" id="gh-go">${ic("link")}ربط</button><span class="err" id="gh-err"></span></div>
  </div>
  <div class="card">${cardHead("info", "كيف تعمل؟")}
    <ul class="steps">
      <li>صديقك يكتب ملاحظة (خطأ، اقتراح، تحسين) من هذه الصفحة.</li>
      <li>تصلك داخل البرنامج مع تنبيه ويندوز، ويمكنكما التحاور حولها.</li>
      <li>اضغط «نسخ للإصلاح» وأرسلها إلى Claude، أو اطلب منه قراءتها مباشرة من GitHub.</li>
      <li>بعد نشر الإصلاح كإصدار جديد، يتحدث البرنامج عند كليكما تلقائياً.</li>
    </ul></div></div>`;
}

function bindConnect(v) {
  $("#gh-go").addEventListener("click", async () => {
    $("#gh-err").textContent = "";
    $("#gh-go").disabled = true;
    try {
      const r = await api("/api/feedback/connect", { token: $("#gh-token").value, repo: $("#gh-repo").value });
      toast(`تم الربط كـ @${r.login}`, "github");
      views.feedback(v);
    } catch (e) { $("#gh-err").textContent = e.message; }
    $("#gh-go").disabled = false;
  });
}


/* ================= links ================= */
const LINK_KINDS = {
  portal: ["idcard", "gold", "بوابة الطالب"],
  site: ["globe", "green", "موقع"],
  social: ["users", "blue", "صفحة تواصل"],
  mail: ["mail", "violet", "بريد"],
  other: ["link", "gray", "رابط آخر"],
};
function linkIc(kind, size = "") {
  const [i, c] = LINK_KINDS[kind] || LINK_KINDS.other;
  const fg = c === "gray" ? "var(--muted)" : c === "gold" ? "var(--accent-ink)" : `var(--${c})`;
  const bg = c === "gray" ? "var(--surface-2)" : `var(--${c}-soft)`;
  return `<div class="kind-ic" style="background:${bg};color:${fg}">${ic(i, size)}</div>`;
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return u; } };
const qlink = (l) => `<a class="qlink" data-url="${esc(l.url)}" title="${esc(l.url)}">${linkIc(l.kind)}<div><b dir="auto">${esc(l.title)}</b><small>${esc(hostOf(l.url))}</small></div></a>`;

function guessKind(raw) {
  let u;
  try { u = new URL(/:\/\//.test(raw) ? raw : "https://" + raw); } catch (e) { return "other"; }
  const h = u.hostname.toLowerCase(), p = u.pathname.toLowerCase();
  if (/(facebook|fb|instagram|twitter|youtube|linkedin|tiktok|telegram)\.|^x\.com$|^t\.me$/.test(h)) return "social";
  if (/^(mail|outlook)\./.test(h) || p.includes("/mail")) return "mail";
  if (h.includes("portal") || /portal|student|login/.test(p) || /^(sis|my)\./.test(h)) return "portal";
  return "site";
}

let navLinksKey = null;
function renderNavLinks() {
  const links = S.links || [];
  const key = JSON.stringify(links);
  if (key === navLinksKey) return;
  navLinksKey = key;
  $("#nav-links").innerHTML = links.map((l) => {
    const [i] = LINK_KINDS[l.kind] || LINK_KINDS.other;
    return `<a class="ext-link" data-url="${esc(l.url)}" title="${esc(l.url)}">${ic(i)}<span dir="auto">${esc(l.title)}</span><svg class="icon go"><use href="#i-external"/></svg></a>`;
  }).join("") || `<a class="muted-link" data-go="links">${ic("plus")}<span>أضف روابط جامعتك</span></a>`;
}

// Suggests the university's main website from the Moodle address (moodle.uni.edu → uni.edu).
function linkSuggestions(have) {
  const out = [];
  const known = new Set(have.map((l) => hostOf(l.url) + new URL(l.url).pathname.replace(/\/$/, "")));
  const add = (title, url, kind) => { try { const u = new URL(url); if (!known.has(hostOf(url) + u.pathname.replace(/\/$/, ""))) out.push({ title, url, kind }); } catch (e) {} };
  if (S.moodleUrl) {
    try {
      const h = new URL(S.moodleUrl).hostname;
      const parts = h.split(".");
      if (parts.length > 2 && /^(moodle|lms|elearning|e-learning|learn|el|online|courses|vle|cms|eclass|portal)\d*$/i.test(parts[0])) {
        add("موقع الجامعة", "https://" + parts.slice(1).join("."), "site");
      }
    } catch (e) {}
  }
  return out;
}

views.links = (v) => {
  let links = (S.links || []).map((l) => ({ ...l }));
  let editing = -1;
  const draw = () => {
    const sugg = linkSuggestions(links);
    v.innerHTML = head("روابطي", "روابطك الخاصة بجامعتك: بوابة الطالب، صفحات الجامعة، والمواقع التي تزورها كثيراً. تظهر في الشريط الجانبي وفي الرئيسية، وهي خاصة بجهازك فقط.") + `
    <div class="grid split">
      <div class="card">${cardHead(editing >= 0 ? "pencil" : "plus", editing >= 0 ? "تعديل الرابط" : "إضافة رابط")}
        <label class="f" style="margin-top:0">الرابط</label>
        <input id="l-url" class="in" dir="ltr" placeholder="https://..." value="${editing >= 0 ? esc(links[editing].url) : ""}">
        <label class="f">الاسم الظاهر</label>
        <input id="l-title" class="in" maxlength="60" placeholder="مثال: بوابة الطالب" value="${editing >= 0 ? esc(links[editing].title) : ""}">
        <label class="f">النوع</label>
        <div class="seg wrap" id="l-kind">${Object.entries(LINK_KINDS).map(([k, [i, , t]]) => `<button data-k="${k}">${ic(i)}${t}</button>`).join("")}</div>
        <div class="row" style="margin-top:16px"><button class="btn primary" id="l-save">${ic(editing >= 0 ? "check" : "plus")}${editing >= 0 ? "حفظ التعديل" : "إضافة"}</button>
          ${editing >= 0 ? `<button class="btn ghost" id="l-cancel">إلغاء</button>` : ""}<span class="err" id="l-err"></span></div>
        <div class="hint row" style="margin-top:14px;align-items:flex-start">${ic("lock")}<span>الصفحات التي تحتاج تسجيل دخول (مثل بوابة الطالب) تُفتح في متصفحك، ويمكنك جعل المتصفح يحفظ كلمة المرور. البرنامج لا يطلب كلمات المرور هذه ولا يخزنها.</span></div>
      </div>
      <div>
        <div class="card">${cardHead("link", `روابطك <span class="pill gray">${links.length}</span>`)}
          <div class="list">${links.map((l, i) => `<div class="item">${linkIc(l.kind)}
            <div class="body"><div class="title" dir="auto">${esc(l.title)}</div><div class="meta"><span dir="ltr">${esc(l.url)}</span></div></div>
            <div class="actions">
              <button class="btn sm ghost sq" data-mv="${i}" data-d="-1" title="لأعلى" ${i === 0 ? "disabled" : ""}>${ic("arrow-up")}</button>
              <button class="btn sm ghost sq" data-mv="${i}" data-d="1" title="لأسفل" ${i === links.length - 1 ? "disabled" : ""}>${ic("arrow-down")}</button>
              <button class="btn sm ghost sq" data-ed="${i}" title="تعديل">${ic("pencil")}</button>
              <button class="btn sm ghost sq" data-del="${i}" title="حذف">${ic("trash")}</button>
              <button class="btn sm" data-url="${esc(l.url)}">${ic("external")}فتح</button>
            </div></div>`).join("") || empty("link", "لا توجد روابط بعد. أضف أول رابط من النموذج")}</div></div>
        ${sugg.length ? `<div class="card" style="margin-top:16px">${cardHead("sparkles", "اقتراحات من رابط المودل")}<div class="list">
          ${sugg.map((l, i) => `<div class="item">${linkIc(l.kind)}<div class="body"><div class="title">${esc(l.title)}</div><div class="meta"><span dir="ltr">${esc(l.url)}</span></div></div>
            <div class="actions"><button class="btn sm" data-sg="${i}">${ic("plus")}إضافة</button></div></div>`).join("")}</div>
          <p class="hint">تأكد أن الرابط المقترح يفتح موقع جامعتك قبل إضافته.</p></div>` : ""}
      </div>
    </div>`;

    let kind = editing >= 0 ? links[editing].kind : "site";
    let kindTouched = editing >= 0;
    const setKind = (k) => { kind = k; $$("#l-kind button", v).forEach((b) => b.classList.toggle("on", b.dataset.k === k)); };
    setKind(kind);
    $$("#l-kind button", v).forEach((b) => b.addEventListener("click", () => { kindTouched = true; setKind(b.dataset.k); }));
    $("#l-url", v).addEventListener("input", (e) => { if (!kindTouched) setKind(guessKind(e.target.value.trim())); });
    $("#l-cancel", v)?.addEventListener("click", () => { editing = -1; draw(); });
    $("#l-save", v).addEventListener("click", async () => {
      const url = $("#l-url", v).value.trim();
      if (!url) { $("#l-err", v).textContent = "اكتب الرابط"; return; }
      const item = { url, title: $("#l-title", v).value.trim(), kind };
      const next = links.map((l) => ({ ...l }));
      if (editing >= 0) next[editing] = item; else next.push(item);
      if (await save(next)) { editing = -1; draw(); toast("تم حفظ الرابط", "link"); }
      else $("#l-err", v).textContent = save.err;
    });
    v.onclick = async (e) => {
      const b = e.target.closest("[data-mv],[data-ed],[data-del],[data-sg]");
      if (!b || b.disabled) return;
      const next = links.map((l) => ({ ...l }));
      if (b.dataset.mv !== undefined) {
        const i = +b.dataset.mv, j = i + +b.dataset.d;
        [next[i], next[j]] = [next[j], next[i]];
      } else if (b.dataset.ed !== undefined) { editing = +b.dataset.ed; draw(); return; }
      else if (b.dataset.del !== undefined) {
        if (!confirm(`حذف «${links[+b.dataset.del].title}»؟`)) return;
        next.splice(+b.dataset.del, 1);
        if (editing === +b.dataset.del) editing = -1;
      } else if (b.dataset.sg !== undefined) next.push(sugg[+b.dataset.sg]);
      if (await save(next)) draw(); else toast(save.err, "alert");
    };
  };
  const save = async (next) => {
    try {
      await api("/api/settings", { links: next });
      await refresh();
      links = (S.links || []).map((l) => ({ ...l }));
      return true;
    } catch (e) { save.err = e.message; return false; }
  };
  draw();
};

/* ================= settings ================= */
const toggle = (id, title, sub, on) => `<label class="toggle"><span class="t"><b>${title}</b><span>${sub}</span></span><span class="switch"><input type="checkbox" id="${id}" ${on ? "checked" : ""}><i></i></span></label>`;

views.settings = (v) => {
  const extra = [...(S.extraDirs || [])];
  const hidden = new Set(S.hidden || []);
  const u = S.update;
  const theme = localStorage.getItem("uh-theme") || S.theme || "auto";
  const look = lookPref();
  const darkNow = H.dataset.theme === "dark" || (H.dataset.theme !== "light" && mq.matches);
  for (const f of FONTS) loadFont(f, "أبجد هوز حطي 123"); // tiny previews: only these letters
  const perf = perfPref();
  const lite = H.classList.contains("perf-lite");
  const initials = (S.fullName || "؟").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join(" ");
  const seg = (id, cur, opts) => `<div class="seg full" id="${id}">${opts.map(([k, t, i]) => `<button data-k="${k}" class="${cur === k ? "on" : ""}">${i ? ic(i) : ""}${t}</button>`).join("")}</div>`;
  const updState = u.installing ? `<span class="pill blue">${ic("download")}جارٍ التحديث ${u.progress || 0}%</span>`
    : u.available ? `<span class="pill gold">${ic("sparkles")}يتوفر ${esc(u.available.version)}</span>`
    : u.error ? `<span class="pill red" title="${esc(u.error)}">${ic("alert")}تعذّر التحديث</span>`
    : u.lastCheck ? `<span class="pill green">${ic("check")}أحدث إصدار</span>` : `<span class="pill gray">لم يُفحص بعد</span>`;
  const shownCourses = (S.courses || []).length - (S.courses || []).filter((c) => hidden.has(c.id)).length;

  v.innerHTML = head("الإعدادات", "كل تغيير يُحفظ مباشرة") + `
  <div class="bento">
    <section class="tile t-account span-7">
      <div class="acc">
        <div class="avatar">${esc(initials)}</div>
        <div class="grow"><div class="eyebrow">${S.linked ? "حساب المودل" : "غير مربوط"}</div>
          <h3>${S.linked ? esc(S.fullName) : "اربط حسابك لتبدأ المزامنة"}</h3>
          ${S.linked ? `<div class="site" dir="ltr">${esc(S.moodleUrl.replace(/^https?:\/\//, ""))}</div>` : ""}</div>
      </div>
      <div class="acc-stats">
        <div><b>${(S.courses || []).length}</b><span>مادة</span></div>
        <div><b>${S.index.text.toLocaleString("en")}</b><span>ملف قابل للبحث</span></div>
        <div><b>${S.lastSync ? ago(S.lastSync) : "—"}</b><span>آخر مزامنة</span></div>
      </div>
      <div class="row wrap"><button class="btn light" id="relink">${ic("link")}${S.linked ? "تغيير الحساب" : "ربط الحساب"}</button>
        ${S.linked ? `<button class="btn on-dark-ghost" id="logout">فصل الحساب</button>` : ""}
        ${S.linked && S.savedPass ? `<button class="btn on-dark-ghost" id="forgetpass">${ic("lock")}حذف كلمة المرور المحفوظة</button>` : ""}</div>
      ${S.linked ? `<div class="hint row" style="margin-top:10px;color:inherit;opacity:.8">${ic("lock")}<span>${S.tokenLogin ? "الدخول بمفتاح: لا يُجدَّد تلقائياً عند انتهائه." : S.savedPass ? "تجديد الدخول التلقائي مفعّل (كلمة المرور محفوظة مشفّرة على هذا الجهاز)." : "كلمة المرور غير محفوظة: عند انتهاء مفتاح المودل ستحتاج تسجيل الدخول من جديد."}</span></div>` : ""}
    </section>

    <section class="tile span-5">
      ${cardHead("sparkles", "التحديثات", updState)}
      <div class="ver"><span>الإصدار</span><b dir="ltr">${esc(S.version)}</b><small>${u.lastCheck ? "آخر فحص " + ago(u.lastCheck) : ""}</small></div>
      ${toggle("s-autoupd", "التحديث التلقائي", S.platform === "android" ? "ينزّل التحديث ويتحقق منه، ثم تثبّته بضغطة" : "يثبّت التحديثات بهدوء ويحفظ بياناتك قبلها", S.autoUpdate)}
      <div class="row wrap" style="margin-top:12px"><button class="btn" id="s-check">${ic("refresh")}البحث عن تحديث</button><button class="btn ghost" id="s-status">${ic("gauge")}حالة البرنامج</button>
        ${u.available ? `<button class="btn gold" id="s-upd">${ic("download")}تحديث إلى ${esc(u.available.version)}</button>` : ""}</div>
    </section>

    <section class="tile span-12 t-look">
      ${cardHead("sun", "الثيم والخط", `<button class="btn sm ghost" id="s-look-reset">${ic("refresh")}الشكل الافتراضي</button>`)}
      <div class="look-top">
        <div><div class="look-label">الوضع</div>${seg("s-theme", theme, [["light", "فاتح", "sun"], ["auto", "تلقائي", "monitor"], ["dark", "داكن", "moon"]])}</div>
        <div><div class="look-label">حجم الخط</div>${seg("s-scale", String(look.scale), [["90", "صغير"], ["100", "عادي"], ["110", "كبير"], ["120", "أكبر"], ["135", "كبير جداً"]])}</div>
        <div><div class="look-label">تباعد الأسطر</div>${seg("s-lh", look.lh, [["compact", "متقارب"], ["", "عادي"], ["relaxed", "مريح"]])}</div>
      </div>
      <div class="look-label">الألوان</div>
      <div class="swatches" id="s-pal">${PALETTES.map((p) => {
        const dk = p.dark || darkNow;
        const c = p.k ? paletteVars(p, dk) : dk ? { "--bg": "#0a1020", "--surface": "#121a2e", "--accent": "#38c5e3", "--side": "#0d1426", "--line": "#222d47", "--ink": "#eaf0fb" }
          : { "--bg": "#f3f6fb", "--surface": "#ffffff", "--accent": "#0891b2", "--side": "#ffffff", "--line": "#e3e9f2", "--ink": "#0f1b33" };
        const g = (k) => c[k];
        return `<button class="swatch ${look.palette === p.k ? "on" : ""}" data-pal="${p.k}" title="${esc(p.d || p.t)}">
          <span class="sw-prev" style="background:${g("--bg")}"><i style="background:${g("--side")}"></i>
            <span class="sw-card" style="background:${g("--surface")};border-color:${g("--line")}"><b style="background:${g("--accent")}"></b><u style="background:${g("--ink")}"></u><u style="background:${g("--line")}"></u></span></span>
          <span class="sw-name">${esc(p.t)}${p.dark ? `<small>داكن</small>` : ""}</span>${look.palette === p.k ? `<span class="sw-check">${ic("check")}</span>` : ""}</button>`;
      }).join("")}</div>
      <div class="look-label">الخط</div>
      <div class="fonts" id="s-font">${FONTS.map((f) => `<button class="font-opt ${look.font === f.k ? "on" : ""}" data-font="${f.k}">
          <span class="fo-sample" style="font-family:${esc(fontFamily(f))}">أبجد هوز حطي 123</span>
          <span class="fo-name">${esc(f.t)}${f.g ? `<small>${ic("download")}من الإنترنت</small>` : ""}</span></button>`).join("")}</div>
      <p class="hint">الخطوط المعلَّمة «من الإنترنت» تُنزَّل مرة واحدة عند اختيارها، وإن لم يتوفر الإنترنت يُستخدم خط النظام.</p>
    </section>

    <section class="tile span-6">
      ${cardHead("gauge", "الأداء والحركة", lite ? `<span class="pill gold">الوضع الخفيف يعمل</span>` : "")}
      ${seg("s-perf", perf, [["auto", "تلقائي"], ["full", "كامل"], ["lite", "خفيف"]])}
      <p class="hint">${perf === "auto" ? "يكتشف البرنامج الأجهزة الضعيفة ويخفف المؤثرات وحده." : perf === "lite" ? "مؤثرات أقل وحركة أسرع، مناسب للأجهزة والهواتف الضعيفة." : "كل المؤثرات والحركات، للأجهزة القوية."}</p>
    </section>

    <section class="tile span-6">
      ${cardHead("video", "فيديوهات المحاضرات")}
      ${seg("s-videos", S.videos, [["auto", "تلقائي"], ["manual", "يدوي"], ["off", "إيقاف"]])}
      ${S.ytSupported ? `<div class="look-label" style="margin-top:12px">جودة يوتيوب وVimeo وZoom</div>${seg("s-vq", S.videoQuality || "720", [["360", "360 خفيفة"], ["720", "720 واضحة"], ["1080", "1080 عالية"]])}` : ""}
      <p class="hint">${S.videos === "auto" ? "تنزل الفيديوهات الجديدة وحدها بعد الملفات." : S.videos === "manual" ? "تظهر في صفحة الفيديوهات وتنزّلها متى شئت." : "لا يبحث البرنامج عن الفيديوهات."}
        <a data-go="videos">صفحة الفيديوهات</a></p>
    </section>

    <section class="tile span-6">
      ${cardHead("refresh", "المزامنة والتنبيهات")}
      <div class="row"><label class="f grow" style="margin:0">تحقق من المودل كل</label>
        <select id="s-min" class="in" style="width:auto">${[10, 15, 20, 30, 60, 120].map((m) => `<option value="${m}" ${m === S.syncMinutes ? "selected" : ""}>${m} دقيقة</option>`).join("")}</select></div>
      <div style="margin-top:8px">
      ${toggle("s-toast", S.isWindows ? "تنبيهات ويندوز" : "التنبيهات", "ملفات جديدة، إشعارات، مواعيد قريبة، ملاحظات", S.toasts)}
      ${S.isWindows ? toggle("s-auto", "التشغيل مع ويندوز", "يعمل في الخلفية لتصلك التنبيهات دائماً", S.autostart) : ""}</div>
    </section>

    <section class="tile span-6">
      ${cardHead("book", "المواد المعروضة", `<span class="pill gray">${shownCourses} من ${(S.courses || []).length}</span>`)}
      <p class="hint" style="margin-top:0">أوقف المواد القديمة التي لا تريد تنزيل ملفاتها.</p>
      <div class="course-toggles">${(S.courses || []).map((c) => `<label class="toggle"><span class="t"><b>${esc(c.name)}</b></span><span class="switch"><input type="checkbox" class="s-course" value="${c.id}" ${hidden.has(c.id) ? "" : "checked"}><i></i></span></label>`).join("") || '<div class="muted">لا توجد مواد بعد</div>'}</div>
    </section>

    <section class="tile span-6 desk-only">
      ${cardHead("folder", "مجلد الجامعة المرتب")}
      <p class="hint" style="margin-top:0">هنا تنزل ملفات المودل: مجلد لكل مادة، وبداخله محاضرات وفيديوهات وواجبات وامتحانات.</p>
      <div class="row"><input id="s-root" class="in grow" dir="ltr" value="${esc(S.rootDir)}">${S.isWindows ? `<button class="btn sq" id="s-pick" title="اختيار">${ic("folder")}</button>` : ""}</div>
      <div class="row" style="margin-top:10px"><button class="btn ghost" data-reveal="${esc(S.rootDir)}">${ic("external")}فتح المجلد</button></div>
    </section>

    <section class="tile span-6 desk-only">
      ${cardHead("search", "مجلدات إضافية للبحث")}
      <p class="hint" style="margin-top:0">أضف مجلداتك القديمة ليشملها البحث. لن يُعدَّل أي شيء فيها.</p>
      <div id="extra" class="list"></div>
      <div class="row" style="margin-top:10px"><input id="s-add" class="in grow" dir="ltr" placeholder="مسار المجلد">${S.isWindows ? `<button class="btn sq" id="s-addpick" title="اختيار">${ic("folder")}</button>` : ""}<button class="btn" id="s-addbtn">${ic("plus")}إضافة</button></div>
    </section>

    <section class="tile span-8">
      ${cardHead("github", "الملاحظات الفنية والتحديثات من GitHub")}
      <label class="f" style="margin-top:0">المستودع</label>
      <div class="row"><input id="s-repo" class="in grow" dir="ltr" placeholder="username/unihub" value="${esc(S.repo || "")}"><button class="btn" id="s-repo-save">${ic("check")}حفظ</button></div>
      <p class="hint">${S.repoBuiltIn ? "المستودع الأصلي مضمّن في البرنامج، ولا حاجة لتغييره عادةً." : "المستودع الذي تصل منه التحديثات وتُرسل إليه الملاحظات."}</p>
    </section>

    <section class="tile span-4">
      ${cardHead("power", "البرنامج")}
      <dl class="kv"><dt>مثبّت</dt><dd>${S.installed ? "نعم" : "لا"}</dd><dt>الجهاز</dt><dd>${S.platform === "android" ? "أندرويد" : S.isWindows ? "ويندوز" : esc(S.platform || "")}</dd></dl>
      <div class="stack">
        ${S.canInstall && !S.installed ? `<button class="btn primary desk-only" id="s-install">${ic("install")}تثبيت البرنامج</button>` : ""}
        <button class="btn" id="s-rescan">${ic("refresh")}إعادة فحص الملفات</button>
        <button class="btn ghost" id="s-backup">${ic("archive")}نسخة احتياطية الآن</button>
        <button class="btn danger" id="s-quit">${ic("power")}إيقاف البرنامج</button></div>
    </section>
  </div>
  <div class="err" id="s-err" style="margin-top:14px"></div>`;

  // every change is saved right away
  const save = async (patch, msg = "تم الحفظ") => {
    $("#s-err").textContent = "";
    try { await api("/api/settings", patch); toast(msg, "check", 1600); await refresh(); }
    catch (e) { $("#s-err").textContent = e.message; toast(e.message, "alert"); }
  };
  const segPick = (id, fn) => $$(`#${id} button`).forEach((b) => b.addEventListener("click", () => {
    $$(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b)); fn(b.dataset.k);
  }));
  const drawExtra = () => {
    $("#extra").innerHTML = extra.map((d, i) => `<div class="item"><div class="kind-ic" style="background:var(--surface-2)">${ic("folder")}</div><div class="body small" dir="ltr" style="text-align:right">${esc(d)}</div>
      <div class="actions"><button class="btn sm ghost danger" data-rm="${i}" title="إزالة من البحث">${ic("x")}</button></div></div>`).join("") || '<div class="muted small">لا توجد مجلدات إضافية</div>';
    $$("[data-rm]").forEach((b) => b.addEventListener("click", () => { extra.splice(+b.dataset.rm, 1); drawExtra(); save({ extraDirs: extra }, "أُزيل المجلد من البحث"); }));
  };
  drawExtra();
  const addExtra = (p) => {
    p = p.trim();
    if (!p || extra.includes(p)) return;
    extra.push(p); $("#s-add").value = ""; drawExtra();
    save({ extraDirs: extra }, "أُضيف المجلد، وبدأ فحصه").catch(() => {});
  };
  segPick("s-theme", (t) => { applyTheme(t, true); setTimeout(() => views.settings(v), 30); });
  segPick("s-vq", (q) => save({ videoQuality: q }));
  segPick("s-scale", (k) => applyLook({ scale: +k }, true));
  segPick("s-lh", (k) => applyLook({ lh: k }, true));
  $$("#s-pal [data-pal]").forEach((b) => b.addEventListener("click", () => { applyLook({ palette: b.dataset.pal }, true); views.settings(v); }));
  $$("#s-font [data-font]").forEach((b) => b.addEventListener("click", () => { applyLook({ font: b.dataset.font }, true); views.settings(v); }));
  $("#s-look-reset").addEventListener("click", () => { applyLook({ ...LOOK_DEFAULT }, true); views.settings(v); toast("عاد الشكل الافتراضي", "check"); });
  segPick("s-perf", (p) => { applyPerf(p); save({ perf: p }); setTimeout(() => views.settings(v), 50); });
  segPick("s-videos", async (m) => { await save({ videos: m }); if (m !== "off") api("/api/sync", {}).catch(() => {}); views.settings(v); });
  $("#s-min").addEventListener("change", (e) => save({ syncMinutes: +e.target.value }));
  $("#s-toast").addEventListener("change", (e) => save({ toasts: e.target.checked }));
  $("#s-auto")?.addEventListener("change", (e) => save({ autostart: e.target.checked }));
  $("#s-autoupd").addEventListener("change", (e) => save({ autoUpdate: e.target.checked }));
  $$(".s-course").forEach((c) => c.addEventListener("change", () => save({ hidden: $$(".s-course").filter((x) => !x.checked).map((x) => +x.value) })));
  $("#s-root").addEventListener("change", (e) => save({ rootDir: e.target.value }, "تم تغيير المجلد"));
  $("#s-repo-save").addEventListener("click", () => save({ repo: $("#s-repo").value }));
  $("#s-add").addEventListener("keydown", (e) => { if (e.key === "Enter") addExtra($("#s-add").value); });
  $("#s-addbtn").addEventListener("click", () => addExtra($("#s-add").value));
  $("#s-addpick")?.addEventListener("click", async () => { const r = await api("/api/pickfolder", {}); if (r.path) addExtra(r.path); });
  $("#s-pick")?.addEventListener("click", async () => { const r = await api("/api/pickfolder", {}); if (r.path) { $("#s-root").value = r.path; save({ rootDir: r.path }, "تم تغيير المجلد"); } });
  $("#s-install")?.addEventListener("click", async () => {
    try { await api("/api/install", {}); toast("تم التثبيت. يُعاد تشغيل البرنامج من مكانه الجديد…", "install", 6000); waitForServer(); }
    catch (e) { toast(e.message, "alert"); }
  });
  $("#relink").addEventListener("click", () => go("setup"));
  $("#forgetpass")?.addEventListener("click", async () => {
    await api("/api/forgetpass", {});
    toast("حُذفت كلمة المرور المحفوظة", "check-circle");
    await refresh();
    render(true);
  });
  $("#logout")?.addEventListener("click", async () => {
    if (!confirm("فصل حساب المودل؟ ملفاتك المنزّلة ستبقى كما هي.")) return;
    await api("/api/logout", {});
    await refresh();
    go("setup");
  });
  $("#s-status").addEventListener("click", () => go("status"));
  $("#s-check").addEventListener("click", async () => {
    const btn = $("#s-check");
    btn.disabled = true;
    btn.innerHTML = ic("refresh", "spin") + "جارٍ البحث…";
    try { const r = await api("/api/update/check", {}); toast(r.available ? `يتوفر الإصدار ${r.available.version}` : "أنت تستخدم أحدث إصدار", r.available ? "sparkles" : "check-circle"); }
    catch (e) { toast(e.message, "alert"); }
    await refresh(); views.settings(v);
  });
  $("#s-upd")?.addEventListener("click", startUpdate);
  $("#s-backup").addEventListener("click", async () => { await api("/api/backup", {}); toast("تم حفظ نسخة احتياطية من بياناتك", "archive"); });
  $("#s-rescan").addEventListener("click", async () => { await api("/api/rescan", {}); toast("بدأ فحص الملفات", "refresh"); });
  $("#s-quit").addEventListener("click", quitApp);
};

/* ================= import ================= */
views.import = (v) => {
  const names = (S.courses || []).map((c) => c.name);
  v.innerHTML = head("ترتيب مجلد قديم", "انسخ ملفات مادة قديمة إلى الترتيب الجديد. الملفات الأصلية تبقى في مكانها كما هي") + `
  <div class="card" style="max-width:760px">
    <label class="f" style="margin-top:0">المجلد القديم</label>
    <div class="row"><input id="i-src" class="in grow" dir="ltr" placeholder="C:\\Users\\...\\Desktop\\الجامعة\\برمجة 1">${S.isWindows ? `<button class="btn" id="i-pick">${ic("folder")}اختيار</button>` : ""}</div>
    <label class="f">اسم المادة</label>
    <input id="i-course" class="in" list="i-courses" placeholder="اختر من القائمة أو اكتب اسماً جديداً">
    <datalist id="i-courses">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
    <div class="row" style="margin-top:16px"><button class="btn primary" id="i-prev">${ic("search")}معاينة قبل النسخ</button><span class="err" id="i-err"></span></div>
  </div><div id="i-out"></div>`;
  $("#i-pick")?.addEventListener("click", async () => {
    const r = await api("/api/pickfolder", {});
    if (!r.path) return;
    $("#i-src").value = r.path;
    if (!$("#i-course").value) {
      const base = r.path.split(/[\\/]/).pop();
      $("#i-course").value = names.find((n) => n.includes(base) || base.includes(n)) || base;
    }
  });
  $("#i-prev").addEventListener("click", async () => {
    $("#i-err").textContent = "";
    let d;
    try { d = await api("/api/import/preview", { src: $("#i-src").value.trim(), course: $("#i-course").value.trim() }); }
    catch (e) { $("#i-err").textContent = e.message; return; }
    const items = d.items || [], todo = items.filter((i) => !i.skip), groups = {};
    for (const it of items) (groups[it.category] = groups[it.category] || []).push(it);
    $("#i-out").innerHTML = `<div class="card" style="margin-top:20px;max-width:760px">${cardHead("layers", `المعاينة: ${todo.length} ملف سيتم نسخه`, items.length - todo.length ? `<span class="pill gray">${items.length - todo.length} موجود مسبقاً</span>` : "")}
      ${Object.entries(groups).map(([cat, list]) => `<h3>${esc(cat)} <span class="muted">(${list.length})</span></h3>
        <table class="prev">${list.slice(0, 200).map((i) => `<tr><td dir="auto">${esc(i.rel)}</td><td class="muted" dir="auto">${i.skip ? esc(i.reason) : esc(i.dest.slice(S.rootDir.length + 1))}</td></tr>`).join("")}</table>
        ${list.length > 200 ? `<p class="muted">و ${list.length - 200} ملف آخر…</p>` : ""}`).join("")}
      <div class="row" style="margin-top:16px"><button class="btn primary" id="i-run" ${todo.length ? "" : "disabled"}>${ic("copy")}نسخ ${todo.length} ملف</button></div></div>`;
    $("#i-run")?.addEventListener("click", async () => {
      $("#i-run").disabled = true;
      const r = await api("/api/import/run", { items });
      toast(`تم نسخ ${r.copied} ملف`);
      $("#i-out").innerHTML = `<div class="card" style="margin-top:20px;max-width:760px">${cardHead("check-circle", `تم نسخ ${r.copied} ملف`)}
        ${r.errors?.length ? `<p class="err">${r.errors.map(esc).join("<br>")}</p>` : ""}
        <p class="muted">الملفات الأصلية بقيت في مكانها. بعد التأكد يمكنك حذف المجلد القديم بنفسك.</p></div>`;
    });
  });
};

/* ================= responsive layout & sidebar ================= */
const H = document.documentElement;
const mqPhone = matchMedia("(max-width: 760px)"), mqTablet = matchMedia("(max-width: 1100px)");
let sideOpen = false, layoutNow = "";
try { localStorage.removeItem("uh-side"); } catch (e) {}
const layoutMode = () => (mqPhone.matches ? "phone" : mqTablet.matches ? "tablet" : "desktop");
function applyLayout() {
  const m = layoutMode();
  if (m === "desktop") sideOpen = false;
  if (layoutNow && layoutNow !== m) {
    H.classList.add("no-anim");
    requestAnimationFrame(() => requestAnimationFrame(() => H.classList.remove("no-anim")));
  }
  layoutNow = m;
  H.classList.remove("mode-phone", "mode-tablet", "mode-desktop");
  H.classList.add("mode-" + m);
  H.classList.toggle("side-open", sideOpen);
  H.classList.toggle("is-rail", m === "tablet" && !sideOpen);
  $("#menu-btn").setAttribute("aria-expanded", String(sideOpen));
  $("#q").placeholder = m === "phone" ? "ابحث في ملفاتك…" : "ابحث في كل المحاضرات والواجبات والملفات…";
  document.body.style.overflow = sideOpen && m === "phone" ? "hidden" : "";
}
function toggleSide() {
  if (layoutMode() === "desktop") return; // the full sidebar always shows on large screens
  sideOpen = !sideOpen;
  applyLayout();
}
function closeSide() { if (sideOpen) { sideOpen = false; applyLayout(); } }
$("#menu-btn").addEventListener("click", toggleSide);
$("#drawer-close").addEventListener("click", closeSide);
$("#scrim").addEventListener("click", closeSide);
mqPhone.addEventListener("change", applyLayout);
mqTablet.addEventListener("change", applyLayout);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && sideOpen) closeSide();
});
// links and buttons inside the sliding sidebar close it after use
$("#side").addEventListener("click", (e) => { if (layoutMode() !== "desktop" && e.target.closest("nav a, [data-go]")) setTimeout(closeSide, 60); });
// swipe: from the right edge to open the drawer, to the right to close it (phone)
(() => {
  let x0 = 0, y0 = 0, from = "";
  document.addEventListener("touchstart", (e) => {
    if (layoutMode() !== "phone" || e.touches.length !== 1) { from = ""; return; }
    const t = e.touches[0];
    x0 = t.clientX; y0 = t.clientY;
    from = sideOpen ? "open" : x0 > window.innerWidth - 24 && !LB ? "edge" : "";
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!from) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = Math.abs(t.clientY - y0);
    if (from === "open" && dx > 60 && dy < 60) closeSide();
    if (from === "edge" && dx < -50 && dy < 60) { sideOpen = true; applyLayout(); }
    from = "";
  }, { passive: true });
})();
$$("#nav a[data-view]").forEach((a) => { if (!a.title) a.title = a.querySelector("span")?.textContent || ""; });

// bottom tab bar (phone)
const TABS = ["home", "courses", "assignments", "images"];
function markTabs() {
  const v = current === "course" ? "courses" : current;
  $$("#tabbar a").forEach((a) => a.classList.toggle("active", a.dataset.tab === v || (a.dataset.tab === "more" && !TABS.includes(v))));
  $("#qb-cal")?.classList.toggle("on", v === "calendar");
}
$("#tabbar").addEventListener("click", (e) => {
  const a = e.target.closest("a[data-tab]");
  if (!a) return;
  if (a.dataset.tab === "more") { sideOpen = true; applyLayout(); } else go(a.dataset.tab);
});
applyLayout();
requestAnimationFrame(() => requestAnimationFrame(() => H.classList.remove("no-anim")));

/* ================= quick access bar ================= */
async function quitApp() {
  if (!confirm("إيقاف البرنامج؟ لن تصلك تنبيهات حتى تشغّله مرة أخرى.")) return;
  if (S?.platform === "android") { try { await api("/api/quit", {}); } catch (e) {} return; }
  try { await api("/api/quit", {}); } catch (e) {}
  document.body.innerHTML = `<div class="setup" style="margin-top:12vh"><div class="card" style="text-align:center;padding:40px"><img src="icon.svg" style="width:64px"><h2 style="justify-content:center;margin-top:12px">تم إيقاف البرنامج</h2><p class="muted">يمكنك إغلاق هذه الصفحة. لتشغيله مرة أخرى افتح «منظّم الجامعة» من قائمة ابدأ.</p></div></div>`;
}
const initial = (name) => { const w = String(name || "").trim().split(/\s+/)[0] || ""; return [...w][0] || ""; };

function updateQuickbar() {
  const name = S.linked ? (S.fullName || S.username || "حسابي") : "غير مربوط";
  $("#qb-name").textContent = name;
  const ini = S.linked ? initial(S.fullName) : "";
  const av = $("#qb-av");
  if (av.dataset.ini !== ini) { av.dataset.ini = ini; av.innerHTML = ini ? esc(ini) : ic("user"); }
  const b = $("#qb-badge");
  b.textContent = S.newNotif > 9 ? "9+" : S.newNotif || "";
  b.classList.toggle("hide", !S.newNotif);
  $("#qb-account").title = name;
  if (popKind === "notif" && !$("#pop").classList.contains("hide")) drawNotifPop(false);
}

let popKind = null;
function closePop() {
  popKind = null;
  $("#pop").classList.add("hide");
  $$("#quickbar .on").forEach((b) => b.classList.remove("on"));
}
function openPop(kind, btn) {
  if (popKind === kind) { closePop(); return; }
  closePop();
  popKind = kind;
  btn.classList.add("on");
  $("#pop").classList.remove("hide");
  if (kind === "notif") drawNotifPop(true);
  else drawAccountPop();
}
function drawNotifPop(first) {
  const list = (S.notifications || []).slice(0, 7);
  $("#pop").innerHTML = `<div class="pop-head"><span>الإشعارات</span><a class="small" data-pop-go="notifications">عرض الكل</a></div>
    ${list.map((n) => `<div class="pop-notif" ${n.url ? `data-url="${esc(n.url)}" style="cursor:pointer"` : ""}>
      <b>${n.isNew ? '<span class="newdot"></span>' : ""}${esc(n.subject)}</b>
      ${n.text && n.text !== n.subject ? `<span>${esc(n.text.slice(0, 160))}</span>` : ""}<small>${esc(ago(n.time))}</small></div>`).join("")
      || `<div class="empty" style="padding:28px 10px">${ic("bell")}<div>لا توجد إشعارات</div></div>`}`;
  if (first && S.newNotif) api("/api/notifications/seen", {}).then(refresh).catch(() => {});
}
function drawAccountPop() {
  const item = (icon, label, attr, cls = "") => `<button class="pop-item ${cls}" ${attr}>${ic(icon)}<span>${label}</span></button>`;
  $("#pop").innerHTML = (S.linked
    ? `<div class="pop-user"><span class="qb-av">${esc(initial(S.fullName)) || ic("user")}</span><div style="min-width:0"><b dir="auto">${esc(S.fullName)}</b>
        <small dir="auto">${esc(S.siteName || "")}</small><small dir="ltr" style="text-align:right">${esc(S.username || "")}</small></div></div>`
    : `<div class="pop-user"><span class="qb-av">${ic("user")}</span><div><b>غير مربوط بالمودل</b><small>اربط حسابك لتبدأ المزامنة</small></div></div>`) +
    `<div class="pop-sep"></div>
    ${item("gear", "الإعدادات", 'data-pop-go="settings"')}
    ${item("cap", S.linked ? "تغيير حساب المودل" : "ربط حساب المودل", 'data-pop-go="setup"')}
    ${item("link", "روابطي", 'data-pop-go="links"')}
    ${item("images", "صوري", 'data-pop-go="images"')}
    ${item("message", "الملاحظات الفنية", 'data-pop-go="feedback"')}
    <div class="pop-sep"></div>
    <div class="pop-theme" role="radiogroup" aria-label="المظهر"><span>المظهر</span><div class="theme-switch">${[["light", "فاتح", "sun"], ["auto", "تلقائي", "monitor"], ["dark", "داكن", "moon"]].map(([k, t, i]) => `<button data-theme-set="${k}" title="${t}" class="${(localStorage.getItem("uh-theme") || S.theme || "auto") === k ? "on" : ""}">${ic(i)}</button>`).join("")}</div></div>
    <div class="pop-sep"></div>
    ${item("power", "إيقاف البرنامج", 'data-pop-quit', "danger")}`;
}
$("#qb-notif").addEventListener("click", (e) => { e.stopPropagation(); openPop("notif", e.currentTarget); });
$("#qb-account").addEventListener("click", (e) => { e.stopPropagation(); openPop("account", e.currentTarget); });
$("#qb-settings").addEventListener("click", () => { closePop(); go("settings"); });
$("#qb-cal").addEventListener("click", () => { closePop(); go("calendar"); });
$("#pop").addEventListener("click", (e) => {
  const g = e.target.closest("[data-pop-go]");
  if (g) { e.preventDefault(); e.stopPropagation(); closePop(); go(g.dataset.popGo); return; }
  if (e.target.closest("[data-pop-quit]")) { e.stopPropagation(); closePop(); quitApp(); return; }
  if (e.target.closest("[data-url]")) setTimeout(closePop, 50);
});
document.addEventListener("click", (e) => { if (popKind && !e.target.closest("#quickbar")) closePop(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && popKind) closePop(); });

/* ================= images ================= */
let IMG = null;
let imgFilter = "all", imgQuery = "", imgUploadCat = "";
const imgUrl = (it) => `/api/images/raw?p=${encodeURIComponent(it.rel)}&t=${window.API_TOKEN}&v=${it.mtime}`;
async function loadImages() {
  try { IMG = await api("/api/images"); } catch (e) { IMG = IMG || { items: [], categories: [] }; }
  IMG.items = IMG.items || [];
  IMG.categories = IMG.categories || [];
  return IMG;
}

function pinnedCard() {
  const pins = (IMG?.items || []).filter((i) => i.pinned);
  if (!pins.length) return "";
  return `<div class="card" style="margin-bottom:20px">${cardHead("pin", "صور مثبّتة", `<a data-go="images" class="small">كل الصور</a>`)}
    <div class="pinned-strip">${pins.map((it, i) => `<div class="shot" data-pin-open="${i}" title="${esc(it.name)}">
      <img class="thumb" loading="lazy" src="${imgUrl(it)}" alt=""><div class="cap"><b dir="auto">${esc(it.name)}</b><small>${esc(it.category)}</small></div></div>`).join("")}</div></div>`;
}
document.addEventListener("click", (e) => {
  const p = e.target.closest("[data-pin-open]");
  if (p) openLightbox(IMG.items.filter((i) => i.pinned), +p.dataset.pinOpen);
});

async function uploadImages(files, cat) {
  files = [...files].filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|jfif|webp|gif|bmp)$/i.test(f.name));
  if (!files.length) { toast("اختر صوراً (PNG أو JPG أو WEBP…)", "alert"); return; }
  const fd = new FormData();
  fd.append("category", cat || "أخرى");
  for (const f of files) fd.append("file", f, f.name);
  toast(`جارٍ حفظ ${files.length} صورة…`, "upload");
  let r;
  try {
    const res = await fetch("/api/images/upload", { method: "POST", headers: { "X-UniHub-Token": window.API_TOKEN }, body: fd });
    r = await res.json();
    if (!res.ok) throw new Error(r.error || "تعذر الحفظ");
  } catch (e) { toast(e.message, "alert"); return; }
  if (r.errors?.length) toast(r.errors[0], "alert", 6000);
  else toast(`تم حفظ ${r.saved.length} صورة في «${cat || "أخرى"}»`, "check-circle");
  await loadImages();
  if (current === "images") drawImages($("#view"));
}

function stamp() {
  const d = new Date(), z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;
}
document.addEventListener("paste", (e) => {
  if (current !== "images" || ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
  const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  const named = files.map((f, i) => new File([f], `لقطة ${stamp()}${files.length > 1 ? "-" + (i + 1) : ""}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type }));
  uploadImages(named, imgUploadCat);
});

views.images = (v) => {
  v.innerHTML = head("صوري", "كل صور الجامعة في مكان واحد: جدول الامتحانات، الخطة الدراسية، إشعارات الدفع، البطاقات…") + empty("refresh", "جارٍ التحميل…");
  loadImages().then(() => { if (current === "images") drawImages(v); });
};

function drawImages(v) {
  const cats = IMG.categories;
  if (!imgUploadCat) imgUploadCat = imgFilter !== "all" ? imgFilter : cats[0]?.name || "أخرى";
  const q = imgQuery.trim().toLowerCase();
  const list = IMG.items.filter((i) => (imgFilter === "all" || i.category === imgFilter) && (!q || i.name.toLowerCase().includes(q)));
  v.innerHTML = head("صوري", "كل صور الجامعة في مكان واحد: جدول الامتحانات، الخطة الدراسية، إشعارات الدفع، البطاقات…",
    `<button class="btn" data-reveal="${esc(IMG.root)}">${ic("folder")}فتح المجلد</button>`) + `
  <div class="dropzone" id="dz">
    <div class="dz-ic">${ic("upload", "lg")}</div>
    <div class="dz-txt"><b>أضف صورة</b><span><span class="desk-only">اسحبها وأفلتها هنا، أو اختر من جهازك، أو الصق لقطة شاشة بـ <kbd>Ctrl</kbd>+<kbd>V</kbd></span><span class="app-only">اختر صوراً من معرض الهاتف أو التقط صورة جديدة</span></span></div>
    <select class="in" id="up-cat" style="width:auto;min-width:170px">${cats.map((c) => `<option ${c.name === imgUploadCat ? "selected" : ""}>${esc(c.name)}</option>`).join("")}<option value="__new">+ تصنيف جديد…</option></select>
    <button class="btn primary" id="up-btn">${ic("plus")}اختيار صور</button>
    <input type="file" id="up-file" accept="image/*" multiple hidden>
  </div>
  <div class="filters">
    <div class="seg wrap"><button data-cat="all" class="${imgFilter === "all" ? "on" : ""}">الكل <span class="muted">${IMG.items.length}</span></button>
      ${cats.map((c) => `<button data-cat="${esc(c.name)}" class="${imgFilter === c.name ? "on" : ""}">${esc(c.name)} <span class="muted">${c.count}</span></button>`).join("")}</div>
    <span class="spacer"></span>
    <input class="in" id="img-q" placeholder="ابحث في أسماء الصور" value="${esc(imgQuery)}" style="width:220px">
  </div>
  ${list.length ? `<div class="gallery">${list.map((it, i) => `<div class="shot" data-open-img="${i}" title="${esc(it.name)}">
      <img class="thumb" loading="lazy" src="${imgUrl(it)}" alt="">
      ${it.pinned ? `<span class="pin-badge" title="مثبّتة في الرئيسية">${ic("pin")}</span>` : ""}
      <div class="cap"><b dir="auto">${esc(it.name)}</b><small>${esc(it.category)}${SEP}${esc(dateOnly(it.mtime))}</small></div></div>`).join("")}</div>`
    : `<div class="card">${empty("images", IMG.items.length ? "لا توجد صور تطابق البحث" : "لا توجد صور بعد. أضف صورة جدول الامتحانات أو خطتك الدراسية لتجدها هنا دائماً")}</div>`}`;

  const dz = $("#dz", v), file = $("#up-file", v), sel = $("#up-cat", v);
  sel.addEventListener("change", async () => {
    if (sel.value !== "__new") { imgUploadCat = sel.value; return; }
    const name = prompt("اسم التصنيف الجديد (مثال: شهادات، نتائج):");
    if (!name || !name.trim()) { sel.value = imgUploadCat; return; }
    try { const r = await api("/api/images/category", { name }); imgUploadCat = r.name; await loadImages(); drawImages(v); }
    catch (e) { toast(e.message, "alert"); sel.value = imgUploadCat; }
  });
  $("#up-btn", v).addEventListener("click", () => file.click());
  file.addEventListener("change", () => { if (file.files.length) uploadImages(file.files, imgUploadCat); });
  ["dragenter", "dragover"].forEach((t) => v.addEventListener(t, (e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); dz.classList.add("over"); } }));
  ["dragleave", "drop"].forEach((t) => v.addEventListener(t, (e) => { if (t === "dragleave" && v.contains(e.relatedTarget)) return; dz.classList.remove("over"); }));
  v.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); uploadImages(e.dataTransfer.files, imgUploadCat); } });
  $$("[data-cat]", v).forEach((b) => b.addEventListener("click", () => {
    imgFilter = b.dataset.cat;
    if (imgFilter !== "all") imgUploadCat = imgFilter;
    drawImages(v);
  }));
  const qi = $("#img-q", v);
  qi.addEventListener("input", () => { imgQuery = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { drawImages(v); const n = $("#img-q", v); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 180); });
  $$("[data-open-img]", v).forEach((el) => el.addEventListener("click", () => openLightbox(list, +el.dataset.openImg)));
}

/* lightbox */
let LB = null;
function openLightbox(list, i) {
  if (!list.length) return;
  closePop();
  LB = { list, i, zoom: false };
  let el = $("#lightbox");
  if (!el) {
    el = document.createElement("div");
    el.id = "lightbox";
    el.className = "lightbox";
    document.body.appendChild(el);
    el.addEventListener("click", lbClick);
    // swipe between images on touch screens (RTL: swipe toward the right = next)
    let sx = 0, sy = 0;
    el.addEventListener("touchstart", (e) => { if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } else sx = NaN; }, { passive: true });
    el.addEventListener("touchend", (e) => {
      if (!LB || LB.zoom || isNaN(sx)) return;
      const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 60 && Math.abs(dy) < 80) $(`#lightbox [data-lb=${dx > 0 ? "next" : "prev"}]`)?.click();
      else if (dy > 110 && Math.abs(dx) < 60) closeLightbox();
    }, { passive: true });
  }
  el.classList.remove("hide");
  drawLightbox();
}
function closeLightbox() { $("#lightbox")?.classList.add("hide"); LB = null; }
function drawLightbox() {
  const it = LB.list[LB.i], n = LB.list.length;
  $("#lightbox").innerHTML = `<div class="lb-bar">
      <button class="lb-btn" data-lb="close" title="إغلاق (Esc)">${ic("x")}</button>
      <div class="lb-title"><b dir="auto">${esc(it.name)}</b><small>${esc(it.category)} · ${esc(dateOnly(it.mtime))} · <span dir="ltr">${esc(size(it.size))}</span>${n > 1 ? ` · ${LB.i + 1} من ${n}` : ""}</small></div>
      <button class="lb-btn ${LB.zoom ? "on" : ""}" data-lb="zoom" title="تكبير">${ic("zoom")}</button>
      <button class="lb-btn ${it.pinned ? "on" : ""}" data-lb="pin" title="${it.pinned ? "إلغاء التثبيت من الرئيسية" : "تثبيت في الرئيسية"}">${ic("pin")}</button>
      <button class="lb-btn" data-lb="edit" title="إعادة التسمية أو تغيير التصنيف">${ic("pencil")}</button>
      <button class="lb-btn" data-lb="open" title="فتح في عارض الصور">${ic("external")}</button>
      <button class="lb-btn" data-lb="reveal" title="إظهار في المجلد">${ic("folder")}</button>
      <button class="lb-btn danger" data-lb="del" title="حذف (إلى سلة المحذوفات)">${ic("trash")}</button>
    </div>
    <div class="lb-stage ${LB.zoom ? "zoomed" : ""}"><img src="${imgUrl(it)}" alt="" data-lb="zoom"></div>
    ${n > 1 ? `<button class="lb-btn lb-nav prev" data-lb="prev" title="السابقة">${ic("prev")}</button><button class="lb-btn lb-nav next" data-lb="next" title="التالية">${ic("next")}</button>` : ""}`;
}
async function lbClick(e) {
  const b = e.target.closest("[data-lb]");
  if (!b) { if (e.target.classList.contains("lb-stage")) closeLightbox(); return; }
  const it = LB.list[LB.i], act = b.dataset.lb;
  if (act === "close") closeLightbox();
  else if (act === "prev" || act === "next") { LB.i = (LB.i + (act === "next" ? 1 : -1) + LB.list.length) % LB.list.length; LB.zoom = false; drawLightbox(); }
  else if (act === "zoom") { LB.zoom = !LB.zoom; drawLightbox(); }
  else if (act === "open") openFile(it.path);
  else if (act === "reveal") openFile(it.path, true);
  else if (act === "pin") {
    await api("/api/images/pin", { rel: it.rel, pinned: !it.pinned });
    it.pinned = !it.pinned;
    toast(it.pinned ? "ثُبّتت الصورة في الصفحة الرئيسية" : "أُلغي التثبيت", "pin");
    drawLightbox(); afterImageChange();
  } else if (act === "del") {
    if (!confirm(`حذف «${it.name}»؟ ستنتقل إلى سلة المحذوفات ويمكنك استرجاعها منها.`)) return;
    try { await api("/api/images/delete", { rel: it.rel }); } catch (err) { toast(err.message, "alert"); return; }
    LB.list.splice(LB.i, 1);
    toast("نُقلت الصورة إلى سلة المحذوفات", "trash");
    if (!LB.list.length) closeLightbox(); else { LB.i %= LB.list.length; drawLightbox(); }
    afterImageChange();
  } else if (act === "edit") editImage(it);
}
function editImage(it) {
  const cats = IMG.categories.map((c) => c.name);
  modal(`<h2>${ic("pencil")}تعديل الصورة</h2>
    <label class="f">الاسم</label><input id="ed-name" class="in" maxlength="80" value="${esc(it.name)}">
    <label class="f">التصنيف</label><select id="ed-cat" class="in">${cats.map((c) => `<option ${c === it.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
    <div class="err" id="ed-err" style="margin-top:10px"></div>
    <div class="row" style="margin-top:16px"><span class="spacer"></span><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="ed-save">${ic("check")}حفظ</button></div>`);
  $("#ed-name").focus();
  $("#ed-save").addEventListener("click", async () => {
    try {
      const r = await api("/api/images/edit", { rel: it.rel, name: $("#ed-name").value, category: $("#ed-cat").value });
      closeModal();
      await loadImages();
      const fresh = IMG.items.find((x) => x.rel === r.rel);
      if (fresh && LB) { LB.list[LB.i] = fresh; drawLightbox(); }
      toast("تم الحفظ");
      afterImageChange(false);
    } catch (e) { $("#ed-err").textContent = e.message; }
  });
}
async function afterImageChange(reload = true) {
  if (reload) await loadImages();
  if (current === "images") drawImages($("#view"));
  else if (current === "home") render();
}
document.addEventListener("keydown", (e) => {
  if (!LB || !$("#modal").classList.contains("hide")) return;
  if (e.key === "Escape") closeLightbox();
  else if (e.key === "ArrowLeft") $("#lightbox [data-lb=next]")?.click();
  else if (e.key === "ArrowRight") $("#lightbox [data-lb=prev]")?.click();
});

/* ================= start ================= */
function fromHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (!h) return false;
  const [view, arg] = h.split("/");
  if (!views[view]) return false;
  if (view === "search" && arg) $("#q").value = arg;
  go(view, view === "course" ? { id: +arg } : {}, true);
  return true;
}
// the connection came back: sync right away instead of waiting for the next round
window.addEventListener("online", () => { if (S?.linked && S.lastError) api("/api/sync", {}).then(() => setTimeout(refresh, 800)).catch(() => {}); });
window.addEventListener("popstate", () => { if (!fromHash()) go("home", {}, true); });

(async function start() {
  applyTheme(localStorage.getItem("uh-theme") || "auto", false);
  applyLook({}, false);
  await refresh();
  if (!S) return;
  // the settings file is the source of truth (the browser's storage can be lost when the port changes)
  try { if (!localStorage.getItem("uh-look") && (S.palette || S.font || S.fontScale || S.lineHeight)) applyLook({ palette: S.palette || "", font: S.font || "", scale: S.fontScale || 100, lh: S.lineHeight || "" }, false); } catch (e) {}
  loadImages().then(() => { if (current === "home") render(); });
  // check for a new version whenever the window opens (at most every 15 minutes)
  if (S.repo && !S.update.installing && Date.now() / 1000 - (S.update.lastCheck || 0) > 900) {
    api("/api/update/check", {}).then(refresh).catch(() => {});
  }
  if (!S.linked && !location.hash.match(/feedback|settings|search|import|links|images/)) go("setup");
  else if (!fromHash()) go("home", {}, true);
  setInterval(() => { if (!offline && !document.hidden) refresh(); }, 5000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !offline) refresh(); });
  if (S.perf && S.perf !== perfPref()) applyPerf(S.perf);
  setTimeout(measurePerf, 1200);
})();
