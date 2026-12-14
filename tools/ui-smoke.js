// UI smoke test: opens EVERY page of the real app (real Go server, nothing synced yet) in jsdom
// and fails if any page throws or shows the «unexpected error» card.
// usage: UNIHUB_URL=http://127.0.0.1:47822 NODE_PATH=<dir with jsdom> node tools/ui-smoke.js
const { JSDOM } = require("jsdom");
const base = process.env.UNIHUB_URL || "http://127.0.0.1:47822";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const html = (await (await fetch(base + "/")).text()).replace('<script src="app.js"></script>', "");
  const code = await (await fetch(base + "/app.js")).text();
  const errors = [];
  const dom = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = (u, o) => fetch(new URL(u, base).href, o);
  w.matchMedia = w.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  w.scrollTo = () => {};
  w.ResizeObserver = w.ResizeObserver || class { observe() {} disconnect() {} };
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} disconnect() {} };
  w.confirm = () => false;
  w.alert = () => {};
  Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async () => {} }, configurable: true });
  w.addEventListener("error", (e) => errors.push("error: " + (e.error?.stack || e.message)));
  w.addEventListener("unhandledrejection", (e) => errors.push("rejection: " + (e.reason?.stack || e.reason)));
  const sc = w.document.createElement("script"); // a real <script>: its top-level const (views, go…) stay reachable
  sc.textContent = code;
  w.document.body.appendChild(sc);
  await sleep(2500);

  const names = w.eval("Object.keys(views)");
  const bad = [];
  for (const name of names) {
    errors.length = 0;
    try { w.eval(`go(${JSON.stringify(name)}, { id: 5 })`); } catch (e) { bad.push(`${name}: go() threw ${e.message}`); continue; }
    await sleep(700);
    const v = w.document.getElementById("view");
    const text = v.textContent || "";
    if (/حدث خطأ غير متوقع|Cannot read|is not a function|is not defined|undefined/.test(text)) bad.push(`${name}: page shows «${text.trim().slice(0, 120)}»`);
    if (errors.length) bad.push(`${name}: ${errors.join(" | ").slice(0, 300)}`);
    console.log((errors.length || /حدث خطأ غير متوقع/.test(text) ? "FAIL " : "ok   ") + name);
  }
  // the home page must show the «today» strip with the nearest deadline from the fixture
  w.eval('go("home")');
  await sleep(500);
  const home = w.document.getElementById("view").textContent;
  if (!/أقرب موعد/.test(home) || !/واجب الأسبوع الأول/.test(home)) bad.push("home: «today» strip with the nearest deadline is missing");
  // the account menu holds the theme switch and the quit button
  w.document.getElementById("qb-account").click();
  await sleep(200);
  const pop = w.document.getElementById("pop");
  if (!pop.querySelector("[data-theme-set]") || !/إيقاف البرنامج/.test(pop.textContent)) bad.push("account menu: theme switch or quit item missing");
  if (bad.length) {
    console.error("\nUI smoke test FAILED:\n" + bad.join("\n"));
    process.exit(1);
  }
  console.log(`\nUI smoke test passed (${names.length} pages)`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(2); });
