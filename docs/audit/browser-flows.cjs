'use strict';
// ════════════════════════════════════════════════════════════════════════
// BROWSER FLOWS — real clicks and keystrokes, under the production CSP.
//
// Every programmatic "fix" of a UI defect in this file's history passed its own
// check and failed at the bedside (CLAUDE.md, UI work). This drives the app the
// way a pharmacist does — typed digits, clicked buttons, a phone viewport — and
// fails on any console error. Fictional patient only; dates are relative to
// today so the course always ends just before "now".
//
//   python3 docs/audit/serve-csp.py &            # the app under the real CSP
//   PLAYWRIGHT=/path/to/node_modules/playwright node docs/audit/browser-flows.cjs
//
// Playwright is not a dependency of this repository (no install is required to
// run the suites); point PLAYWRIGHT at any installed copy with its browsers.
// BASE overrides the URL; OUT the screenshot directory (default: a temp dir).
// ════════════════════════════════════════════════════════════════════════
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const path = require('path'), fs = require('fs'), os = require('os');
const BASE = process.env.BASE || 'http://localhost:8777/index.html';
const OUT = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'vanco-flows-'));
fs.mkdirSync(OUT, { recursive: true });
const checks = [];
const ok = (name, pass, detail = '') => checks.push({ name, pass: !!pass, detail: String(detail).slice(0, 300) });
// One sentence about a further level (D26): "would add little" never beside a sentence that asks for a
// level ("Draw a level." included, Task 9) or beside a Hold (final review C1); the cap-bound alarm never
// beside "a dose change is indicated" or "how large it needs to be" (Task 6b review); and a Hold never
// beside the severe-renal note's "Give a … loading dose" (final review I5).
const HOLD_RE = /Hold: |Hold the (?:\d+ )?planned dose/;
const incoherent = (s) => (/would add little/.test(s) && (/is recommended|Confirm the clearance with a level|another level may settle it|Draw a level|Recheck a level/.test(s) || HOLD_RE.test(s)))
  || (/cannot be reached within the conventional ceilings/.test(s) && /a dose change is indicated|how large it needs to be/.test(s))
  || (HOLD_RE.test(s) && /Give (?:a|one) [^.]*?loading dose/.test(s))
  // Wave 2 (N3): "No further dose until a level" never beside "Give … loading dose".
  || (/no further dose until a level/i.test(s) && /give (?:a|one) [^.]*?loading dose/i.test(s));

// v3.23.0 (D35): weight, height and creatinine are typed into a visible field in the chosen unit (<id>-u); the old id
// is the hidden canonical host the engine reads. A flow that types into one of those ids types into its field, as a
// pharmacist does; reading the id still reads the canonical value.
const UNIT_HOSTS = new Set(['#tbw', '#height', '#scr', '#scr-baseline', '#b-tbw', '#b-height', '#b-scr', '#pd-load-kg']);
const fieldOf = (sel) => UNIT_HOSTS.has(sel) ? sel + '-u' : sel;
async function typeInto(page, sel, text) {
  const el = page.locator(fieldOf(sel));
  await el.scrollIntoViewIfNeeded();
  await el.click();
  await el.fill('');
  await el.pressSequentially(String(text));
}
async function canvasInk(page, sel) {
  return page.evaluate((sel) => {
    const c = document.querySelector(sel);
    if (!c || !c.width || !c.height) return { w: 0, h: 0, painted: 0, dark: 0 };
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let painted = 0, dark = 0;
    for (let i = 0; i < d.length; i += 16) {          // every 4th pixel
      if (d[i + 3] > 0) { painted++; if (d[i] + d[i + 1] + d[i + 2] < 60 && d[i + 3] > 200) dark++; }
    }
    return { w: c.width, h: c.height, painted, dark, total: d.length / 16 };
  }, sel);
}
function watch(page, tag) {
  const problems = [];
  // Two messages are not the app's: this script's own getImageData readback hint,
  // and, on production, the CSP refusing scripts Cloudflare injects into the page
  // (Web Analytics beacon, challenge platform). Those are the policy working.
  const notOurs = /willReadFrequently|cloudflareinsights|cdn-cgi\/challenge-platform|cdn-cgi\/rum/;
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !notOurs.test(m.text())) problems.push(`${tag} console.${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => problems.push(`${tag} pageerror: ${e.message}`));
  // Every document this page loads is read as served, so a context that reloads or navigates
  // again has each copy of Cloudflare's injected script counted, not only the last page's (v3.16.1).
  const served = [];
  cfServed.set(page, served);
  page.on('response', r => {
    const q = r.request();
    if (!q.isNavigationRequest() || q.frame() !== page.mainFrame()) return;
    served.push(r.text().then(t => (t.match(/<script[^>]*>[^<]*__CF\$cv\$params/g) || []).length).catch(() => 0));
  });
  return problems;
}
const cfServed = new WeakMap();
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n);
  const p = (v) => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// A date and a 24-hour time h hours from today 10:00, the fixed clock of the page the D27 Hold checks run on (b.clock), so
// "now" sits where a check needs it (R2 final review).
const fromTen = (h) => { const d = new Date(new Date(`${day(0)}T10:00`).getTime() + h * 3600000), p = (v) => String(v).padStart(2, '0');
  return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, `${p(d.getHours())}:${p(d.getMinutes())}`]; };
const D1 = day(-2), D2 = day(-1);   // doses at D1 08:00, D1 20:00, D2 08:00, D2 20:00; the level at D2 19:30
// On the production domain Cloudflare injects an inline bot-check script
// (window.__CF$cv$params) that the hash-pinned CSP refuses — the policy working,
// not the app failing. A refused inline script is attributed to it only when the
// page actually carries that script, and only as many refusals as it has copies
// across every document the page loaded (watch counts them as served); anything
// beyond that stays a problem. (The app's own script is hash-allowed: if it were
// refused, nothing on the page would work and the checks would fail.)
async function attributeInjected(page, problems) {
  const now = await page.evaluate(() => [...document.scripts].filter(s => !s.src && /__CF\$cv\$params/.test(s.textContent)).length);
  const n = Math.max(now, (await Promise.all(cfServed.get(page) || [])).reduce((a, b) => a + b, 0));
  if (!n) return { kept: problems, injected: 0 };
  const inline = /Executing inline script violates|Refused to execute inline script|CSP violation: script-src(-elem)? inline/;
  let budget = { browser: n, listener: n };
  const kept = problems.filter(p => {
    if (!inline.test(p)) return true;
    const k = /CSP violation:/.test(p) ? 'listener' : 'browser';
    if (budget[k] > 0) { budget[k]--; return false; }
    return true;
  });
  return { kept, injected: n };
}
async function enterCourse(page) {
  // Dose 1 set by hand; doses 2-4 must continue the course on their own.
  await page.locator('[data-onclick="k43"]').click();
  await typeInto(page, '#b-dose-mg-1', '1000');
  await page.locator('#b-dose-date-1').fill(D1);
  await typeInto(page, '#b-dose-time-1', '08:00');
  for (let i = 0; i < 3; i++) await page.locator('[data-onclick="k43"]').click();
  const rows = await page.evaluate(() => [1, 2, 3, 4].map(n => ({
    mg: document.getElementById(`b-dose-mg-${n}`)?.value, tinf: document.getElementById(`b-dose-tinf-${n}`)?.value,
    date: document.getElementById(`b-dose-date-${n}`)?.value, time: document.getElementById(`b-dose-time-${n}`)?.value,
    rb: document.getElementById(`course-rb-dose-${n}`)?.textContent.trim() })));
  await page.locator('[data-onclick="k46"]').click();
  await typeInto(page, '#b-lvl-conc-1', '15.2');
  await page.locator('#b-lvl-date-1').fill(D2);
  await typeInto(page, '#b-lvl-time-1', '19:30');
  await page.waitForTimeout(300);
  const lvlRb = await page.locator('#course-rb-level-1').textContent();
  return { rows, lvlRb: (lvlRb || '').trim() };
}

(async () => {
  const browser = await chromium.launch();
  const results = { problems: [] };

  // ───────────── desktop 1440×900 ─────────────
  // v3.22.0 (U24, D34): AUC Precision opens first. One check pins that; the flows below were written for
  // Trough-Based opening first, so every navigation or reload to the calculator then returns there with a click on
  // its tab (a flow that wants AUC Precision clicks that tab, as it always has).
  {
    const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const dp = await dctx.newPage();
    const dpProblems = watch(dp, 'default-module');
    await dp.goto(BASE + '?v=pwdef-' + Date.now(), { waitUntil: 'networkidle' });
    const def = await dp.evaluate(() => ({ auc: getComputedStyle(document.getElementById('app-shell-bayesian')).display,
      trough: getComputedStyle(document.querySelector('.app-shell')).display,
      pressed: [...document.querySelectorAll('.module-tab')].map(t => t.getAttribute('aria-pressed')) }));
    ok('v3.22.0: AUC Precision opens first, its tab pressed', def.auc !== 'none' && def.trough === 'none' && def.pressed.join() === 'false,true', JSON.stringify(def));
    const dAttr = await attributeInjected(dp, dpProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + dAttr.injected;
    results.problems.push(...dAttr.kept);
    await dctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  {
    const proto = Object.getPrototypeOf(page);
    const toTrough = async (pg, url) => { if (String(url || pg.url()).startsWith(BASE.replace(/index\.html$/, ''))) { const t = pg.locator('[data-onclick="k1"]'); if (await t.count()) await t.first().click(); } };
    const goto = proto.goto, reload = proto.reload;
    proto.goto = async function (url, opts) { const r = await goto.call(this, url, opts); await toTrough(this, url); return r; };
    proto.reload = async function (opts) { const r = await reload.call(this, opts); await toTrough(this); return r; };
  }
  // v4.3.1: the selector each locator was made from, recorded here as it is made (page.locator, then locator / first /
  // last / nth / filter on a locator), so the fold helper below reads no Playwright private field (it read
  // Locator._selector until v4.3.1).
  const selOf = new WeakMap();
  {
    const pproto = Object.getPrototypeOf(page), lproto = Object.getPrototypeOf(page.locator('body'));
    const pageLocator = pproto.locator;
    pproto.locator = function (sel, opts) { const l = pageLocator.call(this, sel, opts); if (typeof sel === 'string') selOf.set(l, sel); return l; };
    const subLocator = lproto.locator;
    lproto.locator = function (sel, opts) {
      const l = subLocator.call(this, sel, opts);
      if (typeof sel === 'string') selOf.set(l, selOf.has(this) ? selOf.get(this) + ' >> ' + sel : sel);
      return l;
    };
    for (const m of ['first', 'last', 'nth', 'filter']) {
      const o = lproto[m];
      if (typeof o !== 'function') continue;
      lproto[m] = function (...a) { const l = o.apply(this, a); if (selOf.has(this)) selOf.set(l, selOf.get(this)); return l; };
    }
  }
  // v4.3.0 (D39): optional settings sit in closed folds (details.form-fold). Before a flow presses, types into or chooses in
  // a control inside a closed fold, it opens the fold with a real click on its summary, outermost first, as a pharmacist
  // does. Nothing else changes: what a flow then checks is checked as before. The v4.3.0 block reads the folds' own state
  // (closed by default, opened by a refusal) through evaluate, which this does not touch.
  {
    const lproto = Object.getPrototypeOf(page.locator('body'));
    const closedFolds = (loc) => loc.first().evaluate((el) => {
      const out = [];
      let d = el.closest('details.form-fold');
      while (d) {
        const sum = d.querySelector(':scope > summary');
        if (!d.open && !(sum && sum.contains(el))) out.unshift('#' + d.id + ' > summary');
        d = d.parentElement ? d.parentElement.closest('details.form-fold') : null;
      }
      return out;
    }, null, { timeout: 5000 }).catch(() => []);
    // A flow that picks "the one on screen" (a ':visible' selector, e.g. the shown module's profile Save) finds nothing while
    // that control sits in a closed fold: the folds of the module on screen that hold a match are opened first.
    const foldsHolding = (loc) => {
      const sel = String(selOf.get(loc) || '');
      const css = sel.split(' >> ')[0].replace(/:visible/g, '');
      if (!/:visible/.test(sel) || !css) return Promise.resolve([]);
      return loc.page().evaluate((css) => {
        const shell = [...document.querySelectorAll('.app-shell')].find(s => s.getClientRects().length);
        if (!shell) return [];
        return [...shell.querySelectorAll('details.form-fold:not([open])')].filter(d => { try { return !!d.querySelector(css); } catch (e) { return false; } })
          .filter(d => d.getClientRects().length).map(d => '#' + d.id + ' > summary');
      }, css).catch(() => []);
    };
    const origClick = lproto.click, origCount = lproto.count;
    for (const m of ['click', 'dblclick', 'check', 'uncheck', 'setChecked', 'fill', 'selectOption', 'pressSequentially', 'type', 'press', 'focus', 'setInputFiles', 'textContent', 'count']) {
      const orig = lproto[m];
      if (typeof orig !== 'function') continue;
      lproto[m] = async function (...args) {
        if (!(await origCount.call(this))) for (const sel of await foldsHolding(this)) await origClick.call(this.page().locator(sel));
        if (m !== 'count' && m !== 'textContent') for (const sel of await closedFolds(this)) await origClick.call(this.page().locator(sel));
        return orig.apply(this, args);
      };
    }
  }
  results.problems.push(...[]);
  const dProblems = watch(page, 'desktop');
  page.on('dialog', d => d.accept());
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation',
    e => console.error('CSP violation: ' + e.violatedDirective + ' ' + e.blockedURI)));
  await page.goto(BASE + '?v=pw-' + Date.now(), { waitUntil: 'networkidle' });

  // v3.13.0 (D24): Print is one of the answer's actions; there is no floating button.
  ok('print action hidden before any result', (await page.locator('[data-onclick="k0"]:visible').count()) === 0 && (await page.locator('.print-fab').count()) === 0);

  // Trough: refused without sex, then a real result.
  await typeInto(page, '#age', '60'); await typeInto(page, '#tbw', '80');
  await typeInto(page, '#height', '175'); await typeInto(page, '#scr', '1.0');
  await page.locator('[data-onclick="k31"]').click();
  const fe = await page.locator('#fe-trough').textContent().catch(() => '');
  ok('Trough refuses without sex, inline', /Choose the patient.s sex/.test(fe || ''), fe);
  ok('focus moves to the error summary', await page.evaluate(() => document.activeElement?.id) === 'fe-trough');
  await page.locator('[data-onclick="k9"]').first().click();
  await page.locator('[data-onclick="k31"]').click();
  await page.waitForTimeout(400);
  const tText = (await page.locator('#results-content').innerText()).replace(/\s+/g, ' ');
  ok('Trough result renders a regimen', /\d(\.\d+)? ?g IV q\d+h|\d+ mg IV q\d+h/.test(tText), tText.slice(0, 160));
  ok('Trough error summary cleared', !(await page.locator('#fe-trough').isVisible()) || !(await page.locator('#fe-trough').innerText()).trim());
  ok('print action shown with a result, in its actions', await page.locator('#results-content .vx-actions [data-onclick="k0"]').isVisible());
  ok('disclaimer on screen under the Trough result', await page.locator('#panel-right .rp-disclaimer').isVisible());
  const tCaps = await page.evaluate(() => {
    const ds = [...document.querySelectorAll('#results-content details')]; const was = ds.map(d => d.open);
    ds.forEach(d => { d.open = true; });
    const hits = [...document.querySelectorAll('body *')].filter(e => e.offsetParent && getComputedStyle(e).textTransform === 'uppercase'
      && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
      .map(e => (e.id || e.tagName) + '.' + String(e.className).slice(0, 30) + ' "' + e.textContent.trim().slice(0, 24) + '"');
    ds.forEach((d, i) => { d.open = was[i]; });
    return hits;
  });
  ok('Trough evidence: no text set in CSS capitals', !tCaps.length, tCaps.join(' | '));
  // Scrolled so the result's foot — the evidence and the disclaimer under it — is on screen.
  await page.evaluate(() => document.querySelector('#panel-right .rp-disclaimer').scrollIntoView({ block: 'end', behavior: 'instant' }));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, 'desktop-trough.png') });

  {
    const paper = await page.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
    ok('D26: print says not clinically validated (Trough result)', /not clinically validated/.test(paper) && /Clinician judgment required/.test(paper) && paper.length > 200, paper.slice(-300));
  }
  // Stale marker on edit, cleared on revert.
  await typeInto(page, '#age', '61'); await page.waitForTimeout(250);
  ok('Trough result marked stale after an edit', await page.locator('#results-content .stale-line, .stale-line').first().isVisible().catch(() => false));
  await typeInto(page, '#age', '60'); await page.waitForTimeout(250);
  ok('stale marker clears when the edit is reverted', !(await page.locator('.stale-line:visible').count()));

  // AUC Precision: demographics carried, course entry, run.
  await page.locator('[data-onclick="k2"]').click();
  const carried = await page.evaluate(() => ({
    age: document.getElementById('b-age').value, tbw: document.getElementById('b-tbw').value,
    ht: document.getElementById('b-height').value, scr: document.getElementById('b-scr').value,
    male: document.querySelector('[data-onclick="k39"]').getAttribute('aria-pressed') }));
  ok('demographics carried into AUC Precision', carried.age === '60' && carried.tbw === '80' && carried.ht === '175' && carried.male === 'true', JSON.stringify(carried));
  if (!carried.scr) { await typeInto(page, '#b-scr', '1.0'); }
  ok('print action hidden on a module with no result', (await page.locator('[data-onclick="k0"]:visible').count()) === 0);

  const course = await enterCourse(page);
  results.course = course;
  const r = course.rows;
  ok('doses 2-4 continue the course (mg, date, time)',
     r[1].mg === '1000' && r[1].date === D1 && r[1].time === '20:00' &&
     r[2].date === D2 && r[2].time === '08:00' && r[3].date === D2 && r[3].time === '20:00', JSON.stringify(r));
  ok('dose read-back names the gap', /12 h after dose/.test(r[2].rb || ''), r[2].rb);
  ok('level read-back names its dose', /after dose 3/.test(course.lvlRb), course.lvlRb);

  await page.locator('[data-onclick="k47"]').click();
  try { await page.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); }
  catch (e) {
    const dump = await page.evaluate(() => ({
      errors: [...document.querySelectorAll('.form-errors, .form-backstop, [role=alert]')].filter(x => x.offsetParent).map(x => x.id + ': ' + x.textContent.replace(/\s+/g, ' ').trim()),
      results: (document.getElementById('b-results')?.innerText || '').replace(/\s+/g, ' ').slice(0, 600),
      resDisplay: document.getElementById('b-results')?.style.display,
      rows: [1,2,3,4].map(n => ['mg','tinf','date','time'].map(f => document.getElementById(`b-dose-${f}-${n}`)?.value).join('|')),
      lvl: ['conc','date','time'].map(f => document.getElementById(`b-lvl-${f}-1`)?.value).join('|') }));
    console.log('DUMP', JSON.stringify(dump, null, 1)); console.log('PROBLEMS', dProblems); throw e;
  }
  await page.waitForTimeout(500);
  const v = await page.evaluate(() => {
    const t = (s) => document.querySelector(s)?.textContent.replace(/\s+/g, ' ').trim() || '';
    return { dose: t('#b-results .rec-dose'), prov: !!document.querySelector('#b-results .vx-prov'), conf: t('#b-results .vx-conf'), next: t('#b-results .vx-next'),
      summary: t('#b-summary'), strip: document.querySelectorAll('#b-course-strip *').length,
      announce: t('#sr-announce'), evs: [...document.querySelectorAll('#b-results details.ev > summary')].map(s => s.textContent.replace(/\s+/g, ' ').trim()) };
  });
  results.verdict = v;
  ok('AUC verdict headline is an ISMP dose', /^\d+(\.\d+)? g$|^\d{3} mg$/.test(v.dose), v.dose);
  ok('confidence and next step present', v.conf && v.next, v.conf + ' | ' + v.next);
  ok('course strip drawn', v.strip > 5, v.strip);
  ok('result announced to screen readers', /Result|dose|AUC/i.test(v.announce), v.announce);
  const ink0 = await canvasInk(page, '#b-profile-canvas');
  ok('profile canvas drawn', ink0.painted > 500, JSON.stringify(ink0));
  ok('print action shown after the AUC result, beside Copy summary', await page.locator('#b-results .vx-actions [data-onclick="k0"]').isVisible());
  // The design review's fixes (2026-09-29), each as behaviour.
  const look = await page.evaluate(() => {
    const cs = (el) => el && getComputedStyle(el);
    const disc = [...document.querySelectorAll('.rp-disclaimer')].filter(e => e.offsetParent);
    const cards = [...document.querySelectorAll('.model-grid .model-opt')];
    const on = cards.find(b => b.classList.contains('active')), off = cards.find(b => !b.classList.contains('active'));
    const lv = document.querySelector('#b-course-strip .lv');
    return {
      disclaimer: disc.map(e => e.textContent.trim()),
      future: !!document.querySelector('#b-course-strip rect.future'),
      stripNow: !!document.querySelector('#b-course-strip .nowl'),
      levelFill: lv && cs(lv).fill, ink: cs(document.body).color,
      measured: (() => { const i = document.createElement('i'); i.style.color = 'var(--series-measured)'; document.body.append(i); const c = cs(i).color; i.remove(); return c; })(),
      confColour: cs(document.querySelector('#b-results .vx-conf .conf-level'))?.color,
      provColour: cs(document.querySelector('#b-results .vx-prov'))?.color,
      saveColour: cs(document.querySelector('.profile-save-btn'))?.color,
      saveBorder: cs(document.querySelector('.profile-save-btn'))?.borderTopColor,
      cardBorders: [cs(on)?.borderTopColor, cs(off)?.borderTopColor],
      noteBox: cs(document.querySelector('.profile-privacy-note'))?.borderLeftWidth,
    };
  });
  results.look = look;
  ok('disclaimer on screen under the AUC result', look.disclaimer.some(t => /not clinically validated/.test(t)), JSON.stringify(look.disclaimer));
  ok('the course strip marks after-now as prediction', look.future);
  ok('beside the verdict the strip leaves "now" to the curve', !look.stripNow);
  // Profile polish (2026-10-02, the user's request): measured levels moved from ink to their own
  // hue, --series-measured (was: "measured levels are ink, not rose").
  ok('measured levels wear their own hue, not ink', look.levelFill === look.measured && look.levelFill !== look.ink, look.levelFill + ' vs ' + look.measured + ' / ink ' + look.ink);
  // Model and measurement in different colours (D14): the key's fit swatch, its band and
  // its ring share one hue; the measured-level swatch is ink; the two never coincide.
  const key = await page.evaluate(() => { const g = (sel, prop) => { const e = document.querySelector('#b-results ' + sel); return e && getComputedStyle(e)[prop]; };
    const tok = (v) => { const i = document.createElement('i'); i.style.color = `var(${v})`; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; };
    // The prior's key is a 6/4 dash drawn as a gradient (a CSS dashed border cannot match the canvas).
    return { fit: g('.lg-ind', 'borderTopColor'), ring: g('.lg-ring', 'borderTopColor'), data: g('.lg-lv', 'backgroundColor'),
      prior: (g('.lg-pop', 'backgroundImage') || '').includes(tok('--ink-soft')) ? tok('--ink-soft') : 'missing' }; });
  ok('the key separates model from measurement', key.fit && key.fit === key.ring && key.fit !== key.data && key.prior !== key.fit && key.prior !== key.data, JSON.stringify(key));
  ok('the de-rated state is one hue ("provisional" and the confidence word)', look.confColour === look.provColour, look.confColour + ' / ' + look.provColour);
  // v3.11.0 (D22): the answer first. The verdict reads regimen, AUC, trough, then confidence
  // and Next, then the first dose on one line; AUC/MIC is not repeated at MIC 1; the chart's
  // summary is the canvas's label only. At 1280 × 800 confidence and Next are on the first screen.
  const answer = await page.evaluate(() => {
    const v = document.querySelector('#b-results .vx-verdict'), at = (s) => { const e = v.querySelector(s); return e ? e.getBoundingClientRect().top : -1; };
    const first = v.querySelector('.vx-first'), edit = document.getElementById('b-first-edit'), sum = document.getElementById('b-summary');
    return { order: ['#vx-regimen', '.vx-auc', '.vx-rec .vx-sub', '.vx-conf', '.vx-next', '.vx-first'].map(at),
      firstText: first ? first.textContent.replace(/\s+/g, ' ').trim() : '', firstParas: v.querySelectorAll('.vx-first').length,
      editHidden: !!edit && edit.hidden && !edit.offsetParent, aucMic: /AUC\/MIC/.test(v.textContent),
      summaryShown: !!sum && !!sum.offsetParent, summaryKept: !!sum && sum.textContent.length > 20,
      canvasLabel: /^Concentration–time curve\. /.test(document.getElementById('b-profile-canvas').getAttribute('aria-label') || '') };
  });
  ok('the answer reads regimen → AUC → trough → confidence → Next → first dose',
     answer.order.every(t => t >= 0) && answer.order.every((t, i, a) => i === 0 || t > a[i - 1]), JSON.stringify(answer.order));
  ok('the first dose is one sentence, time and level by then, with "change"; its date and time closed',
     answer.firstParas === 1 && /level by then [\d.]+ mg\/L · change$/.test(answer.firstText) && answer.editHidden, JSON.stringify(answer));
  ok('said once: no AUC/MIC at MIC 1; the chart summary is the canvas label, not a paragraph',
     !answer.aucMic && !answer.summaryShown && answer.summaryKept && answer.canvasLabel, JSON.stringify(answer));
  await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(500);
  await page.evaluate(() => { const t = document.querySelector('#b-results .vx-top'); window.scrollTo({ top: window.scrollY + t.getBoundingClientRect().top - 72, behavior: 'instant' }); });
  await page.waitForTimeout(250);
  const fold = await page.evaluate(() => { const b = (s) => { const e = document.querySelector('#b-results ' + s); return e ? Math.round(e.getBoundingClientRect().bottom) : 99999; };
    return { conf: b('.vx-conf'), next: b('.vx-next'), h: innerHeight, inActions: !!document.querySelector('#b-results .vx-actions [data-onclick="k0"]'), fab: !!document.querySelector('.print-fab') }; });
  ok('at 1280 × 800 confidence and Next sit on the first screen; Print is one of the answer\'s actions, nothing floats over it',
     fold.conf <= fold.h && fold.next <= fold.h && fold.inActions && !fold.fab, JSON.stringify(fold));
  await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(400);
  // v3.9.0: the recommended regimen's first dose can be timed — typed "1200" (no colon) reads
  // 12:00; the line follows it with the level by then. v3.11.0: "change" opens the date and
  // time and puts the cursor in the date.
  // Tomorrow, typed segment by segment (MMDDYYYY) the way a keyboard user does — a full
  // re-render on each segment once made the date untypable (final review, v3.9.0).
  const DAY1 = day(1);
  await page.locator('#b-results [data-onclick="k83"]').click(); await page.waitForTimeout(150);
  const opened = await page.evaluate(() => ({ focus: document.activeElement && document.activeElement.id,
    expanded: document.querySelector('#b-results [data-onclick="k83"]').getAttribute('aria-expanded'), shown: !!document.getElementById('b-first-edit').offsetParent }));
  ok('"change" opens the first dose\'s date and time and focuses the date', opened.focus === 'b-first-date' && opened.expanded === 'true' && opened.shown, JSON.stringify(opened));
  { const [yy, mm, dd] = DAY1.split('-'); await page.locator('#b-first-date').focus(); await page.keyboard.type(mm + dd + yy); await page.waitForTimeout(300); }
  await typeInto(page, '#b-first-time', '1200'); await page.locator('#b-first-time').press('Tab');
  await page.waitForTimeout(400);
  const first = await page.evaluate(() => ({ t: (document.getElementById('b-first-time') || {}).value, d: (document.getElementById('b-first-date') || {}).value,
    line: ((document.querySelector('#b-results .vx-first') || {}).textContent || '').replace(/\s+/g, ' '),
    level: /level by then [\d.]+ mg\/L/.test((document.querySelector('#b-results .vx-first') || {}).textContent || '') }));
  ok('the first dose of the recommended regimen can be timed; the readout follows the typed time',
     first.d === DAY1 && first.t === '12:00' && /12:00/.test(first.line) && first.level, JSON.stringify(first));
  // Final review (v3.11.0): after the edit the first-day slot says the band only when the number
  // shown is outside it; a second "change" closes the date and time.
  const slot = await page.evaluate(() => (document.getElementById('b-first-auc') || {}).textContent || '');
  const sm = slot.match(/First 24 h AUC₂₄ (\d+), (below|above) 400–600/);
  await page.locator('#b-results [data-onclick="k83"]').click(); await page.waitForTimeout(150);
  const closed = await page.evaluate(() => ({ hidden: document.getElementById('b-first-edit').hidden,
    expanded: document.querySelector('#b-results [data-onclick="k83"]').getAttribute('aria-expanded') }));
  ok('after the edit the first-day AUC is said only outside 400–600, on the number shown; "change" closes again',
     (slot.trim() === '' || (sm && (sm[2] === 'below' ? +sm[1] < 400 : +sm[1] > 600))) && closed.hidden && closed.expanded === 'false', JSON.stringify({ slot, closed }));
  ok('the save action is ink, not purple', look.saveColour === look.ink, look.saveColour);
  ok('model selection is not a border', look.cardBorders[0] === look.cardBorders[1], JSON.stringify(look.cardBorders));
  ok('the privacy note is not a box inside the profiles box', look.noteBox === '0px', look.noteBox);
  // The Dose Tinkerer in the profile chart's colour code (D14): trying a regimen other
  // than the current one draws it beside the current regimen and the population
  // estimate; the comparison leads with the current regimen. Run before the capitals
  // check so the Tinkerer's result is covered by it too.
  await page.evaluate(() => { const d = document.getElementById('ev-explore'); if (d) d.open = true; });
  await typeInto(page, '#b-tink-dose', '1250');
  await page.locator('#b-tink-int').selectOption('12');
  await page.locator('[data-onclick="k66"]').click();
  await page.waitForTimeout(400);
  await page.locator('[data-onclick="k68"]').click();
  await page.waitForTimeout(400);
  const tink = await page.evaluate(() => ({
    key: [...document.querySelectorAll('#b-tink-result .tink-legend .legend-item')].map(e => e.textContent.trim()),
    cmp: [...document.querySelectorAll('#b-compare-section .compare-legend-item')].map(e => e.textContent.trim()) }));
  ok('Tinkerer key: trying, current, population estimate, trough reference',
     /^Trying /.test(tink.key[0] || '') && tink.key.some(t => /^Current /.test(t)) && tink.key.includes('Population estimate') && tink.key.some(t => /^Trough reference/.test(t)), JSON.stringify(tink.key));
  ok('comparison leads with the current regimen, then the tried one', /^Current /.test(tink.cmp[0] || '') && /^1\.25 g IV q12h/.test(tink.cmp[1] || ''), JSON.stringify(tink.cmp));

  // House style: no eyebrows — nothing on screen is set in CSS capitals. Every
  // evidence section is opened for the check and restored after it.
  const caps = await page.evaluate(() => {
    const ds = [...document.querySelectorAll('#b-results details')]; const was = ds.map(d => d.open);
    ds.forEach(d => { d.open = true; });
    const hits = [...document.querySelectorAll('body *')].filter(e => e.offsetParent && getComputedStyle(e).textTransform === 'uppercase'
      && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
      .map(e => (e.id || e.tagName) + '.' + String(e.className).slice(0, 30) + ' "' + e.textContent.trim().slice(0, 24) + '"');
    ds.forEach((d, i) => { d.open = was[i]; });
    return hits;
  });
  ok('no text on screen is set in CSS capitals (no eyebrows)', !caps.length, caps.join(' | '));

  await page.locator('#b-results .vx-top, #b-results').first().scrollIntoViewIfNeeded();
  await page.evaluate(() => { const el = document.querySelector('#b-results .vx-top') || document.getElementById('b-results'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 72, behavior: 'instant' }); });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, 'desktop.png') });
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' })); await page.waitForTimeout(250);   // full page from the document top
  await page.screenshot({ path: path.join(OUT, 'desktop-full.png'), fullPage: true });

  // Theme and resize must not wipe or blacken the canvases.
  await page.locator('.theme-toggle').click();
  await page.waitForTimeout(400);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  const ink1 = await canvasInk(page, '#b-profile-canvas');
  ok('dark theme applied', theme === 'dark', theme);
  ok('canvas survives the theme toggle (not blank, not black)', ink1.painted > 500 && ink1.dark < ink1.total * 0.5, JSON.stringify(ink1));
  await page.evaluate(() => { const el = document.querySelector('#b-results .vx-top') || document.getElementById('b-results'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 72, behavior: 'instant' }); });
  await page.screenshot({ path: path.join(OUT, 'desktop-dark.png') });
  await page.setViewportSize({ width: 1100, height: 900 }); await page.waitForTimeout(400);
  const ink2 = await canvasInk(page, '#b-profile-canvas');
  ok('canvas survives a resize', ink2.painted > 500, JSON.stringify(ink2));
  await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300);
  await page.locator('.theme-toggle').click(); await page.waitForTimeout(300);

  // D27: a resize or a theme change redraws the canvases and the strip; it does not rebuild the
  // result. Every evidence section open, a typed value, the first-dose editor open with its date
  // focused: all of it, and the announcer, survive. A soft keyboard (a height-only change at 375 px)
  // is the same case on a phone.
  {
    const snap = () => page.evaluate(() => ({
      open: [...document.querySelectorAll('#b-results details')].filter(d => d.open).length,
      all: document.querySelectorAll('#b-results details').length,
      tink: (document.getElementById('b-tink-dose') || {}).value, focus: document.activeElement && document.activeElement.id,
      editOpen: !document.getElementById('b-first-edit').hidden, said: (document.getElementById('sr-announce') || {}).textContent || '',
      same: !!document.querySelector('#b-results .vx-top') && document.querySelector('#b-results .vx-top').__d27 === true }));
    await page.evaluate(() => { document.querySelectorAll('#b-results details').forEach(d => { d.open = true; });
      document.querySelector('#b-results .vx-top').__d27 = true; });
    await typeInto(page, '#b-tink-dose', '1750');
    if (await page.locator('#b-results [data-onclick="k83"]').getAttribute('aria-expanded') !== 'true') await page.locator('#b-results [data-onclick="k83"]').click();
    await page.locator('#b-first-date').focus(); await page.waitForTimeout(200);
    const before = await snap();
    // The theme is switched by its function, not a click: a click would move focus to the button, which is its own effect.
    await page.setViewportSize({ width: 1300, height: 900 }); await page.waitForTimeout(500);
    await page.evaluate(() => toggleTheme()); await page.waitForTimeout(500);
    const after = await snap();
    await page.evaluate(() => toggleTheme()); await page.waitForTimeout(300);
    ok('D27: resize and a theme change keep the result\'s state (sections, typed value, focus, one announcement)',
       before.all > 3 && before.open === before.all && before.tink === '1750' && before.focus === 'b-first-date' && before.editOpen
       && after.open === before.open && after.tink === '1750' && after.focus === 'b-first-date' && after.editOpen
       && after.said === before.said && after.same, JSON.stringify({ before, after }));
    const inkD = await canvasInk(page, '#b-profile-canvas');
    ok('D27: the canvas is still drawn after the redraw', inkD.painted > 500, JSON.stringify(inkD));
    // A soft keyboard: width unchanged, height shrinks.
    await page.setViewportSize({ width: 375, height: 812 }); await page.waitForTimeout(500);
    await page.locator('#b-first-time').focus(); await page.keyboard.type('123'); await page.waitForTimeout(200);
    const k1 = await snap(), t1 = await page.locator('#b-first-time').inputValue();
    await page.setViewportSize({ width: 375, height: 500 }); await page.waitForTimeout(500);
    const k2 = await snap(), t2 = await page.locator('#b-first-time').inputValue();
    ok('D27: a soft keyboard (375 px, height only) leaves the first-dose editor open, the focus and the typed value',
       k1.editOpen && k2.editOpen && k1.focus === 'b-first-time' && k2.focus === 'b-first-time' && !!t1 && t2 === t1
       && k2.tink === '1750' && k2.open === k2.all && k2.said === k1.said && k2.same, JSON.stringify({ t1, t2, f: [k1.focus, k2.focus], e: [k1.editOpen, k2.editOpen], s: k2.said === k1.said, o: k2.open, same: k2.same }));
    await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(400);
    await page.evaluate(() => { document.getElementById('b-first-time').blur(); });
  }

  // The shared time cursor: the strip drives the curve, the curve drives the strip.
  const sig = () => page.evaluate(() => { const c = document.getElementById('b-profile-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0;
    for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) >>> 0; return h; });
  await page.evaluate(() => { const el = document.querySelector('#b-results .vx-top'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 72, behavior: 'instant' }); });
  await page.waitForTimeout(150);
  const s0 = await sig();
  const sb = await page.locator('#b-course-strip').boundingBox();
  await page.mouse.move(sb.x + sb.width * 0.55, sb.y + sb.height / 2);
  await page.waitForTimeout(120);
  const s1 = await sig();
  const stripVis = await page.evaluate(() => document.querySelector('#b-course-strip line.cursor')?.getAttribute('visibility'));
  ok('pointing at the strip draws the cursor on the curve', stripVis === 'visible' && s1 !== s0, `${stripVis} ${s0} ${s1}`);
  await page.screenshot({ path: path.join(OUT, 'desktop-cursor.png') });
  const cb = await page.locator('#b-profile-canvas').boundingBox();
  await page.mouse.move(cb.x + cb.width * 0.4, cb.y + cb.height / 2);
  await page.waitForTimeout(120);
  const rule = await page.evaluate(() => { const el = document.getElementById('b-course-strip'); const ln = el.querySelector('line.cursor');
    const r = el.getBoundingClientRect(); return { vis: ln.getAttribute('visibility'), x: +ln.getAttribute('x1') * r.width / el._stripAxis.W + r.left }; });
  ok('pointing at the curve moves the strip rule to the same x', rule.vis === 'visible' && Math.abs(rule.x - (cb.x + cb.width * 0.4)) < 2, JSON.stringify(rule) + ' vs ' + (cb.x + cb.width * 0.4).toFixed(1));
  await page.mouse.move(4, 4); await page.waitForTimeout(80);
  ok('leaving clears both', (await page.evaluate(() => document.querySelector('#b-course-strip line.cursor')?.getAttribute('visibility'))) === 'hidden' && (await sig()) === s0);

  // AUC stale marker (before the profile load, which clears the result).
  await typeInto(page, '#b-scr', '1.3'); await page.waitForTimeout(300);
  ok('AUC result marked stale after an edit', await page.locator('#b-results .stale-line, .panel-right .stale-line').first().isVisible().catch(() => false));

  // A saved profile restores its model card (the highlight used to stay put).
  const cards = () => page.evaluate(() => [...document.querySelectorAll('.model-grid .model-opt')]
    .map(b => b.id.replace('b-model-btn-', '') + ':' + b.classList.contains('active') + '/' + b.getAttribute('aria-pressed')).join(','));
  await page.locator('#b-model-btn-goti').click();
  // The stale check above typed SCr 1.3 here only; the Trough column still holds this patient's
  // 1.0. Since v3.14.0 (D26, D-e) a save is refused while the two columns disagree on a shared
  // field, so the AUC value is put back to match before saving.
  const troughScr = await page.evaluate(() => document.getElementById('scr').value);
  if (troughScr) await typeInto(page, '#b-scr', troughScr);
  await typeInto(page, '#profile-label-input', 'Test A');
  await page.locator('[data-onclick="k37"]:visible').click();
  await page.waitForTimeout(200);
  await page.locator('#b-model-btn-buelga').click();
  await page.locator('.profile-item-btn.load:visible').first().click();
  await page.waitForTimeout(300);
  const afterLoad = await cards();
  ok('loading a profile moves the model highlight', afterLoad === 'buelga:false/false,goti:true/true,hughes:false/false,gotihd:false/false', afterLoad);


  // Reset: sex unchosen in both modules, Buelga card lit.
  await page.locator('[data-onclick="k48"]').click();
  await page.waitForTimeout(250);
  const sexLit = await page.evaluate(() => [...document.querySelectorAll('[data-onclick="k9"],[data-onclick="k10"],[data-onclick="k39"],[data-onclick="k40"]')]
    .map(b => b.classList.contains('active') || b.getAttribute('aria-pressed') === 'true'));
  ok('Reset leaves sex unchosen in both modules', sexLit.every(x => !x), JSON.stringify(sexLit));
  const afterReset = await cards();
  ok('Reset returns the model card to Buelga', afterReset === 'buelga:true/true,goti:false/false,hughes:false/false,gotihd:false/false', afterReset);

  // Trough chart, steady-state trough with a measured level: the profile chart's colour code
  // (D14) — the fitted current regimen, the recommendation, the population estimate as the
  // grey dash, and the level. The key names each.
  await page.locator('[data-onclick="k1"]').click();
  await page.locator('[data-onclick="k9"]').first().click();
  await page.locator('#mode-btn-level').click();
  await typeInto(page, '#dose', '1000');
  await page.locator('#interval').selectOption('12');
  await page.evaluate(() => { const h = document.getElementById('has-level'); if (h && !h.checked) h.click(); });
  await typeInto(page, '#level-val', '24');
  // v3.13.0 (D24): a date and a 24-hour time (typed without a colon), read back, composed
  // into the one instant the engine reads.
  await page.locator('#time-dose-given-date').fill(D2); await typeInto(page, '#time-dose-given-time', '0800');
  await page.locator('#time-level-drawn-date').fill(D2); await typeInto(page, '#time-level-drawn-time', '1930');
  const pair = await page.evaluate(() => { const pl = document.querySelector('.app-shell:not(#app-shell-bayesian) > .panel-left').getBoundingClientRect();
    const t = document.getElementById('time-level-drawn-time').getBoundingClientRect();
    return { v: document.getElementById('time-level-drawn').value, rb: document.getElementById('time-level-drawn-rb').textContent, fits: t.right <= pl.right + 0.5,
      delta: (document.getElementById('time-delta-val') || {}).textContent || '' }; });
  ok('D24: the steady-state level time is a date and a 24-hour time, read back, inside its column', pair.v === `${D2}T19:30` && /^\d{1,2} [A-Z][a-z]{2} 19:30$/.test(pair.rb) && pair.fits && /11/.test(pair.delta), JSON.stringify(pair));
  await page.locator('[data-onclick="k31"]').click();
  await page.waitForTimeout(600);
  const ssKey = await page.evaluate(() => [...document.querySelectorAll('#results-content .tx-legend .legend-item')].map(e => e.textContent.trim()));
  ok('Trough steady-state key: fit, recommendation, population estimate, level',
     ssKey.some(t => /^Current /.test(t)) && ssKey.some(t => /^Recommended /.test(t)) && ssKey.includes('Population estimate') && ssKey.includes('Measured level'), JSON.stringify(ssKey));
  // D27 (UI review I6, Task 20a): the measured-level label ("24.0") is placed where no curve segment and no
  // peak/trough marker passes through it. The chart is redrawn through a recording of what it draws.
  {
    const lab = await page.evaluate(() => {
      const P = CanvasRenderingContext2D.prototype, keep = {}, log = { seg: [], arcs: [], texts: [] };
      let last = null;
      const on = (ctx) => ctx.canvas && ctx.canvas.id === 'pk-graph-ss';
      for (const n of ['moveTo', 'lineTo', 'arc', 'fillText']) keep[n] = P[n];
      P.moveTo = function (x, y) { if (on(this)) last = [x, y]; return keep.moveTo.call(this, x, y); };
      P.lineTo = function (x, y) { if (on(this) && last) { log.seg.push([last[0], last[1], x, y]); last = [x, y]; } return keep.lineTo.call(this, x, y); };
      P.arc = function (x, y, r, a, b, c) { if (on(this)) log.arcs.push([x, y, r]); return keep.arc.call(this, x, y, r, a, b, c); };
      P.fillText = function (t, x, y) { if (on(this)) log.texts.push({ t, x, y, al: this.textAlign, bl: this.textBaseline, w: this.measureText(t).width }); return keep.fillText.call(this, t, x, y); };
      try { redrawAllCanvases(); } finally { Object.assign(P, keep); }
      const t = log.texts.find(q => q.t === '24.0');
      if (!t) return { found: false };
      const x0 = t.al === 'right' ? t.x - t.w : t.al === 'center' ? t.x - t.w / 2 : t.x;
      const y0 = t.bl === 'top' ? t.y : t.y - 10, r = { x0: x0 - 1, x1: x0 + t.w + 1, y0: y0 - 1, y1: y0 + 13 + 1 };
      const inR = (x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
      let segHits = 0, arcHits = 0;
      for (const [ax, ay, bx, by] of log.seg) {
        if (ax === bx || ay === by) continue;                       // gridlines, not curves
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
        for (let i = 0; i <= n; i++) if (inR(ax + (bx - ax) * i / n, ay + (by - ay) * i / n)) { segHits++; break; }
      }
      for (const [x, y, rad] of log.arcs) if (rad !== 5.5 && x >= r.x0 - rad && x <= r.x1 + rad && y >= r.y0 - rad && y <= r.y1 + rad) arcHits++;
      const bt = log.texts.find(q => /^Trough target/.test(q.t));
      let overlap = null;
      if (bt) {
        const bx0 = bt.al === 'right' ? bt.x - bt.w : bt.al === 'center' ? bt.x - bt.w / 2 : bt.x, by0 = bt.bl === 'top' ? bt.y : bt.y - 10;
        overlap = bx0 < r.x1 && bx0 + bt.w > r.x0 && by0 < r.y1 && by0 + 13 > r.y0;
      }
      return { found: true, segHits, arcHits, overlap, rect: r };
    });
    ok('D27: the measured-level label sits clear of the curves, the markers and the band label', lab.found && lab.segHits === 0 && lab.arcHits === 0 && lab.overlap === false, JSON.stringify(lab));
  }
  // "Try another regimen" on the same result: its own comparison in the Tinkerer's code —
  // the tried regimen beside the fitted current regimen and the population estimate —
  // while the result's chart and its key stay as they were (D14).
  await page.evaluate(() => { const d = document.getElementById('tx-ev-tinker'); if (d) d.open = true; });
  await typeInto(page, '#tinker-dose-ss', '1250');
  await page.locator('#tinker-tau-ss').selectOption('8');
  await page.locator('[data-onclick="k59"][data-arg="ss"]').click();
  await page.waitForTimeout(400);
  const txTink = await page.evaluate(() => ({
    key: [...document.querySelectorAll('#tinker-result-ss .tink-legend .legend-item')].map(e => e.textContent.trim()),
    main: [...document.querySelectorAll('#results-content .tx-legend .legend-item')].map(e => e.textContent.trim()) }));
  ok('Trough "Try another regimen" key: trying, current, population estimate, trough target',
     /^Trying 1\.25 g IV q8h/.test(txTink.key[0] || '') && txTink.key.some(t => /^Current 1 g IV q12h/.test(t)) && txTink.key.includes('Population estimate') && txTink.key.some(t => /^Trough target/.test(t)), JSON.stringify(txTink.key));
  ok('trying a regimen leaves the Trough chart and its key as they were', JSON.stringify(txTink.main) === JSON.stringify(ssKey), JSON.stringify(txTink.main));
  // D24: Enter in "Try another regimen" predicts; it used to recalculate, closing the section.
  await page.evaluate(() => { document.getElementById('tx-ev-tinker').dataset.mark = 'kept'; });
  await typeInto(page, '#tinker-dose-ss', '1500'); await page.locator('#tinker-dose-ss').press('Enter'); await page.waitForTimeout(400);
  const txEnter = await page.evaluate(() => { const d = document.getElementById('tx-ev-tinker'); return { kept: d && d.dataset.mark === 'kept', open: d && d.open,
    key: ([...document.querySelectorAll('#tinker-result-ss .tink-legend .legend-item')][0] || {}).textContent || '' }; });
  ok('D24: Enter in "Try another regimen" predicts and keeps the section open', txEnter.kept && txEnter.open && /^Trying 1\.5 g IV q8h/.test(txEnter.key.trim()), JSON.stringify(txEnter));
  const txInk = await canvasInk(page, '#tx-tink-canvas-ss');
  ok('the Trough comparison is drawn', txInk.w > 0 && txInk.painted > 0, JSON.stringify(txInk));
  await page.evaluate(() => { const el = document.getElementById('tinker-result-ss'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 80, behavior: 'instant' }); });
  await page.waitForTimeout(200);
  await page.locator('#tinker-result-ss').screenshot({ path: path.join(OUT, 'desktop-trough-tinker.png') });
  // The dose explorer marks the rows the chart draws with the chart key's line and word (D14):
  // the current regimen on the fit's line, the recommendation on the projection's. (Since D26 a
  // row over a ceiling carries is-over too; the key's rows are the is-cur / is-rec / is-opt ones.)
  const xRows = await page.evaluate(() => [...document.querySelectorAll('#tx-ev-explorer tbody tr.is-cur, #tx-ev-explorer tbody tr.is-rec, #tx-ev-explorer tbody tr.is-opt')].map(r => ({
    cls: r.className, key: (r.querySelector('.tx-row-tag .lg') || {}).className || '',
    text: r.querySelector('th').textContent.replace(/\s+/g, ' ').trim() })));
  ok('dose explorer keys the chart\'s regimens: current on the fit\'s line, recommended on the projection\'s',
     // The fitted current 1 g q12h is over AUC24 700 here, so its row also says so (D26 review).
     xRows.length === 2 && xRows.some(r => /^is-cur( is-over)?$/.test(r.cls) && /lg-ind/.test(r.key) && /^1 g q12h current( AUC₂₄ over 700)?$/.test(r.text)) &&
     xRows.some(r => r.cls === 'is-rec' && /lg-proj/.test(r.key) && / recommended$/.test(r.text)), JSON.stringify(xRows));
  const dAttr = await attributeInjected(page, dProblems);
  results.cloudflareInjected = dAttr.injected;
  results.problems.push(...dAttr.kept);
  await ctx.close();

  // ───────────── phone 375×812 ─────────────
  const mctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const m = await mctx.newPage();
  const mProblems = watch(m, 'mobile');
  await m.goto(BASE + '?v=pwm-' + Date.now(), { waitUntil: 'networkidle' });
  const hdr = await m.evaluate(() => ({ h: Math.round(document.querySelector('header.header').getBoundingClientRect().height), sw: document.documentElement.scrollWidth, iw: innerWidth }));
  ok('phone header is one row (≤60px)', hdr.h <= 60, JSON.stringify(hdr));
  ok('no horizontal scroll at 375 (top)', hdr.sw <= hdr.iw, JSON.stringify(hdr));
  const tabs = await m.evaluate(() => [...document.querySelectorAll('.calc-mode-bar .calc-mode-btn')].map(b => ({ t: b.textContent.trim(),
    lines: (() => { const r = document.createRange(); r.selectNodeContents(b); const rs = [...r.getClientRects()]; return new Set(rs.map(x => Math.round(x.top))).size; })(), clipped: b.scrollWidth > b.clientWidth + 1 })));
  ok('mode tabs at 375: sentence case, one line each, none clipped', tabs.every(t => t.t !== t.t.toUpperCase() && !t.clipped && t.lines <= 1), JSON.stringify(tabs));
  await m.screenshot({ path: path.join(OUT, 'mobile-top.png') });
  await m.locator('[data-onclick="k2"]').tap();
  await typeInto(m, '#b-age', '60'); await typeInto(m, '#b-tbw', '80'); await typeInto(m, '#b-height', '175'); await typeInto(m, '#b-scr', '1.0');
  await m.locator('[data-onclick="k39"]').tap();
  await enterCourse(m);
  const rowsFit = await m.evaluate(() => [...document.querySelectorAll('#b-dose-tbody tr, #b-level-tbody tr')].every(tr => tr.getBoundingClientRect().right <= innerWidth + 0.5) && document.documentElement.scrollWidth <= innerWidth);
  ok('course rows reflow inside 375', rowsFit);
  await m.locator('#b-dose-tbody').scrollIntoViewIfNeeded();
  await m.screenshot({ path: path.join(OUT, 'mobile-course.png') });
  await m.locator('[data-onclick="k47"]').tap();
  await m.waitForSelector('#b-results .rec-dose', { timeout: 20000 });
  await m.waitForTimeout(600);
  const mOver = await m.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth,
    wide: [...document.querySelectorAll('.panel-right *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 0.5 && getComputedStyle(e).position !== 'fixed'; }).slice(0, 6).map(e => (e.id || e.tagName) + '.' + String(e.className).slice(0, 30)) }));
  ok('no horizontal scroll at 375 (results)', mOver.sw <= mOver.iw && !mOver.wide.length, JSON.stringify(mOver));
  const mStrip = await m.evaluate(() => ({ ticks: document.querySelectorAll('#b-course-strip .axl').length,
    now: !!document.querySelector('#b-course-strip .nowl') }));
  ok('on a phone the strip carries its own clock axis and names "now"', mStrip.ticks >= 2 && mStrip.now, JSON.stringify(mStrip));
  await m.evaluate(() => { const el = document.querySelector('#b-results .vx-top') || document.getElementById('b-results'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 64, behavior: 'instant' }); });
  await m.waitForTimeout(250);
  await m.screenshot({ path: path.join(OUT, 'mobile.png') });
  await m.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' })); await m.waitForTimeout(250);   // full page from the document top
  await m.screenshot({ path: path.join(OUT, 'mobile-full.png'), fullPage: true });
  // Haemodialysis sessions (D15), typed on the phone: Goti-HD shows the session rows; a
  // level reads against the session; the result labels it, reads the pre-HD level at the
  // planned session with its assumption, and bands both sessions on the strip.
  await m.locator('#b-model-btn-gotihd').tap();
  const hdShown = await m.locator('#b-hd-wrap').isVisible();
  await m.locator('[data-onclick="k74"]').tap();
  await m.locator('#b-hd-date-1').fill(D2); await typeInto(m, '#b-hd-time-1', '13:00'); await typeInto(m, '#b-hd-hours-1', '4');
  await m.locator('[data-onclick="k74"]').tap();
  await m.locator('#b-hd-date-2').fill(day(1)); await typeInto(m, '#b-hd-time-2', '13:00'); await typeInto(m, '#b-hd-hours-2', '4');
  await m.waitForTimeout(250);
  const hdRb = await m.evaluate(() => [...document.querySelectorAll('[id^="course-rb-level-"]')].map(e => e.textContent));
  await m.locator('[data-onclick="k47"]').tap();
  await m.waitForSelector('#b-results .vx-hd', { timeout: 20000 });
  await m.waitForTimeout(500);
  const hdRes = await m.evaluate(() => ({ pre: document.querySelector('#b-results .vx-hd').textContent.replace(/\s+/g, ' ').trim(),
    bands: document.querySelectorAll('#b-course-strip rect.hd').length, section: !!document.getElementById('ev-hd'),
    sw: document.documentElement.scrollWidth, iw: innerWidth }));
  ok('HD sessions: shown for Goti-HD; a level reads against the session as typed', hdShown && hdRb.some(t => /after HD session 1 ended/.test(t)), JSON.stringify(hdRb));
  ok('HD sessions: pre-HD read at the planned session, assumption stated; both sessions banded; no overflow',
     /Pre-HD Session 2, .*fitted [\d.]+ mg\/L if no further dose is given/.test(hdRes.pre) && hdRes.bands === 2 && hdRes.section && hdRes.sw <= hdRes.iw, JSON.stringify(hdRes));
  // v3.11.0 (D22): beside an HD answer, no open q-interval world — Regimens closed and after
  // Haemodialysis, no weight-based guideline regimen, no q-interval projection row.
  const hdLayout = await m.evaluate(() => { const ids = [...document.querySelectorAll('#b-results details.ev')].map(d => d.id), rg = document.getElementById('ev-regimens');
    return { ids, regOpen: !!rg && rg.open, guideline: !!document.querySelector('#b-results .guideline-line'), proj: !!document.getElementById('b-proj-fwd'),
      advice: ((document.querySelector('#ev-models .ev-banner') || {}).textContent || '').replace(/\s+/g, ' ').trim() }; });
  ok('HD: Regimens closed and after Haemodialysis; no guideline regimen; no projection row',
     hdLayout.ids.indexOf('ev-regimens') > hdLayout.ids.indexOf('ev-hd') && hdLayout.ids.indexOf('ev-hd') >= 0 && !hdLayout.regOpen && !hdLayout.guideline && !hdLayout.proj, JSON.stringify(hdLayout));
  ok('HD: the model advice names Goti-HD and suggests no model without dialysis',
     /Model matches patient profile: On intermittent haemodialysis/.test(hdLayout.advice) && !/Buelga|Hughes/.test(hdLayout.advice), hdLayout.advice);
  await m.evaluate(() => { const el = document.querySelector('#b-results .vx-top'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 64, behavior: 'instant' }); });
  await m.waitForTimeout(250);
  await m.screenshot({ path: path.join(OUT, 'mobile-hd.png') });
  // D16: generate an MWF schedule; with a level the verdict is a post-HD dose (or a hold, or a
  // request for sessions), never a q-interval regimen; the Trough guard refuses an HD patient.
  await m.evaluate(() => { const d = document.querySelector('.hd-sched'); if (d) d.open = true; });
  await m.locator('#b-hds-pattern').selectOption('MWF');
  await m.locator('#b-hds-date').fill(day(2)); await typeInto(m, '#b-hds-time', '13:00');
  await typeInto(m, '#b-hds-hours', '4'); await typeInto(m, '#b-hds-count', '3');
  await m.locator('[data-onclick="k76"]').tap();
  const nSess = await m.evaluate(() => document.querySelectorAll('[id^="b-hd-row-"]').length);
  await m.locator('[data-onclick="k47"]').tap();
  await m.waitForSelector('#b-results #vx-regimen', { timeout: 20000 }); await m.waitForTimeout(400);
  const hdVerdict = await m.evaluate(() => document.getElementById('vx-regimen').textContent.replace(/\s+/g, ' ').trim());
  // D45: a level drawn before a session the dose follows gives "Dose not sized: session N follows the latest level".
  // D46: with sessions logged the model removes drug during them, so that order is sized again.
  ok('HD schedule adds 3 sessions; the verdict is a post-HD dose, a hold, not sized (D45) or asks for sessions — never q-interval',
     nSess === 5 && /IV after HD|No dose after session|Planned:|Dose not sized: session \d+ follows the latest level/.test(hdVerdict) && !/\bq\d+h\b/.test(hdVerdict), `${nSess} · ${hdVerdict}`);
  // D46: the answer that sized it names the modified model and its added clearance, never plain Goti 2018,
  // and says where the next pre-HD level lands.
  const hdBasis = await m.evaluate(() => {
    const b = document.querySelector('#b-results .vx-hd-basis');
    const pre = [...document.querySelectorAll('#b-results p, #b-results div')].map(e => e.textContent)
      .find(t => /pre-HD level/i.test(t) && /mg\/L/.test(t)) || '';
    return { basis: b ? b.textContent.replace(/\s+/g, ' ').trim() : '', pre: pre.replace(/\s+/g, ' ').trim().slice(0, 220) };
  });
  ok('D46: the sized HD answer names the modified model (Hui 2019, 3.86 L/h), not an unqualified Goti 2018 fit',
     /modified/i.test(hdBasis.basis) && /Hui 2019/.test(hdBasis.basis) && /3\.86 L\/h/.test(hdBasis.basis)
     && /removes drug during each logged session/.test(hdBasis.basis) && !/On the averaged Goti-HD fit/.test(hdBasis.basis),
     hdBasis.basis.slice(0, 300));
  await m.evaluate(() => { const el = document.querySelector('#b-results .vx-top'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 64, behavior: 'instant' }); });
  await m.waitForTimeout(250);
  await m.screenshot({ path: path.join(OUT, 'mobile-hd-dose.png') });
  // No level yet: the empiric table (Rybak 2020 Rec 13), acknowledging the doses already given, inside 375 px.
  await m.locator('[data-onclick="k62"][data-arg="1"]').tap();
  await m.locator('[data-onclick="k47"]').tap();
  await m.waitForFunction(() => /Empiric haemodialysis dosing/.test((document.getElementById('vx-regimen') || {}).textContent || ''), null, { timeout: 20000 });
  const emp = await m.evaluate(() => { const t = document.querySelector('.vx-hd-empiric'); const r = t.getBoundingClientRect();
    return { visible: !!t.offsetParent, right: r.right, iw: innerWidth, sw: document.documentElement.scrollWidth,
      given: /already entered/.test(document.querySelector('.vx-verdict').textContent) }; });
  ok('Goti-HD with no level shows the empiric table, says doses were given, and fits 375 px',
     emp.visible && emp.given && emp.sw <= emp.iw, JSON.stringify(emp));
  await m.locator('[data-onclick="k1"]').tap();
  await m.locator('#t-rrt').selectOption('ihd');   // D28: the renal-replacement selector replaced the #t-hd box
  await m.locator('[data-onclick="k31"]').tap(); await m.waitForTimeout(300);
  const guard = await m.evaluate(() => { const rc = document.getElementById('results-content'); const n = rc && rc.querySelector('.note');
    const b = rc && rc.querySelector('[data-onclick="k77"]');
    return { text: (n && n.innerText) || '', visible: !!(n && n.offsetParent), button: !!(b && b.offsetParent) }; });
  ok('Trough module visibly refuses an HD patient and offers Goti-HD',
     guard.visible && guard.button && /use AUC Precision/.test(guard.text) && !/mg IV q\d+h/.test(guard.text), JSON.stringify(guard).slice(0, 200));
  // D17: no session ahead → a one-time answer, the missed post-HD dose flagged; the 72 h
  // button re-sizes it without refitting and keeps keyboard focus.
  await m.locator('[data-onclick="k2"]').tap();
  for (const id of [5, 4, 3, 2]) { const x = m.locator(`[data-onclick="k75"][data-arg="${id}"]`); if (await x.count()) await x.tap(); }
  await m.locator('[data-onclick="k61"][data-arg="4"]').tap();          // the D2 20:00 dose: nothing after session 1 now
  await m.locator('[data-onclick="k46"]').tap();
  const lv = await m.evaluate(() => [...document.querySelectorAll('[id^="b-lvl-conc-"]')].pop().id.split('-').pop());
  await typeInto(m, `#b-lvl-conc-${lv}`, '10.3'); await m.locator(`#b-lvl-date-${lv}`).fill(D2); await typeInto(m, `#b-lvl-time-${lv}`, '23:30');
  await m.locator('[data-onclick="k47"]').tap();
  await m.waitForFunction(() => /One-time|No dose now/.test((document.querySelector('#b-results .vx-verdict') || {}).textContent || ''), null, { timeout: 20000 });
  await m.waitForTimeout(300);
  const ot = await m.evaluate(() => ({ head: document.getElementById('vx-regimen').textContent.replace(/\s+/g, ' ').trim(),
    oneTime: /One-time|No dose now/.test(document.querySelector('.vx-verdict').textContent),
    missed: /No dose entered after session 1/.test(document.querySelector('.vx-verdict').textContent),
    btns: [...document.querySelectorAll('#b-results [data-onclick="k78"]')].map(b => b.dataset.arg + ':' + b.getAttribute('aria-pressed')),
    sw: document.documentElement.scrollWidth, iw: innerWidth }));
  ok('HD one-time: no session ahead → a one-time answer, the missed post-HD dose flagged, fits 375 px',
     ot.oneTime && /IV now|No dose now|Planned/.test(ot.head) && ot.missed && ot.btns.join() === '24:false,48:true,72:false' && ot.sw <= ot.iw, JSON.stringify(ot));
  {
    const paper = await m.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
    ok('D26: print says not clinically validated (HD result)', /not clinically validated/.test(paper) && /Clinician judgment required/.test(paper) && paper.length > 200, paper.slice(-300));
  }
  await m.evaluate(() => { const el = document.querySelector('#b-results .vx-top'); window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 64, behavior: 'instant' }); });
  await m.waitForTimeout(250);
  await m.screenshot({ path: path.join(OUT, 'mobile-hd-onetime.png') });
  await m.locator('#b-results [data-onclick="k78"][data-arg="72"]').focus();
  await m.keyboard.press('Enter');
  await m.waitForFunction(() => /72 h/.test((document.querySelector('.vx-verdict') || {}).textContent || ''), null, { timeout: 5000 });
  const ot72 = await m.evaluate(() => ({ said: /starts (<strong>)?72 h|starts 72 h|72 h after/.test(document.querySelector('.vx-verdict').innerHTML),
    pressed: document.querySelector('#b-results [data-onclick="k78"][data-arg="72"]').getAttribute('aria-pressed'),
    focus: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.arg : null }));
  ok('HD one-time: the 72 h button re-sizes for 72 h without refitting, and keeps focus',
     ot72.said && ot72.pressed === 'true' && ot72.focus === '72', JSON.stringify(ot72));
  // v3.8.0: a later give-at time, typed, moves the dose in the answer; the assumed next HD stays
  // anchored to the last session's start. Only when the answer is a dose (the give-at row exists).
  if (await m.locator('#b-hd-give-time').count()) {
    await m.locator('#b-hd-give-date').fill(day(1));
    await m.waitForTimeout(300);
    await typeInto(m, '#b-hd-give-time', '1000'); await m.locator('#b-hd-give-time').press('Tab');   // a phone keypad has no colon
    await m.waitForTimeout(400);
    const give = await m.evaluate(() => ({ inf: document.querySelector('.vx-verdict .vx-inf').textContent.replace(/\s+/g, ' '),
      time: (document.getElementById('b-hd-give-time') || {}).value, anchored: /after session \d+ began/.test(document.querySelector('.vx-verdict').textContent) }));
    ok('HD one-time: a typed give-at time moves the dose in the answer; the next HD stays anchored to the last session',
       /10:00/.test(give.inf) && give.time === '10:00' && give.anchored, JSON.stringify(give));
  } else ok('HD one-time: a typed give-at time moves the dose in the answer; the next HD stays anchored to the last session', false, 'no give-at row: this fixture must give a dose');
  const mAttr = await attributeInjected(m, mProblems);
  results.cloudflareInjected += mAttr.injected;
  results.problems.push(...mAttr.kept);
  await mctx.close();

  // v3.10.0 (D21): an obese patient before the first level gets the CrCl weight spread —
  // IBW / AdjBW (used) / TBW, each with CL and AUC24 — and it goes once a manual CrCl is
  // set (the clinician chose it) or a level is entered (the clearance estimates take over).
  {
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const s = await sctx.newPage();
    // A fixed "now" (today 23:00), so the "now on the axis" check below cannot pass by the time
    // of day: the dose yesterday at 16:00 has its curve's natural end well before it.
    await s.clock.setFixedTime(new Date(`${day(0)}T23:00`));
    const sProblems = watch(s, 'spread');
    await s.goto(BASE + '?v=pws-' + Date.now(), { waitUntil: 'networkidle' });
    await s.locator('[data-onclick="k2"]').click();
    await typeInto(s, '#b-age', '34'); await typeInto(s, '#b-tbw', '118'); await typeInto(s, '#b-height', '165'); await typeInto(s, '#b-scr', '0.55');
    await s.locator('[data-onclick="k40"]').click();
    await s.locator('[data-onclick="k43"]').click();
    await typeInto(s, '#b-dose-mg-1', '1000'); await s.locator('#b-dose-date-1').fill(D2); await typeInto(s, '#b-dose-time-1', '16:00');
    const run = async () => { await s.locator('[data-onclick="k47"]').click(); await s.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await s.waitForTimeout(300); };
    const spreadNote = () => s.evaluate(() => { const n = [...document.querySelectorAll('#b-results .note')].find(x => /CrCl depends on the weight used/.test(x.textContent));
      return n ? n.textContent.replace(/\s+/g, ' ') : ''; });
    await run();
    const t1 = await spreadNote();
    ok('obese, no level: the CrCl weight spread names IBW, AdjBW (used) and TBW, each with CL and AUC24, SCr as measured',
       /IBW [\d.]+ kg/.test(t1) && /AdjBW [\d.]+ kg, used/.test(t1) && /TBW 118\.0 kg/.test(t1) && (t1.match(/AUC₂₄ \d+/g) || []).length === 3
       && (t1.match(/CL [\d.]+ L\/h/g) || []).length === 3 && /SCr 0\.55 mg\/dL as measured/.test(t1), t1.slice(0, 400));
    // One renal note, not two: the augmented-clearance advisory carries the weights (the user's review).
    const renal = await s.evaluate(() => { const ns = [...document.querySelectorAll('#b-results .note')].filter(n => !n.closest('details'));
      return ns.map(n => n.textContent.replace(/\s+/g, ' ')).filter(t => /Augmented renal clearance|CrCl depends on the weight used/.test(t)); });
    ok('one renal note on screen: the augmented-clearance advisory carries the weights, its actions under "if truly augmented"',
       renal.length === 1 && /Augmented renal clearance suspected/.test(renal[0]) && /CrCl depends on the weight used/.test(renal[0])
       && /If clearance is truly augmented:/.test(renal[0]), JSON.stringify(renal).slice(0, 400));
    // v3.11.0 (D22), before any level: sections with nothing to show are one line; no
    // "population estimate only" note; "now" is on the time axis (one dose yesterday).
    const pre = await s.evaluate(() => ({ ids: [...document.querySelectorAll('#b-results details.ev')].map(d => d.id),
      empty: [...document.querySelectorAll('#b-results .ev-empty')].map(p => p.textContent.replace(/\s+/g, ' ').trim()),
      popNote: /Population estimate only/.test(document.getElementById('b-results').textContent),
      now: !!document.querySelector('#b-course-strip line.now') }));
    // Models stays: at BMI 43 it carries the model advice (Hughes), so it has something to show.
    ok('before a level: empty sections are one line saying what each needs; no population-only note; "now" on the axis',
       pre.empty.length === 1 && /Current regimen needs more maintenance doses to read a schedule\. Fit vs measured needs a measured level\./.test(pre.empty[0])
       && !pre.ids.includes('ev-current') && !pre.ids.includes('ev-fit') && pre.ids.includes('ev-models') && !pre.popNote && pre.now, JSON.stringify(pre));
    await s.locator('[data-onclick="k1"]').click();
    await s.locator('#crcl-override-on').check();
    await typeInto(s, '#crcl-override-val', '117');
    await s.locator('[data-onclick="k2"]').click();
    await run();
    ok('a manual CrCl removes the spread (the clinician chose the CrCl)', !(await spreadNote()));
    await s.locator('[data-onclick="k1"]').click();
    await s.locator('#crcl-override-on').uncheck();
    await s.locator('[data-onclick="k2"]').click();
    // Final review (v3.10.0): a redraw (resize, rotation, theme) re-renders the result; it must
    // read the override as it was at the fit, not as it is now.
    await s.setViewportSize({ width: 1100, height: 900 }); await s.waitForTimeout(600);
    ok('unticking the override after the fit does not bring the spread back on a redraw', !(await spreadNote()));
    await s.locator('[data-onclick="k46"]').click();
    await typeInto(s, '#b-lvl-conc-1', '9.4'); await s.locator('#b-lvl-date-1').fill(D2); await typeInto(s, '#b-lvl-time-1', '22:00');
    await run();
    ok('a level removes the spread (the clearance estimates take over)', !(await spreadNote()));
    const sAttr = await attributeInjected(s, sProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + sAttr.injected;
    results.problems.push(...sAttr.kept);
    await sctx.close();
  }

  // v3.14.0 (D25): the regimen being given enters the decision. A fictional 55 M (72 kg,
  // 176 cm, SCr 1.0) on 1250 mg q12h with the target box at 400 — where v3.13.0 traded an
  // in-range regimen for whatever sat nearest 400. Then the same patient on 1750 mg q24h,
  // below range, which must change and say why. Fixed clock: today 10:00.
  {
    const cctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const c = await cctx.newPage();
    const cProblems = watch(c, 'continue');
    await c.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await c.goto(BASE + '?v=pwc-' + Date.now(), { waitUntil: 'networkidle' });
    await c.locator('[data-onclick="k2"]').click();
    await typeInto(c, '#b-age', '55'); await typeInto(c, '#b-tbw', '72'); await typeInto(c, '#b-height', '176'); await typeInto(c, '#b-scr', '1.0');
    await c.locator('[data-onclick="k39"]').click();
    const course = async (mg, times, conc) => {
      for (let n = 1; n <= times.length; n++) {
        await c.locator('[data-onclick="k43"]').click();
        await typeInto(c, `#b-dose-mg-${n}`, mg); await typeInto(c, `#b-dose-tinf-${n}`, mg > 1500 ? '2' : '1.5');
        await c.locator(`#b-dose-date-${n}`).fill(times[n - 1][0]); await typeInto(c, `#b-dose-time-${n}`, times[n - 1][1]);
      }
      await c.locator('[data-onclick="k46"]').click();
      await typeInto(c, '#b-lvl-conc-1', conc); await c.locator('#b-lvl-date-1').fill(day(0)); await typeInto(c, '#b-lvl-time-1', '07:30');
      await typeInto(c, '#b-auc-target', '400');
      await c.locator('[data-onclick="k47"]').click(); await c.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await c.waitForTimeout(300);
      return c.evaluate(() => ({ act: document.querySelector('#b-results .vx-action')?.textContent || '',
        reg: (document.getElementById('vx-regimen')?.textContent || '').replace(/\s+/g, ' ').trim(),
        why: (document.querySelector('#b-results .vx-why')?.textContent || '').replace(/\s+/g, ' ').trim(),
        delta: !!document.querySelector('#b-results .vx-delta'),
        actFirst: (() => { const a = document.querySelector('#b-results .vx-action'), h = document.getElementById('vx-regimen');
          return !!(a && h && (a.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING)); })(),
        said: document.getElementById('sr-announce')?.textContent || '' }));
    };
    const q12 = await course(1250, [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']], 16);
    ok('D25: an in-range 1.25 g q12h is continued at a target box of 400, said before the regimen, with why and the target-box alternative',
       q12.act === 'Continue the current regimen' && q12.actFirst && q12.reg === '1.25 g IV q12h' && !q12.delta
       && /^Within 400–600 at AUC₂₄ \d+ with \d+ of 20 plausible AUCs in range; no admissible regimen puts 2 or more further in range\. Your target of 400 alone would give .+ \(AUC₂₄ \d+, \d+ of 20 in range\)\.$/.test(q12.why),
       JSON.stringify(q12));
    ok('D25: the screen reader hears "continue"', /^Result: continue 1\.25 g IV q12h, AUC24 \d+/.test(q12.said), q12.said);
    const printed = await c.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).textContent.replace(/\s+/g, ' '); });
    ok('D26: print says not clinically validated (AUC result)', /not clinically validated/.test(printed) && /Clinician judgment required/.test(printed) && !/Advisory only/.test(printed), printed.slice(-300));
    ok('D25: the printed report says continue and why, as on screen', /Continue the current regimen\s*1\.25 g IV q12h/.test(printed) && /no admissible regimen puts 2 or more further in range/.test(printed),
       printed.slice(printed.indexOf('Dose recommendation'), printed.indexOf('Dose recommendation') + 600));
    await c.goto(BASE + '?v=pwc2-' + Date.now(), { waitUntil: 'networkidle' });
    await c.locator('[data-onclick="k2"]').click();
    await typeInto(c, '#b-age', '55'); await typeInto(c, '#b-tbw', '72'); await typeInto(c, '#b-height', '176'); await typeInto(c, '#b-scr', '1.0');
    await c.locator('[data-onclick="k39"]').click();
    // v3.20.0 (U19/U21, D32): a 4 mg/L level (was 6): at 6 the answer is now 2.5 g q24h, and this flow needs a q24h -> q12h change.
    const q24 = await course(1750, [[day(-3), '08:00'], [D1, '08:00'], [D2, '08:00']], 4);
    ok('D25: a below-range 1.75 g q24h changes, naming what it changes from and the in-range gain',
       /^Change from 1\.75 g IV q24h$/.test(q24.act) && q24.actFirst && q24.delta
       && /^The current regimen gives AUC₂₄ (3\d\d) with (\d+) of 20 plausible AUCs in 400–600; this one puts (\d+) of 20 in range\./.test(q24.why)
       && (m => !!m && +m[2] > +m[1])(q24.why.match(/with (\d+) of 20[\s\S]*puts (\d+) of 20/)),
       JSON.stringify(q24));
    // v3.14.0 (D26), UI report I2 (ruling R1): the last 1.75 g q24h dose went in yesterday 08:00, so
    // the next was due today 08:00 — never "was due yesterday 20:00" (the new q12h's due time).
    const dueRead = await c.evaluate(() => {
      const first = (document.getElementById('b-first-readout') || {}).textContent || '';
      window.dispatchEvent(new Event('beforeprint'));
      const paper = ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' ');
      const i = paper.indexOf('First dose');
      return { first: first.replace(/\s+/g, ' ').trim(), paper: i < 0 ? '' : paper.slice(i, i + 200) };
    });
    const dd = (n) => { const d = new Date(`${day(n)}T12:00`);
      return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}`; };
    ok('D26: on a change from q24h to q12h, "current q24h dose was due" today 08:00, on screen and in print, offset against the current q24h',
       dueRead.first.startsWith(`${dd(0)} 10:00 (current q24h dose was due ${dd(0)} 08:00)`) && !dueRead.first.includes(`${dd(-1)} 20:00`)
       && dueRead.paper.includes(`First dose ${dd(0)} 10:00 (current q24h dose was due ${dd(0)} 08:00)`) && /2 h after the current q24h schedule/.test(dueRead.paper),
       JSON.stringify(dueRead));
    // v3.14.0 (D26): saving while the result is stale keeps the stale mark. The 1.75 g q24h
    // fit above is still on screen; change SCr so it is stale, then save with and without a label.
    await typeInto(c, '#b-scr', '1.4'); await c.waitForTimeout(300);
    const staleState = () => c.evaluate(() => ({
      line: !!document.querySelector('#b-results .stale-line, .panel-right .stale-line'),
      cls: document.getElementById('b-results').classList.contains('is-stale'),
      result: !!bState.result }));
    const stale0 = await staleState();
    await c.locator('[data-onclick="k37"]:visible').first().click(); await c.waitForTimeout(200);
    const staleA = await staleState();
    await c.locator('.profile-label-input:visible').first().fill('D26 stale');
    await c.locator('[data-onclick="k37"]:visible').first().click(); await c.waitForTimeout(300);
    const staleB = await staleState();
    const savedSnap = await c.evaluate(() => { const ps = loadProfiles(); const p = ps.find(x => x.label === 'D26 stale'); return p ? { has: true, fit: !!(p.snapshot && p.snapshot.fit) } : { has: false }; });
    ok('D26: saving while stale keeps the stale mark (empty label, then labelled), and the profile holds no fit',
       stale0.line && stale0.cls && stale0.result
       && staleA.line && staleA.cls && staleA.result && staleB.line && staleB.cls && staleB.result
       && savedSnap.has && !savedSnap.fit,
       JSON.stringify({ stale0, staleA, staleB, savedSnap }));
    const cAttr = await attributeInjected(c, cProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + cAttr.injected;
    results.problems.push(...cAttr.kept);
    await cctx.close();
  }

  // v3.14.0 (D26), engine report I3: a level dated in the future is refused, naming its row.
  // A fictional 55 M (80 kg, 176 cm, SCr 1.0) on 1.25 g q12h x 4, the last 11 h ago, and a
  // level of 15 mg/L dated 30 h ahead. A planned dose dated ahead is still allowed.
  // Fixed clock: today 10:00.
  {
    const fctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const f = await fctx.newPage();
    const fProblems = watch(f, 'future-level');
    await f.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await f.goto(BASE + '?v=fut-' + Date.now(), { waitUntil: 'networkidle' });
    await f.locator('[data-onclick="k2"]').click();
    await typeInto(f, '#b-age', '55'); await typeInto(f, '#b-tbw', '80'); await typeInto(f, '#b-height', '176'); await typeInto(f, '#b-scr', '1.0');
    await f.locator('[data-onclick="k39"]').click();
    const when = [[day(-2), '11:00'], [day(-2), '23:00'], [day(-1), '11:00'], [day(-1), '23:00']];
    for (let n = 1; n <= when.length; n++) {
      await f.locator('[data-onclick="k43"]').click();
      await typeInto(f, `#b-dose-mg-${n}`, '1250'); await typeInto(f, `#b-dose-tinf-${n}`, '1.5');
      await f.locator(`#b-dose-date-${n}`).fill(when[n - 1][0]); await typeInto(f, `#b-dose-time-${n}`, when[n - 1][1]);
    }
    await f.locator('[data-onclick="k46"]').click();
    await typeInto(f, '#b-lvl-conc-1', '15'); await f.locator('#b-lvl-date-1').fill(day(1)); await typeInto(f, '#b-lvl-time-1', '16:00');
    await f.locator('[data-onclick="k47"]').click(); await f.waitForTimeout(600);
    const futState = () => f.evaluate(() => ({ err: (document.getElementById('fe-auc') || {}).textContent || '', result: !!bState.result,
      rec: !!document.querySelector('#b-results .rec-dose'), invalid: ['b-lvl-date-1', 'b-lvl-time-1'].some(i => { const e = document.getElementById(i); return e.getAttribute('aria-invalid') === 'true' || e.classList.contains('fe-invalid'); }) }));
    const fut = await futState();
    ok('D26: a level dated 30 h ahead is refused, naming "Level row 1", with no result',
       /Level row 1/.test(fut.err) && /future/.test(fut.err) && !fut.result && !fut.rec && fut.invalid, JSON.stringify({ result: fut.result, rec: fut.rec, invalid: fut.invalid, err: fut.err.replace(/\s+/g, ' ').trim().slice(0, 80) }));
    ok('D26: the future-level refusal gives the year with the date (final review, R26)', fut.err.indexOf(day(1).slice(0, 4)) > 0, fut.err.replace(/\s+/g, ' ').trim().slice(0, 140));
    await f.locator('#b-lvl-date-1').fill(day(0)); await typeInto(f, '#b-lvl-time-1', '07:30');
    await f.locator('[data-onclick="k47"]').click(); await f.waitForSelector('#b-results .rec-dose', { timeout: 20000 });
    const fixed = await futState();
    ok('D26: the same level dated in the past is fitted', fixed.result && fixed.rec && !/Level row/.test(fixed.err), JSON.stringify(fixed));
    const fAttr = await attributeInjected(f, fProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + fAttr.injected;
    results.problems.push(...fAttr.kept);
    await fctx.close();
  }

  // v3.14.0 (D26), saved profiles: engine report I4 (P1) and I5 (P2), code report I2 and I5, and
  // Review Focus 2. Fictional patients A–D only; the v3.13.0 fixture is fictional too.
  {
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const s = await sctx.newPage();
    const sProblems = watch(s, 'profiles');
    await s.goto(BASE + '?v=prof-' + Date.now(), { waitUntil: 'networkidle' });
    const KEY = 'ainadara.profiles.v1';
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const save = async (label) => {
      await s.locator('.profile-label-input:visible').first().fill(label);
      await s.locator('[data-onclick="k37"]:visible').first().click(); await s.waitForTimeout(250);
    };
    const stored = () => s.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), KEY);
    const profileErr = () => s.evaluate(() => ((document.querySelector('.fe-profile') || {}).textContent || '').replace(/\s+/g, ' ').trim());
    const statusLine = () => s.evaluate(() => [...document.querySelectorAll('.profile-status')].map(p => p.textContent).join(' '));
    // P1: patient A (80 F, 50 kg, 150 cm, SCr 2.5, two doses, one level) in AUC Precision.
    await s.locator('[data-onclick="k2"]').click();
    await typeInto(s, '#b-age', '80'); await typeInto(s, '#b-tbw', '50'); await typeInto(s, '#b-height', '150'); await typeInto(s, '#b-scr', '2.5');
    await s.locator('[data-onclick="k40"]').click();
    for (const [n, d] of [[1, D1], [2, D2]]) {
      await s.locator('[data-onclick="k43"]').click();
      await typeInto(s, `#b-dose-mg-${n}`, '1000'); await typeInto(s, `#b-dose-tinf-${n}`, '1');
      await s.locator(`#b-dose-date-${n}`).fill(d); await typeInto(s, `#b-dose-time-${n}`, '08:00');
    }
    await s.locator('[data-onclick="k46"]').click();
    await typeInto(s, '#b-lvl-conc-1', '18'); await s.locator('#b-lvl-date-1').fill(D2); await typeInto(s, '#b-lvl-time-1', '07:30');
    // Trough-Based: clear the column, type patient B (30 M, 90 kg, 185 cm, SCr 0.8) and save.
    await s.locator('[data-onclick="k1"]').click();
    await s.locator('[data-onclick="k32"]:visible').first().click();
    await typeInto(s, '#age', '30'); await typeInto(s, '#tbw', '90'); await typeInto(s, '#height', '185'); await typeInto(s, '#scr', '0.8');
    await s.locator('[data-onclick="k9"]').click();
    await save('Patient B');
    const p1Err = await profileErr(), p1Store = await stored();
    // R18: empty only the AUC column's patient fields, by hand, leaving patient A's doses and level. The
    // Trough save then holds patient B alone, without that course, and the status line says so.
    await s.locator('[data-onclick="k2"]').click();
    for (const id of ['#b-age', '#b-tbw', '#b-height', '#b-scr']) await s.locator(fieldOf(id)).fill('');
    await s.locator('[data-onclick="k1"]').click();
    await save('Patient B');
    const p1Ok = await stored(), pb = p1Ok[0] && p1Ok[0].snapshot, p1Status = await statusLine();
    ok('D26: a Trough save refuses a mixed patient',
       ['Age: Trough-Based 30, AUC Precision 80', 'Weight: Trough-Based 90, AUC Precision 50', 'Height: Trough-Based 185, AUC Precision 150',
        'Serum creatinine: Trough-Based 0.8, AUC Precision 2.5'].every(x => p1Err.includes(x)) && !/Clear the column/.test(p1Err) && p1Store.length === 0
       && p1Ok.length === 1 && !!pb && pb.core.age === '30' && pb.core.tbw === '90' && pb.core.height === '185' && pb.core.scr === '0.8' && pb.core.sex === 'M'
       && pb.doses.length === 0 && pb.levels.length === 0 && /AUC Precision course not saved/.test(p1Status),
       JSON.stringify({ p1Err, p1Store: p1Store.length, core: pb && pb.core, doses: pb && pb.doses.length, levels: pb && pb.levels.length, p1Status }));

    // P2: patient C (45 F, 70 kg, 168 cm, SCr 0.9, no cystatin C) saved from AUC Precision; then
    // patient D in Trough (82 F, 55 kg, 160 cm, SCr 1.9, cystatin C 2.4, baseline SCr 0.8, steady-state
    // level mode, dose 1,500, level 31), and Patient C loaded from the Trough column's list.
    await s.locator('[data-onclick="k32"]:visible').first().click();
    await s.locator('[data-onclick="k2"]').click();
    await s.locator('[data-onclick="k48"]:visible').first().click();   // patient A's course goes too
    await typeInto(s, '#b-age', '45'); await typeInto(s, '#b-tbw', '70'); await typeInto(s, '#b-height', '168'); await typeInto(s, '#b-scr', '0.9');
    await s.locator('[data-onclick="k40"]').click();
    await save('Patient C');
    await s.locator('[data-onclick="k1"]').click();
    await s.locator('[data-onclick="k32"]:visible').first().click();
    await typeInto(s, '#age', '82'); await typeInto(s, '#tbw', '55'); await typeInto(s, '#height', '160'); await typeInto(s, '#scr', '1.9');
    await s.locator('[data-onclick="k10"]').click();
    await typeInto(s, '#cysc', '2.4'); await typeInto(s, '#scr-baseline', '0.8');
    await s.locator('#mode-btn-level').click();
    await typeInto(s, '#dose', '1500');
    await s.evaluate(() => { const x = document.getElementById('has-level'); if (x && !x.checked) x.click(); });
    await typeInto(s, '#level-val', '31');
    await s.locator('#t-rrt').selectOption('ihd');   // patient D is on haemodialysis; patient C is not (D28: the selector replaced #t-hd)
    const advisories = () => s.evaluate(() => {
      const shown = (id) => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none' && e.textContent.trim() !== ''; };
      return { cys: shown('cysc-result'), aki: shown('aki-banner') };
    });
    const p2Before = await advisories();
    await s.locator('.app-shell:not(#app-shell-bayesian) .profile-item', { hasText: 'Patient C' }).locator('.profile-item-btn.load').click();
    await s.waitForTimeout(300);
    const p2 = Object.assign(await s.evaluate(() => {
      const v = (id) => document.getElementById(id).value;
      return { cysc: v('cysc'), base: v('scr-baseline'), dose: v('dose'), level: v('level-val'), age: v('age'), bAge: v('b-age'), scr: v('scr'),
        hasLevel: document.getElementById('has-level').checked, hd: document.getElementById('t-rrt').value === 'ihd' };
    }), await advisories());
    ok('D26: a profile load clears the Trough column',
       p2Before.cys && p2Before.aki
       && p2.cysc === '' && p2.base === '' && p2.dose === '' && p2.level === '' && !p2.hasLevel && !p2.cys && !p2.aki && !p2.hd
       && p2.age === '45' && p2.bAge === '45' && p2.scr === '0.9',
       JSON.stringify({ p2Before, p2 }));

    // R19: a same-patient follow-up. Today's SCr 1.4 typed in AUC Precision only: the save is refused with
    // both values and one action, which copies only that field to Trough-Based; the second save succeeds.
    await s.locator('[data-onclick="k2"]').click();
    await typeInto(s, '#b-scr', '1.4');
    await save('Patient C day 2');
    const r19Err = await profileErr(), r19Store = (await stored()).length;
    const trough = () => s.evaluate(() => Object.fromEntries(['age', 'tbw', 'height', 'scr', 'cysc', 'mic', 'trough-min', 'trough-max', 'b-scr', 'b-mic', 'b-auc-target']
      .map(id => [id, document.getElementById(id).value])));
    const r19Before = await trough();
    const copyBtn = s.locator('.fe-profile [data-onclick="k99"]:visible');
    const copyText = (await copyBtn.textContent() || '').trim();
    await copyBtn.click(); await s.waitForTimeout(200);
    const r19After = await trough();
    await s.locator('[data-onclick="k37"]:visible').first().click(); await s.waitForTimeout(250);
    const r19Saved = (await stored())[0];
    const changed = Object.keys(r19Before).filter(k => r19Before[k] !== r19After[k]);
    ok('D26: a same-patient refusal names both values; its copy action changes only that field and the second save succeeds',
       /Serum creatinine: Trough-Based 0\.9, AUC Precision 1\.4/.test(r19Err) && /match/.test(r19Err) && !/Clear the column/.test(r19Err)
       && copyText === 'Copy the AUC Precision values to Trough-Based' && eq(changed, ['scr']) && r19After.scr === '1.4'
       && !!r19Saved && r19Saved.label === 'Patient C day 2' && r19Saved.snapshot.core.scr === '1.4' && (await stored()).length === r19Store + 1,
       JSON.stringify({ r19Err, copyText, changed, saved: r19Saved && r19Saved.label }));
    await s.locator('[data-onclick="k1"]').click();

    // Code report I5: delete removes one profile of three, and Undo puts it back where it was.
    await s.evaluate((k) => { localStorage.removeItem(k); renderProfileList(); }, KEY);
    for (const l of ['Profile one', 'Profile two', 'Profile three']) await save(l);
    const labels = async () => ({ store: (await stored()).map(p => p.label),
      list: (await s.locator('.app-shell:not(#app-shell-bayesian) .profile-item-label').allTextContents()).map(x => x.trim()) });
    const before3 = await labels();
    await s.locator('.app-shell:not(#app-shell-bayesian) .profile-item', { hasText: 'Profile two' }).locator('.profile-item-btn.delete').click();
    await s.waitForTimeout(200);
    const after3 = await labels();
    await s.locator('.app-shell:not(#app-shell-bayesian) .profile-status [data-onclick="k97"]').click();
    await s.waitForTimeout(200);
    const undone3 = await labels();
    ok('D26: delete removes one profile of three',
       eq(before3.store, ['Profile three', 'Profile two', 'Profile one']) && eq(after3.store, ['Profile three', 'Profile one'])
       && eq(after3.list, ['Profile three', 'Profile one']) && eq(undone3.store, before3.store) && eq(undone3.list, before3.store),
       JSON.stringify({ before3, after3, undone3 }));

    // Review Focus 2: profiles saved by v3.13.0 (core and fit) and before the core (legacy fit) load.
    const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'profile-fixtures-v3.13.0.json'), 'utf8')).profiles;
    await s.evaluate(([k, list]) => { localStorage.setItem(k, JSON.stringify(list)); renderProfileList(); }, [KEY, fixture]);
    await s.locator('[data-onclick="k2"]').click();
    const loadFix = async (label) => {
      await s.locator('#app-shell-bayesian .profile-item', { hasText: label }).locator('.profile-item-btn.load').click();
      await s.waitForTimeout(300);
      return s.evaluate(() => ({ age: document.getElementById('b-age').value, tAge: document.getElementById('age').value, sex: bState.sex, model: bState.model,
        doses: document.querySelectorAll('[id^="b-dose-row-"]').length, levels: document.querySelectorAll('[id^="b-level-row-"]').length,
        icu: document.getElementById('b-icu').checked, result: !!bState.result, status: [...document.querySelectorAll('.profile-status')].map(p => p.textContent).join('') }));
    };
    const fx1 = await loadFix('Fixture 64F v3.13.0'), fx2 = await loadFix('Fixture 71M legacy');
    const fx3 = await loadFix('Fixture 58M Goti-HD');
    // D28: the Trough flag is the selector reading haemodialysis; Goti's dialysis box is the Goti-HD tile.
    const fx3hd = await s.evaluate(() => ({ tHd: document.getElementById('t-rrt').value === 'ihd', bDial: bState.tile === 'gotihd' }));
    await s.locator('[data-onclick="k1"]').click();
    await s.locator('[data-onclick="k31"]:visible').first().click(); await s.waitForTimeout(300);
    const fx3trough = await s.evaluate(() => ((document.getElementById('results-content') || {}).textContent || '').replace(/\s+/g, ' '));
    ok('D26: a dialysis profile ticks the Trough haemodialysis flag, and the Trough module refuses (D16)',
       fx3.age === '58' && fx3.model === 'goti' && fx3hd.tHd && fx3hd.bDial && /On haemodialysis/.test(fx3trough) && !/q\d+h/.test(fx3trough.slice(0, 200)),
       JSON.stringify({ fx3, fx3hd, fx3trough: fx3trough.slice(0, 160) }));
    await s.locator('[data-onclick="k2"]').click();
    ok('D26: profiles saved by v3.13.0 and before the patient core load (Review Focus 2)',
       fx1.age === '64' && fx1.tAge === '64' && fx1.sex === 'F' && fx1.model === 'goti' && fx1.doses === 3 && fx1.levels === 1 && !fx1.result
       && fx2.age === '71' && fx2.tAge === '71' && fx2.sex === 'M' && fx2.model === 'buelga' && fx2.doses === 2 && fx2.levels === 0 && fx2.icu && !fx2.result
       && !/could not be read/.test(fx1.status + fx2.status),
       JSON.stringify({ fx1, fx2 }));

    // R20 (engine report M3): Trough "Clear all fields" resets the weight basis and amputation, so a
    // save afterwards does not carry the previous patient's.
    await s.evaluate((k) => { localStorage.removeItem(k); renderProfileList(); }, KEY);
    await s.locator('[data-onclick="k1"]').click();
    // D28 (Task 28, R73): the Goti-HD fixture above left haemodialysis selected, and the haemodialysis mode now hides the
    // creatinine and amputation blocks; this patient is not on dialysis, so renal replacement is None first, as on the page.
    await s.locator('#t-rrt').selectOption('none');
    await s.locator('[data-onclick="k15"]').click();
    await s.evaluate(() => { const c = document.getElementById('amp-enabled'); if (c && !c.checked) c.click(); });
    await s.locator('#jt-RL-knee').click();
    const r20Prev = await s.evaluate(() => ({ basis: state.dosingWt, amp: Object.assign({}, ampState) }));
    await s.locator('[data-onclick="k32"]:visible').first().click();
    await s.locator('[data-onclick="k2"]').click();
    await s.locator('[data-onclick="k48"]:visible').first().click();
    await typeInto(s, '#b-age', '50'); await typeInto(s, '#b-tbw', '72'); await typeInto(s, '#b-height', '170'); await typeInto(s, '#b-scr', '1.0');
    await s.locator('[data-onclick="k39"]').click();
    await save('Patient E');
    const pe = (await stored())[0];
    const r20Ui = await s.evaluate(() => ({ auto: document.querySelector('[data-onclick="k73"]').classList.contains('active'), ampOn: document.getElementById('amp-enabled').checked }));
    ok('D26: Trough "Clear all fields" resets the weight basis and amputation; the next save carries neither',
       r20Prev.basis === 'IBW' && r20Prev.amp.RL === 'knee'
       && !!pe && pe.label === 'Patient E' && pe.snapshot.core.dosingWt === 'auto' && Object.values(pe.snapshot.core.amputation).every(v => v === null)
       && r20Ui.auto && !r20Ui.ampOn,
       JSON.stringify({ r20Prev, core: pe && { dw: pe.snapshot.core.dosingWt, amp: pe.snapshot.core.amputation }, r20Ui }));

    // R21: a Trough-only haemodialysis patient (58 M, SCr 6.8; the AUC column empty, on its default Buelga)
    // loads with the Trough flag ticked and AUC Precision not on dialysis, so the severe-renal hold stays on.
    await s.locator('[data-onclick="k48"]:visible').first().click();
    await s.locator('[data-onclick="k1"]').click();
    await s.locator('[data-onclick="k32"]:visible').first().click();
    await typeInto(s, '#age', '58'); await typeInto(s, '#tbw', '77'); await typeInto(s, '#height', '174'); await typeInto(s, '#scr', '6.8');
    await s.locator('[data-onclick="k9"]').click();
    // D28: haemodialysis on the selector (it replaced #t-hd), which also selects Goti-HD in AUC Precision; the AUC
    // column is put back on its default Buelga by a click, as the R21 case has it.
    await s.locator('#t-rrt').selectOption('ihd');
    await s.locator('[data-onclick="k2"]').click(); await s.locator('#b-model-btn-buelga').click(); await s.locator('[data-onclick="k1"]').click();
    await save('Patient F HD');
    const pf = (await stored())[0];
    await s.locator('#t-rrt').selectOption('none');
    await s.locator('.app-shell:not(#app-shell-bayesian) .profile-item', { hasText: 'Patient F HD' }).locator('.profile-item-btn.load').click();
    await s.waitForTimeout(300);
    await s.locator('[data-onclick="k2"]').click(); await s.locator('[data-onclick="k47"]').click(); await s.waitForTimeout(300);
    const r21 = await s.evaluate(() => ({ tHd: document.getElementById('t-rrt').value === 'ihd', bDial: bState.tile === 'gotihd',
      dial: bState.dial, model: bState.model, refusal: ((document.getElementById('b-results') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 200) }));
    await s.locator('[data-onclick="k1"]').click();
    // D28 (Review Focus 2) supersedes "AUC Precision not on dialysis": both modules read haemodialysis (bState.dial is
    // derived from it), the Buelga tile stays, and AUC Precision refuses rather than fitting a patient off dialysis.
    ok('D26: a Trough-only haemodialysis profile loads with the Trough flag ticked and AUC Precision not on dialysis (R21)',
       !!pf && pf.snapshot.core.hd === true && pf.snapshot.demographics.dial === false && pf.snapshot.model === 'buelga'
       && r21.tHd && !r21.bDial && r21.dial === true && r21.model === 'buelga' && /only Goti 2018 · HD carries dialysis/.test(r21.refusal),
       JSON.stringify({ stored: pf && { hd: pf.snapshot.core.hd, dial: pf.snapshot.demographics.dial, model: pf.snapshot.model }, r21 }));

    // R22: patient A's PD form; Trough "Clear all fields" empties all of it.
    await s.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    const pdFill = async () => {
      await s.selectOption('#pd-modality', 'ccpd'); await typeInto(s, '#pd-start', '2100'); await typeInto(s, '#pd-hours', '9.5');
      await s.selectOption('#pd-vd', { index: 1 });
      await s.locator('[data-onclick="k86"]').click(); await s.locator('[data-onclick="k88"]').click();
    };
    await pdFill();
    const pdForm = () => s.evaluate(() => ({ modality: document.getElementById('pd-modality').value, start: document.getElementById('pd-start').value,
      hours: document.getElementById('pd-hours').value, vd: document.getElementById('pd-vd').value,
      rows: document.querySelectorAll('#pd-dose-tbody tr, #pd-lvl-tbody tr, #pd-held-tbody tr').length, mode: state.calcMode }));
    const pdBefore = await pdForm();
    await s.locator('[data-onclick="k32"]:visible').first().click();
    const pdAfter = await pdForm();
    // And an AUC save of another patient leaves out a PD form whose Trough patient fields are empty.
    await s.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    await pdFill();
    await s.locator('[data-onclick="k2"]').click();
    await s.locator('[data-onclick="k48"]:visible').first().click();
    await typeInto(s, '#b-age', '50'); await typeInto(s, '#b-tbw', '72'); await typeInto(s, '#b-height', '170'); await typeInto(s, '#b-scr', '1.0');
    await s.locator('[data-onclick="k39"]').click();
    await save('Patient G');
    const pg = (await stored())[0], pgStatus = await statusLine();
    ok('D26: Trough "Clear all fields" empties the PD form, and an AUC save leaves out another patient\'s PD form (R22)',
       pdBefore.modality === 'ccpd' && pdBefore.rows === 2 && pdBefore.vd !== 'bauer'
       && pdAfter.modality === '' && pdAfter.start === '' && pdAfter.hours === '' && pdAfter.vd === 'bauer' && pdAfter.rows === 0 && pdAfter.mode === 'initial'
       && !!pg && pg.label === 'Patient G' && !(pg.snapshot.pd && pg.snapshot.pd.modality) && /Trough-Based PD form not saved/.test(pgStatus),
       JSON.stringify({ pdBefore, pdAfter, pd: pg && pg.snapshot.pd && pg.snapshot.pd.modality, pgStatus }));

    // R23: Clear all fields leaves the PD local settings alone, and a later change to another
    // setting does not write a blank over the stored maximum dose or target peak.
    await s.locator('[data-onclick="k1"]').click();
    await s.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    await s.evaluate(() => { document.querySelector('details.pd-settings').open = true; });
    await s.locator('#pd-set-max').fill('1500'); await s.locator('#pd-set-max').blur();
    await s.locator('#pd-set-peak').fill('30'); await s.locator('#pd-set-peak').blur();
    await s.locator('[data-onclick="k32"]:visible').first().click();
    // Read straight after Clear, before re-entering PD mode refills the fields from storage.
    const setAfterClear = await s.evaluate(() => ({ max: document.getElementById('pd-set-max').value, peak: document.getElementById('pd-set-peak').value }));
    await s.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    await s.evaluate(() => { document.querySelector('details.pd-settings').open = true; });
    const setShown = await s.evaluate(() => ({ max: document.getElementById('pd-set-max').value, peak: document.getElementById('pd-set-peak').value }));
    await s.locator('#pd-set-amlabs').fill('05:30'); await s.locator('#pd-set-amlabs').blur();
    await s.reload({ waitUntil: 'networkidle' });
    const setStored = await s.evaluate(() => JSON.parse(localStorage.getItem('vanco.pd.local') || '{}'));
    await s.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    await s.evaluate(() => { document.querySelector('details.pd-settings').open = true; });
    const setReload = await s.evaluate(() => ({ max: document.getElementById('pd-set-max').value, peak: document.getElementById('pd-set-peak').value }));
    ok('D26: Clear keeps the PD local settings (the maximum dose and target peak survive Clear, a later setting change and a reload)',
       setAfterClear.max === '1500' && setAfterClear.peak === '30' && setShown.max === '1500' && setShown.peak === '30' && setStored.maxDoseMg === 1500 && setStored.targetPeak === 30 && setStored.amLabs === '05:30'
       && setReload.max === '1500' && setReload.peak === '30',
       JSON.stringify({ setAfterClear, setShown, setStored, setReload }));
    await s.evaluate(() => localStorage.removeItem('vanco.pd.local'));

    // Code report I2: truncated JSON in the store is copied to the backup key before anything is
    // written over it, and the status line says so; a save afterwards starts a new list.
    const trunc = '[{"id":"p_trunc1","label":"Truncated","savedAt":1762412400000,"snapshot":{"demographics":{"age":"5';
    await s.evaluate(([k, t]) => { localStorage.setItem(k, t); localStorage.removeItem(k + '.bak'); }, [KEY, trunc]);
    await s.reload({ waitUntil: 'networkidle' });
    const bak = Object.assign(await s.evaluate((k) => ({ bak: localStorage.getItem(k + '.bak'), main: localStorage.getItem(k) }), KEY), { status: await statusLine() });
    await typeInto(s, '#age', '60');
    await save('After the backup');
    const bak2 = Object.assign(await s.evaluate((k) => ({ bak: localStorage.getItem(k + '.bak'), list: JSON.parse(localStorage.getItem(k)).map(p => p.label) }), KEY),
      { status: await statusLine() });
    ok('D26: an unreadable profile store is kept under ainadara.profiles.v1.bak and the status line says so',
       bak.bak === trunc && bak.main === trunc && /could not be read/.test(bak.status) && /ainadara\.profiles\.v1\.bak/.test(bak.status)
       && bak2.bak === trunc && eq(bak2.list, ['After the backup']) && /ainadara\.profiles\.v1\.bak/.test(bak2.status),
       JSON.stringify({ bak: Object.assign({}, bak, { bak: bak.bak && bak.bak.length, main: bak.main && bak.main.length }), bak2: Object.assign({}, bak2, { bak: bak2.bak && bak2.bak.length }) }));
    const sAttr = await attributeInjected(s, sProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + sAttr.injected;
    results.problems.push(...sAttr.kept);
    await sctx.close();
  }

  // v3.14.0 (D26), engine report I2 and UI report I3: "Low confidence … a fit the tool itself does
  // not trust" beside "A further level would add little" and "A further concentration is
  // recommended". One sentence about a further level, in Next; the panels point to it. A fictional
  // 76 M (70 kg, 175 cm, SCr 0.5) on Buelga, 1 g q12h x 4 over 1 h, one level of 19.9 mg/L 11.5 h
  // after the last dose. Fixed clock: today 10:00.
  {
    const nctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const n = await nctx.newPage();
    const nProblems = watch(n, 'next-level');
    await n.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await n.goto(BASE + '?v=nlv-' + Date.now(), { waitUntil: 'networkidle' });
    await n.locator('[data-onclick="k2"]').click();
    await typeInto(n, '#b-age', '76'); await typeInto(n, '#b-tbw', '70'); await typeInto(n, '#b-height', '175'); await typeInto(n, '#b-scr', '0.5');
    await n.locator('[data-onclick="k39"]').click();
    const when = [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']];
    for (let i = 1; i <= when.length; i++) {
      await n.locator('[data-onclick="k43"]').click();
      await typeInto(n, `#b-dose-mg-${i}`, '1000'); await typeInto(n, `#b-dose-tinf-${i}`, '1');
      await n.locator(`#b-dose-date-${i}`).fill(when[i - 1][0]); await typeInto(n, `#b-dose-time-${i}`, when[i - 1][1]);
    }
    await n.locator('[data-onclick="k46"]').click();
    await typeInto(n, '#b-lvl-conc-1', '19.9'); await n.locator('#b-lvl-date-1').fill(day(0)); await typeInto(n, '#b-lvl-time-1', '07:30');
    await n.locator('[data-onclick="k47"]').click(); await n.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await n.waitForTimeout(300);
    const nl = await n.evaluate(() => {
      const t = (s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
      return { all: t('#b-results'), next: t('#b-results .vx-next'), conf: t('#b-results .vx-conf'), act: t('#b-results .vx-action'),
        fit: t('#ev-fit'), models: t('#ev-models') };
    });
    const printedN = await n.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).textContent.replace(/\s+/g, ' '); });
    // incoherent(): the file-level coherence predicate (D26 review; Task 6b, Task 9 and the final review).
    ok('D26: the 76 M on Buelga never says both "would add little" and "is recommended", on screen or in print',
       !incoherent(nl.all) && !incoherent(printedN)
       && /^Next A further level is recommended\.$/.test(nl.next),
       JSON.stringify({ next: nl.next, little: /would add little/.test(nl.all), rec: (nl.all.match(/[^.]*is recommended[^.]*\./g) || []) }));
    ok('D26: Low confidence names the model disagreement with both AUCs; "does not trust" is gone; Fit and Models point to Next',
       /^Low confidence — The applicable models disagree by \d+% on exposure \(AUC₂₄ \d+ on Buelga 1-comp and \d+ on Goti 2-comp\)/.test(nl.conf)
       && !/does not trust/.test(nl.all + printedN) && /the Next line/.test(nl.fit) && /the Next line/.test(nl.models)
       && !/further concentration is recommended|next step above says|level panel further down/.test(nl.all),
       JSON.stringify({ act: nl.act, conf: nl.conf.slice(0, 220), fitPtr: /the Next line/.test(nl.fit), modelsPtr: /the Next line/.test(nl.models) }));
    // The Task 6 review: a cap-bound continue inside the rounding grace (AUC24 just under 400) fell to
    // "would add little" beside the cap-bound alarm. A fictional 25 M (70 kg, 180 cm, SCr 0.5) on
    // Buelga, 1.5 g q8h x 6 over 1.5 h, the last at 02:30 today; levels 25 mg/L at 04:30 and 5 mg/L now.
    await n.goto(BASE + '?v=nlv2-' + Date.now(), { waitUntil: 'networkidle' });
    await n.locator('[data-onclick="k2"]').click();
    await typeInto(n, '#b-age', '25'); await typeInto(n, '#b-tbw', '70'); await typeInto(n, '#b-height', '180'); await typeInto(n, '#b-scr', '0.5');
    await n.locator('[data-onclick="k39"]').click();
    const capWhen = [[D1, '10:30'], [D1, '18:30'], [D2, '02:30'], [D2, '10:30'], [D2, '18:30'], [day(0), '02:30']];
    for (let i = 1; i <= capWhen.length; i++) {
      await n.locator('[data-onclick="k43"]').click();
      await typeInto(n, `#b-dose-mg-${i}`, '1500'); await typeInto(n, `#b-dose-tinf-${i}`, '1.5');
      await n.locator(`#b-dose-date-${i}`).fill(capWhen[i - 1][0]); await typeInto(n, `#b-dose-time-${i}`, capWhen[i - 1][1]);
    }
    for (const [i, conc, t] of [[1, '25', '04:30'], [2, '5', '10:00']]) {
      await n.locator('[data-onclick="k46"]').click();
      await typeInto(n, `#b-lvl-conc-${i}`, conc); await n.locator(`#b-lvl-date-${i}`).fill(day(0)); await typeInto(n, `#b-lvl-time-${i}`, t);
    }
    await n.locator('[data-onclick="k47"]').click(); await n.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await n.waitForTimeout(300);
    const cg = await n.evaluate(() => {
      const t = (s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
      return { all: t('#b-results'), next: t('#b-results .vx-next'), act: t('#b-results .vx-action'), reg: t('#vx-regimen'), conf: t('#b-results .vx-conf').slice(0, 40) };
    });
    const printedC = await n.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).textContent.replace(/\s+/g, ' '); });
    ok('D26 review: a cap-bound continue just under 400 asks to confirm the clearance with a level, never "would add little", on screen or in print',
       cg.act === 'Continue the current regimen' && cg.reg === '1.5 g IV q8h' && /cannot be reached within the conventional ceilings/.test(cg.all)
       && /^Next Confirm the clearance with a level\.$/.test(cg.next) && !incoherent(cg.all) && !incoherent(printedC),
       JSON.stringify({ act: cg.act, reg: cg.reg, conf: cg.conf, next: cg.next, little: /would add little/.test(cg.all) }));
    // Task 6b (R12): at high clearance every admissible regimen has 0 of 20 in range, and "no better"
    // continued 1 g q12h at AUC24 133 beside 1.5 g q8h at 299. A fictional 22 M (95 kg, 190 cm,
    // SCr 0.4) on Buelga, 1 g q12h x 4 over 1 h, the last at 23:30 yesterday; levels 4, 1 and
    // 0.3 mg/L at 01:30, 05:30 and 09:30 today.
    await n.goto(BASE + '?v=nlv3-' + Date.now(), { waitUntil: 'networkidle' });
    await n.locator('[data-onclick="k2"]').click();
    await typeInto(n, '#b-age', '22'); await typeInto(n, '#b-tbw', '95'); await typeInto(n, '#b-height', '190'); await typeInto(n, '#b-scr', '0.4');
    await n.locator('[data-onclick="k39"]').click();
    const lowWhen = [[D1, '11:30'], [D1, '23:30'], [D2, '11:30'], [D2, '23:30']];
    for (let i = 1; i <= lowWhen.length; i++) {
      await n.locator('[data-onclick="k43"]').click();
      await typeInto(n, `#b-dose-mg-${i}`, '1000'); await typeInto(n, `#b-dose-tinf-${i}`, '1');
      await n.locator(`#b-dose-date-${i}`).fill(lowWhen[i - 1][0]); await typeInto(n, `#b-dose-time-${i}`, lowWhen[i - 1][1]);
    }
    for (const [i, conc, t] of [[1, '4', '01:30'], [2, '1', '05:30'], [3, '0.3', '09:30']]) {
      await n.locator('[data-onclick="k46"]').click();
      await typeInto(n, `#b-lvl-conc-${i}`, conc); await n.locator(`#b-lvl-date-${i}`).fill(day(0)); await typeInto(n, `#b-lvl-time-${i}`, t);
    }
    await n.locator('[data-onclick="k47"]').click(); await n.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await n.waitForTimeout(300);
    const lo = await n.evaluate(() => {
      const t = (s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
      return { all: t('#b-results'), act: t('#b-results .vx-action'), reg: t('#vx-regimen'), why: t('#b-results .vx-why'),
        next: t('#b-results .vx-next'), conf: t('#b-results .vx-conf').slice(0, 40), said: t('#sr-announce') };
    });
    const printedL = await n.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).textContent.replace(/\s+/g, ' '); });
    ok('D26: a 0-of-20 regimen at high clearance is changed, not continued',
       lo.act === 'Change from 1 g IV q12h' && lo.reg === '1.5 g IV q8h'   /* 2.25 g q12h under U19/U21 (D32); 1.5 g q8h again since U23 (D43) */ && /^High confidence/.test(lo.conf)
       && /^The current regimen gives AUC₂₄ 133 with 0 of 20 plausible AUCs in 400–600, and no admissible regimen puts more in range; this one brings AUC₂₄ nearer the band, to 299, with 0 of 20 in range\./.test(lo.why)
       && /cannot be reached within the conventional ceilings/.test(lo.all)
       && !/Continue the current regimen/.test(lo.all + printedL) && /Change from 1 g IV q12h/.test(printedL)
       && !/^Result: continue/.test(lo.said) && /^Next Confirm the clearance with a level\.$/.test(lo.next)
       && !incoherent(lo.all) && !incoherent(printedL),
       JSON.stringify({ act: lo.act, reg: lo.reg, conf: lo.conf, why: lo.why, next: lo.next, said: lo.said.slice(0, 80) }));
    // Task 9, the user's ruling 3 (UI report I8): a Low-confidence fit moved an in-range regimen for two
    // more of 20 plausible AUCs. A fictional 30 M (125 kg, 170 cm, BMI 43.3, SCr 0.9) on Hughes, 1.5 g
    // q12h x 4 over 2 h, the last at 22:30 yesterday; one level of 14 mg/L now. The models disagree,
    // so the rating is Low; the dots alone would move to 1.25 g q12h (15 of 20 against 13). A real fit.
    await n.goto(BASE + '?v=nlv4-' + Date.now(), { waitUntil: 'networkidle' });
    await n.locator('[data-onclick="k2"]').click();
    await typeInto(n, '#b-age', '30'); await typeInto(n, '#b-tbw', '125'); await typeInto(n, '#b-height', '170'); await typeInto(n, '#b-scr', '0.9');
    await n.locator('[data-onclick="k39"]').click();
    await n.locator('#b-model-btn-hughes').click();
    const lcWhen = [[D1, '10:30'], [D1, '22:30'], [D2, '10:30'], [D2, '22:30']];
    for (let i = 1; i <= lcWhen.length; i++) {
      await n.locator('[data-onclick="k43"]').click();
      await typeInto(n, `#b-dose-mg-${i}`, '1500'); await typeInto(n, `#b-dose-tinf-${i}`, '2');
      await n.locator(`#b-dose-date-${i}`).fill(lcWhen[i - 1][0]); await typeInto(n, `#b-dose-time-${i}`, lcWhen[i - 1][1]);
    }
    await n.locator('[data-onclick="k46"]').click();
    await typeInto(n, '#b-lvl-conc-1', '14'); await n.locator('#b-lvl-date-1').fill(day(0)); await typeInto(n, '#b-lvl-time-1', '10:00');
    await n.locator('[data-onclick="k47"]').click(); await n.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await n.waitForTimeout(300);
    const lc = await n.evaluate(() => {
      const t = (s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
      return { model: bState.result && bState.result.model, all: t('#b-results'), act: t('#b-results .vx-action'), reg: t('#vx-regimen'), why: t('#b-results .vx-why'),
        next: t('#b-results .vx-next'), conf: t('#b-results .vx-conf'), delta: !!document.querySelector('#b-results .vx-delta'),
        first: t('#b-first-readout'), firstK: t('#b-results .vx-first .vx-k'), said: t('#sr-announce'), summary: String(bState.summaryText || ''),
        alt: bState.result && bState.result.rec.lowConfidenceAlt ? fmtRegimen(bState.result.rec.lowConfidenceAlt.dose, bState.result.rec.lowConfidenceAlt.tau) : '' };
    });
    const printedLC = await n.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).textContent.replace(/\s+/g, ' '); });
    ok('D26: Low confidence keeps an in-range regimen and asks for a level',
       lc.model === 'hughes' && lc.act === 'Continue the current regimen' && lc.reg === '1.5 g IV q12h' && !lc.delta
       && /^Low confidence — The applicable models disagree by \d+% on exposure/.test(lc.conf)
       // Task 9 review: the regimen set aside is named (lowConfidenceAlt), the cause alone, no nested
       // parentheses, and no target-box sentence after it.
       && lc.alt === '1.25 g IV q12h'
       && /^Within 400–600 at AUC₂₄ \d+ with 13 of 20 plausible AUCs in range\. 1\.25 g IV q12h would put 15 of 20 plausible AUCs in range, but confidence in this fit is Low \(the models disagree by \d+%\), so the regimen is not changed on it\. Draw a level\.$/.test(lc.why)
       && lc.why.indexOf(`${lc.alt} would put`) > 0 && !/\([^)]*\(/.test(lc.why) && !/Your target of/.test(lc.why)
       && /^Next A further level is recommended\.$/.test(lc.next) && lc.firstK === 'Next dose'
       && /^Result: continue 1\.5 g IV q12h, AUC24 \d+, Low confidence\./.test(lc.said) && /Continuing 1\.5 g IV q12h is predicted to give/.test(lc.summary)
       && /Continue the current regimen\s*1\.5 g IV q12h/.test(printedLC) && /so the regimen is not changed on it\. Draw a level\./.test(printedLC)
       && !/Change from 1\.5 g/.test(lc.all + printedLC) && !incoherent(lc.all) && !incoherent(printedLC),
       JSON.stringify({ model: lc.model, act: lc.act, reg: lc.reg, conf: lc.conf.slice(0, 60), why: lc.why, next: lc.next, firstK: lc.firstK, said: lc.said, summary: lc.summary.slice(0, 120) }));
    const nAttr = await attributeInjected(n, nProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + nAttr.injected;
    results.problems.push(...nAttr.kept);
    await nctx.close();
  }

  // v3.14.0 (D26), engine report C1: a supratherapeutic patient was given a time for the next
  // dose with no hold. The user's ruling: a fitted pre-dose level of 20 mg/L or more is a Hold.
  // A fictional 60 M (80 kg, 178 cm, SCr 3.0) on Buelga, 1.5 g q8h x 6 over 2 h, the last
  // dose 6 h ago and a 48 mg/L level 1 h ago. Then the Trough module, a steady-state level of
  // 45 mg/L on 1.5 g q8h. Fixed clock: today 10:00.
  {
    const hctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const h = await hctx.newPage();
    const hProblems = watch(h, 'hold');
    await h.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await h.goto(BASE + '?v=pwh-' + Date.now(), { waitUntil: 'networkidle' });
    await h.locator('[data-onclick="k2"]').click();
    await typeInto(h, '#b-age', '60'); await typeInto(h, '#b-tbw', '80'); await typeInto(h, '#b-height', '178'); await typeInto(h, '#b-scr', '3.0');
    await h.locator('[data-onclick="k39"]').click();
    const times = [[day(-2), '12:00'], [day(-2), '20:00'], [day(-1), '04:00'], [day(-1), '12:00'], [day(-1), '20:00'], [day(0), '04:00']];
    for (let n = 1; n <= times.length; n++) {
      await h.locator('[data-onclick="k43"]').click();
      await typeInto(h, `#b-dose-mg-${n}`, '1500'); await typeInto(h, `#b-dose-tinf-${n}`, '2');
      await h.locator(`#b-dose-date-${n}`).fill(times[n - 1][0]); await typeInto(h, `#b-dose-time-${n}`, times[n - 1][1]);
    }
    await h.locator('[data-onclick="k46"]').click();
    await typeInto(h, '#b-lvl-conc-1', '48'); await h.locator('#b-lvl-date-1').fill(day(0)); await typeInto(h, '#b-lvl-time-1', '09:00');
    await h.locator('[data-onclick="k47"]').click(); await h.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await h.waitForTimeout(300);
    const held = await h.evaluate(() => {
      const v = document.querySelector('#b-results .vx-verdict'), a = v && v.querySelector('.vx-action'), reg = document.getElementById('vx-regimen');
      const lvl = document.querySelector('#b-first-readout strong');
      return { first: v ? v.innerText.trim().split('\n')[0].trim() : '',
        act: a ? a.textContent.replace(/\s+/g, ' ').trim() : '', icon: !!(a && a.querySelector('svg.ic')), alarm: !!(a && a.classList.contains('tone-alarm')),
        before: !!(a && reg && (a.compareDocumentPosition(reg) & Node.DOCUMENT_POSITION_FOLLOWING)),
        reg: reg ? reg.textContent.replace(/\s+/g, ' ').trim() : '',
        readout: (document.getElementById('b-first-readout') || {}).textContent || '',
        lvlCls: lvl ? lvl.className : '', said: (document.getElementById('sr-announce') || {}).textContent || '',
        summary: (bState && bState.summaryText) || '' };
    });
    const whenM = held.first.match(/^Hold: next dose not before (\d{1,2} [A-Z][a-z]{2} \d\d:\d\d)$/);
    ok('D26: a 48 mg/L level gives Hold — the verdict\'s first line, the alarm word and icon, before the regimen to resume with',
       !!whenM && held.act === held.first && held.icon && held.alarm && held.before && /IV q\d+h/.test(held.reg), JSON.stringify(held));
    ok('D26: the first dose is not before the hold\'s time, and the level by then is in the alarm tone',
       !!whenM && held.readout.indexOf(whenM[1]) >= 0 && /Hold/.test(held.readout) && held.lvlCls === 'tone-alarm', JSON.stringify(held));
    ok('D26: the screen reader and the copy summary hear the hold', /^Result: Hold: next dose not before /.test(held.said) && /^Hold: next dose not before /.test(held.summary),
       JSON.stringify({ said: held.said, summary: held.summary }));
    const printedH = await h.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).textContent.replace(/\s+/g, ' '); });
    ok('D26: the printed report says Hold', /Hold: next dose not before \d{1,2} [A-Z][a-z]{2} \d\d:\d\d/.test(printedH),
       printedH.slice(printedH.indexOf('Dose recommendation'), printedH.indexOf('Dose recommendation') + 600));

    // Task 2 review: with "Project next doses" ticked under a hold, the projection is drawn
    // (from the resume time; SUITE 44.5d checks the start) and its note and key are shown.
    await h.locator('#b-proj-fwd').check(); await h.waitForTimeout(400);
    const projH = await h.evaluate(() => ({ note: (document.getElementById('b-proj-auc-note') || {}).textContent || '',
      key: (document.getElementById('b-proj-legend') || {}).style.display }));
    ok('D26: under a hold the projection is drawn with its note and key', /^Projected AUC₂₄ \d+ mg·h\/L$/.test(projH.note) && projH.key === '', JSON.stringify(projH));

    // The Trough module, steady-state level mode: the same hold, timed from the fitted decline.
    await h.locator('[data-onclick="k1"]').click();
    await typeInto(h, '#age', '60'); await typeInto(h, '#tbw', '80'); await typeInto(h, '#height', '178'); await typeInto(h, '#scr', '1.0');
    await h.locator('[data-onclick="k9"]').first().click();
    await h.locator('#mode-btn-level').click();
    await typeInto(h, '#dose', '1500');
    await h.locator('#interval').selectOption('8');
    await typeInto(h, '#tinf', '1.5');
    await h.evaluate(() => { const x = document.getElementById('has-level'); if (x && !x.checked) x.click(); });
    await typeInto(h, '#level-val', '45');
    await h.locator('#time-dose-given-date').fill(day(0)); await typeInto(h, '#time-dose-given-time', '0100');
    await h.locator('#time-level-drawn-date').fill(day(0)); await typeInto(h, '#time-level-drawn-time', '0845');
    await h.locator('[data-onclick="k31"]').click(); await h.waitForTimeout(600);
    const tHold = await h.evaluate(() => {
      const v = document.querySelector('#results-content .tx-verdict'), a = v && v.querySelector('.vx-action'), reg = document.getElementById('tx-regimen');
      return { act: a ? a.textContent.replace(/\s+/g, ' ').trim() : '', icon: !!(a && a.querySelector('svg.ic')), alarm: !!(a && a.classList.contains('tone-alarm')),
        before: !!(a && reg && (a.compareDocumentPosition(reg) & Node.DOCUMENT_POSITION_FOLLOWING)),
        said: (document.getElementById('sr-announce') || {}).textContent || '' };
    });
    ok('D26: Trough level mode holds — a 45 mg/L steady-state level on 1.5 g q8h shows Hold and a re-dose time',
       /^Hold: next dose not before \d{1,2} [A-Z][a-z]{2} \d\d:\d\d$/.test(tHold.act) && tHold.icon && tHold.alarm && tHold.before && /^Result: Hold: /.test(tHold.said),
       JSON.stringify(tHold));
    const hAttr = await attributeInjected(h, hProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + hAttr.injected;
    results.problems.push(...hAttr.kept);
    await hctx.close();
  }

  // v3.14.0 (D26), the final whole-branch review (rulings R25, R26). Review Focus 1: an anuric patient
  // with flat levels was told "Hold: next dose not before …" beside "Next: A further level would add
  // little" (C1). Then a newer measured level the fit reads lower (I1), the refusal's hold (I2), and the
  // Trough random-level hold (I4) and level-mode due time (I3). Fictional patients; fixed clock today 10:00.
  {
    const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await actx.newPage();
    const aProblems = watch(a, 'final-review');
    await a.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    const aucRun = async (tag, pt, doses, levels, waitSel) => {
      await a.goto(BASE + `?v=${tag}-` + Date.now(), { waitUntil: 'networkidle' });
      await a.locator('[data-onclick="k2"]').click();
      await typeInto(a, '#b-age', pt.age); await typeInto(a, '#b-tbw', pt.tbw); await typeInto(a, '#b-height', pt.ht); await typeInto(a, '#b-scr', pt.scr);
      await a.locator('[data-onclick="k39"]').click();
      await a.locator('#b-model-btn-goti').click();
      for (let i = 1; i <= doses.length; i++) {
        await a.locator('[data-onclick="k43"]').click();
        await typeInto(a, `#b-dose-mg-${i}`, doses[i - 1][0]); await typeInto(a, `#b-dose-tinf-${i}`, doses[i - 1][1]);
        await a.locator(`#b-dose-date-${i}`).fill(doses[i - 1][2]); await typeInto(a, `#b-dose-time-${i}`, doses[i - 1][3]);
      }
      for (let i = 1; i <= levels.length; i++) {
        await a.locator('[data-onclick="k46"]').click();
        await typeInto(a, `#b-lvl-conc-${i}`, levels[i - 1][0]); await a.locator(`#b-lvl-date-${i}`).fill(levels[i - 1][1]); await typeInto(a, `#b-lvl-time-${i}`, levels[i - 1][2]);
      }
      await a.locator('[data-onclick="k47"]').click(); await a.waitForSelector(waitSel || '#b-results .rec-dose', { timeout: 20000 }); await a.waitForTimeout(300);
      return a.evaluate(() => {
        const t = (s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
        const head = document.querySelector('#b-results .vx-hold-head'), reg = document.getElementById('vx-regimen');
        return { all: t('#b-results'), head: head ? head.textContent.replace(/\s+/g, ' ').trim() : '', headCls: head ? head.className : '',
          icon: !!(head && head.querySelector('svg.ic')), before: !!(head && reg && (head.compareDocumentPosition(reg) & Node.DOCUMENT_POSITION_FOLLOWING)),
          next: t('#b-results .vx-next'), reg: reg ? reg.textContent.replace(/\s+/g, ' ').trim() : '', voi: t('#b-voi'),
          said: t('#sr-announce'), summary: String(bState.summaryText || '') };
      });
    };
    const printed = () => a.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).textContent.replace(/\s+/g, ' '); });
    // C1: 70 M, 70 kg, 175 cm, SCr 8.5 (CrCl 8), Goti; one 2 g dose over 2 h, 100 h ago; levels 52, 51 and 50.2 mg/L.
    const c1 = await aucRun('c1', { age: '70', tbw: '70', ht: '175', scr: '8.5' }, [['2000', '2', day(-4), '06:00']],
      [['52', day(-3), '10:00'], ['51', day(-2), '10:00'], ['50.2', day(0), '09:00']]);
    const c1p = await printed();
    // Wave 2 (the user's ruling U2, 72 h): this flat-levels patient has no resume time within the horizon.
    ok('D26: final review (Review Focus 1): the anuric flat-levels patient — "Hold: recheck a level before the next dose" leads, and Next says it, never "would add little", on screen and in print',
       c1.head === 'Hold: recheck a level before the next dose' && c1.icon && c1.before && c1.next === 'Next Recheck a level before the next dose.'
       && !/would add little/.test(c1.all + c1p) && !incoherent(c1.all) && !incoherent(c1p) && /Recheck a level before the next dose/.test(c1.voi)
       && !/not before/.test(c1.head + c1.summary + c1.said)
       // Wave 2 label fix: the readout's 49.9 is the carried measured level, never called "fitted level", on screen or in print.
       && !/fitted level 49\.9/i.test(c1.all + c1p) && /measured level, carried down the fitted slope, 49\.9 mg\/L/i.test(c1.all) && /Measured level, carried down the fitted slope, 49\.9 mg\/L/.test(c1p),
       JSON.stringify({ head: c1.head, next: c1.next, voi: c1.voi.slice(0, 80), little: /would add little/.test(c1.all + c1p) }));
    ok('D26: final review: the copy summary and the announcement carry the hold, with no clock time',
       /^Hold: recheck a level before the next dose/.test(c1.summary) && /^Result: Hold: recheck a level before the next dose/.test(c1.said)
       && !/\d\d:\d\d/.test(c1.summary.split('. ')[0]), JSON.stringify({ summary: c1.summary, said: c1.said }));
    // Task 21b: the horizon is said from the origin it is counted from (U2: the due time), on the hold line, the
    // readout and the projection's note alike; never "for the next 72 h".
    await a.locator('#b-proj-fwd').check(); await a.waitForTimeout(400);
    const hz = await a.evaluate(() => ({ summary: String(bState.summaryText || ''), said: ((document.getElementById('sr-announce') || {}).textContent || ''),
      why: ((document.querySelector('#b-results .vx-hold-why') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      readout: ((document.getElementById('b-first-readout') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      note: ((document.getElementById('b-proj-auc-note') || {}).textContent || '').trim() }));
    ok('D27: the "recheck a level" horizon is named from the origin counted (now, the due time having passed) on the hold line, the readout, the projection note, Copy summary and the announcement',
       // R51: this patient's dose was due days ago, so the horizon is counted, and named, from now.
       [hz.why, hz.readout, hz.note, hz.summary, hz.said].every(t => /until 72 h from now/.test(t) && !/for the next 72 h|after the dose was due|after the next dose is due/.test(t))
       && /^No projection: /.test(hz.note), JSON.stringify(hz));
    await a.locator('#b-proj-fwd').uncheck(); await a.waitForTimeout(200);
    ok('D26: final review (I5): beside the Hold the severe-renal note says no further dose until a level, with no loading-dose sentence and no clamp that did not happen',
       /No further dose until a level is drawn/.test(c1.all) && !/Give a single weight-based loading dose/.test(c1.all) && !/not the actual 8\b/.test(c1.all),
       c1.all.slice(c1.all.indexOf('Severe renal'), c1.all.indexOf('Severe renal') + 300));
    // U1 (the user's ruling; was I1): 70 M, 80 kg, 185 cm, SCr 9.7 (CrCl 8), Goti; one 1.5 g dose 120 h ago; levels
    // 35, 30.3 and 26.2 mg/L, the last at 09:00. The measured 26.2, carried down the fitted slope, holds the dose.
    const i1 = await aucRun('i1', { age: '70', tbw: '80', ht: '185', scr: '9.7' }, [['1500', '2', day(-5), '10:00']],
      [['35', day(-3), '09:00'], ['30.3', day(-2), '09:00'], ['26.2', day(0), '09:00']]);
    const i1p = await printed();
    const i1why = await a.evaluate(() => ((document.querySelector('#b-results .vx-hold-why') || {}).textContent || '').replace(/\s+/g, ' ').trim());
    ok('D26: final review (U1): a measured 26.2 mg/L the fit reads lower holds the dose, with a resume time; the hold line names the measured basis; Next, summary, announcement and print say it',
       /^Hold: next dose not before \d{1,2} [A-Z][a-z]{2} \d\d:\d\d$/.test(i1.head) && i1.icon && i1.before && /tone-alarm/.test(i1.headCls)
       && /^The measured 26\.2 mg\/L at \d{1,2} [A-Z][a-z]{2} 09:00, carried down the fitted slope, is [\d.]+ mg\/L at /.test(i1why)
       && !/the fit reads it lower|vx-measured-high/.test(i1.all + i1.headCls) && i1.next === 'Next Recheck a level before the next dose.'
       && /^Hold: next dose not before /.test(i1.summary) && /carried down the fitted slope/.test(i1.summary) && /^Result: Hold: next dose not before /.test(i1.said)
       && /Hold: next dose not before/.test(i1p) && !incoherent(i1.all) && !incoherent(i1p),
       JSON.stringify({ head: i1.head, why: i1why.slice(0, 160), next: i1.next, said: i1.said.slice(0, 80) }));
    // k82: a first-dose time past the resume time clears the hold, and the Next line, panel and summary follow it; a time inside it holds again.
    const firstAt = async (d, t) => {
      const open = await a.evaluate(() => document.querySelector('#b-results [data-onclick="k83"]').getAttribute('aria-expanded'));
      if (open !== 'true') { await a.locator('#b-results [data-onclick="k83"]').click(); await a.waitForTimeout(150); }
      { const [yy, mm, dd] = d.split('-'); await a.locator('#b-first-date').focus(); await a.keyboard.type(mm + dd + yy); await a.waitForTimeout(200); }
      await typeInto(a, '#b-first-time', t); await a.locator('#b-first-time').press('Tab'); await a.waitForTimeout(400);
      return a.evaluate(() => ({ hold: ((document.getElementById('b-hold') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
        next: ((document.querySelector('#b-results .vx-next') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
        voi: ((document.getElementById('b-voi') || {}).textContent || '').replace(/\s+/g, ' ').trim(), summary: String(bState.summaryText || '') }));
    };
    const late = await firstAt(day(5), '1200');
    const inside = await firstAt(day(1), '1200');
    ok('D26: final review: a chosen time past the hold clears it and the Next line, panel and summary follow; a time inside it holds again',
       late.hold === '' && !/Recheck a level/.test(late.next + late.voi + late.summary) && /^Next /.test(late.next) && !/Hold: /.test(late.summary)
       && /^Hold: next dose not before/.test(inside.hold) && inside.next === 'Next Recheck a level before the next dose.' && /Recheck a level/.test(inside.voi)
       && /^Hold: next dose not before/.test(inside.summary),
       JSON.stringify({ late: { hold: late.hold.slice(0, 70), next: late.next, summary: late.summary.slice(0, 40) }, inside: { hold: inside.hold.slice(0, 60), next: inside.next } }));
    // U1: a routine peak never holds. The re-reviewer's case: 60 M, 80 kg, 178 cm, SCr 1.0, Buelga; 1.25 g q12h x 4 over
    // 1.5 h, the last at 07:30; a trough of 15 mg/L at 07:00 and a peak of 35 mg/L at 10:00, 1 h after the infusion ended.
    await a.goto(BASE + '?v=peak-' + Date.now(), { waitUntil: 'networkidle' });
    await a.locator('[data-onclick="k2"]').click();
    await typeInto(a, '#b-age', '60'); await typeInto(a, '#b-tbw', '80'); await typeInto(a, '#b-height', '178'); await typeInto(a, '#b-scr', '1.0');
    await a.locator('[data-onclick="k39"]').click();
    const pkWhen = [[day(-2), '19:30'], [day(-1), '07:30'], [day(-1), '19:30'], [day(0), '07:30']];
    for (let i = 1; i <= pkWhen.length; i++) {
      await a.locator('[data-onclick="k43"]').click();
      await typeInto(a, `#b-dose-mg-${i}`, '1250'); await typeInto(a, `#b-dose-tinf-${i}`, '1.5');
      await a.locator(`#b-dose-date-${i}`).fill(pkWhen[i - 1][0]); await typeInto(a, `#b-dose-time-${i}`, pkWhen[i - 1][1]);
    }
    for (const [i, conc, t] of [[1, '15', '07:00'], [2, '35', '10:00']]) {
      await a.locator('[data-onclick="k46"]').click();
      await typeInto(a, `#b-lvl-conc-${i}`, conc); await a.locator(`#b-lvl-date-${i}`).fill(day(0)); await typeInto(a, `#b-lvl-time-${i}`, t);
    }
    await a.locator('[data-onclick="k47"]').click(); await a.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await a.waitForTimeout(300);
    const pk = await a.evaluate(() => ({ all: (document.getElementById('b-results') || {}).textContent.replace(/\s+/g, ' '), said: (document.getElementById('sr-announce') || {}).textContent || '',
      head: !!document.querySelector('#b-results .vx-hold-head'), summary: String(bState.summaryText || '') }));
    ok('D26: final review (U1): a routine peak (35 mg/L an hour after the infusion, trough 15) neither holds nor raises an alarm',
       !pk.head && !/Hold: /.test(pk.all + pk.said + pk.summary) && !/Measured 35/.test(pk.all), JSON.stringify({ head: pk.head, said: pk.said.slice(0, 120) }));
    // I2: the same patient as C1 with one 1.75 g dose: every candidate hard-fails.
    const i2 = await aucRun('i2', { age: '70', tbw: '70', ht: '175', scr: '8.5' }, [['1750', '2', day(-4), '06:00']],
      [['52', day(-3), '08:00'], ['51', day(-2), '08:00'], ['50.2', day(0), '08:00']], '#vx-regimen');
    const i2p = await printed();
    ok('D26: final review (I2): a refusal with levels at or above 20 mg/L leads with "Hold: recheck a level before the next dose", on screen, in the summary, aloud and in print',
       i2.reg === 'No regimen recommended' && i2.head === 'Hold: recheck a level before the next dose' && i2.icon && i2.before
       && /^Hold: recheck a level before the next dose/.test(i2.summary) && /^Result: Hold: recheck a level before the next dose/.test(i2.said)
       && /Hold: recheck a level before the next dose/.test(i2p) && /^Next Recheck a level before the next dose\./.test(i2.next),
       JSON.stringify({ reg: i2.reg, head: i2.head, next: i2.next, said: i2.said.slice(0, 90) }));
    // I4 and I3, the Trough module: 60 M, 80 kg, 178 cm, SCr 1.0.
    await a.locator('[data-onclick="k1"]').click();
    await typeInto(a, '#age', '60'); await typeInto(a, '#tbw', '80'); await typeInto(a, '#height', '178'); await typeInto(a, '#scr', '1.0');
    await a.locator('[data-onclick="k9"]').first().click();
    const txState = () => a.evaluate(() => {
      const v = document.querySelector('#results-content .tx-verdict'), h = v && v.querySelector('.vx-hold-head'), reg = document.getElementById('tx-regimen');
      return { head: h ? h.textContent.replace(/\s+/g, ' ').trim() : '', alarm: !!(h && h.classList.contains('tone-alarm')), icon: !!(h && h.querySelector('svg.ic')),
        before: !!(h && reg && (h.compareDocumentPosition(reg) & Node.DOCUMENT_POSITION_FOLLOWING)), reg: reg ? reg.textContent.replace(/\s+/g, ' ').trim() : '',
        said: (document.getElementById('sr-announce') || {}).textContent || '' };
    });
    // Random level at steady state on q12h: 42 mg/L 9 h after a 1 g dose (about 38 at the due time).
    await a.locator('#mode-btn-randomlevel').click();
    await a.locator('[data-onclick="k28"]').first().click();
    const rlSS = await a.evaluate(() => typeof state !== 'undefined' && state.rlMode);
    await typeInto(a, '#rl-dose', '1000'); await typeInto(a, '#rl-tinf', '1'); await typeInto(a, '#rl-c', '42');
    await a.locator('#rl-dose-time-date').fill(day(0)); await typeInto(a, '#rl-dose-time-time', '0000');
    await a.locator('#rl-draw-time-date').fill(day(0)); await typeInto(a, '#rl-draw-time-time', '0900');
    await a.locator('#rl-tau').selectOption('24');
    await a.locator('#rl-interval').selectOption('12');
    await a.locator('[data-onclick="k31"]').click(); await a.waitForTimeout(500);
    const rl = await txState();
    ok('D26: final review (I4): Trough random level holds — 42 mg/L at 9 h on q12h at steady state shows Hold, the alarm word and icon, before the regimen, and is heard first',
       rlSS === 'steadystate' && /^Hold: next dose not before \d{1,2} [A-Z][a-z]{2} \d\d:\d\d$/.test(rl.head) && rl.alarm && rl.icon && rl.before && /^Result: Hold: /.test(rl.said),
       JSON.stringify(Object.assign({ rlMode: rlSS }, rl)));
    // Level mode: 1.5 g q8h started 01:00, 20.5 mg/L at 08:36 — below 20 before the 09:00 due time: no hold.
    await a.locator('#mode-btn-level').click();
    await typeInto(a, '#dose', '1500'); await a.locator('#interval').selectOption('8'); await typeInto(a, '#tinf', '1.5');
    await a.evaluate(() => { const x = document.getElementById('has-level'); if (x && !x.checked) x.click(); });
    await typeInto(a, '#level-val', '20.5');
    await a.locator('#time-dose-given-date').fill(day(0)); await typeInto(a, '#time-dose-given-time', '0100');
    await a.locator('#time-level-drawn-date').fill(day(0)); await typeInto(a, '#time-level-drawn-time', '0836');
    await a.locator('[data-onclick="k31"]').click(); await a.waitForTimeout(600);
    const lv = await txState();
    ok('D26: final review (I3): Trough level mode does not hold a level that falls below 20 mg/L before the due time (20.5 mg/L at 08:36 on q8h from 01:00)',
       lv.head === '' && !/^Result: Hold/.test(lv.said) && !!lv.reg, JSON.stringify(lv));
    const aAttr = await attributeInjected(a, aProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + aAttr.injected;
    results.problems.push(...aAttr.kept);
    await actx.close();
  }

  // v3.14.0 (D26), engine report C2 and I1; the user's ruling 2: the Trough module obeys AUC
  // Precision's ceilings (2 g a dose, 4.5 g a day, AUC24 700) and gives no empiric maintenance
  // regimen at CrCl under 10 without a level. Fictional patients: 25 M, 95 kg, 185 cm, SCr 0.5
  // (CrCl 303.5) at q8h, which was told 7.5 g a day; and 85 F, 45 kg, 155 cm, SCr 4.5 (CrCl 6.5).
  {
    const cctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const c = await cctx.newPage();
    const cProblems = watch(c, 'ceilings');
    await c.goto(BASE + '?v=pwc-' + Date.now(), { waitUntil: 'networkidle' });
    await c.locator('[data-onclick="k1"]').click();
    const verdictOf = () => c.evaluate(() => {
      const v = document.querySelector('#results-content .tx-verdict'), reg = document.getElementById('tx-regimen');
      const notes = [...document.querySelectorAll('#results-content .note')].map(n => ({ cls: n.className, word: (n.querySelector('.note-word') || {}).textContent || '', text: n.textContent.replace(/\s+/g, ' ') }));
      return { reg: reg ? reg.textContent.replace(/\s+/g, ' ').trim() : '', hold: !!(reg && reg.classList.contains('vx-regimen-hold')),
        dose: !!(v && v.querySelector('.rec-dose')), why: ((v && v.querySelector('.vx-hold')) || {}).textContent || '', notes,
        said: (document.getElementById('sr-announce') || {}).textContent || '' };
    });
    await typeInto(c, '#age', '25'); await typeInto(c, '#tbw', '95'); await typeInto(c, '#height', '185'); await typeInto(c, '#scr', '0.5');
    await c.locator('[data-onclick="k9"]').first().click();
    await c.locator('#init-interval').selectOption('8');
    await c.locator('[data-onclick="k31"]').click(); await c.waitForTimeout(500);
    const arc = await verdictOf();
    const capNote = arc.notes.find(n => /note-alarm/.test(n.cls) && /The target cannot be reached within the conventional ceilings/.test(n.text));
    ok('D26: Trough refuses 7.5 g a day — "No regimen recommended", no dose, the cap-bound alarm',
       arc.reg === 'No regimen recommended' && arc.hold && !arc.dose && !!capNote && /q8h/.test(arc.why) && /^Result: No regimen recommended/.test(arc.said), JSON.stringify(arc).slice(0, 600));
    ok('D26: Trough shows the augmented-clearance caution', arc.notes.some(n => /note-caution/.test(n.cls) && /Augmented renal clearance suspected/.test(n.word) && /CrCl ≈ 303 mL\/min/.test(n.text)),
       JSON.stringify(arc.notes.map(n => n.word)));
    // Task 3 review: under the refusal, the explorer never shows the removed 7.5 g a day as in range.
    const over = await c.evaluate(() => { const th = [...document.querySelectorAll('#results-content .tx-explorer th, #results-content table th')].find(t => /^2\.5 g q8h/.test(t.textContent.trim()));
      const tr = th && th.closest('tr'); return tr ? { text: tr.textContent.replace(/\s+/g, ' ').trim(), cls: tr.className, inRange: tr.querySelectorAll('td.in-range').length, aucCls: (tr.querySelectorAll('td')[2] || {}).className } : null; });
    ok('D26 review: the dose explorer marks 2.5 g q8h over the ceilings, its AUC not in range', !!over && /over 2 g a dose/.test(over.text) && /over 4\.5 g a day/.test(over.text)
       && /is-over/.test(over.cls) && over.aucCls !== 'in-range', JSON.stringify(over));
    // The same patient on random-level mode with an early, low level (CL 12.6 L/h): a refusal too.
    await c.locator('#mode-btn-randomlevel').click();
    await typeInto(c, '#rl-dose', '1000'); await typeInto(c, '#rl-tinf', '1'); await typeInto(c, '#rl-c', '3');
    await c.locator('#rl-dose-time-date').fill(day(0)); await typeInto(c, '#rl-dose-time-time', '0000');
    await c.locator('#rl-draw-time-date').fill(day(0)); await typeInto(c, '#rl-draw-time-time', '0800');
    await c.locator('#rl-tau').selectOption('12');
    await c.locator('[data-onclick="k31"]').click(); await c.waitForTimeout(500);
    const rl = await verdictOf();
    ok('D26: Trough random level renders the refusal with the cap-bound alarm',
       rl.reg === 'No regimen recommended' && rl.hold && !rl.dose && rl.notes.some(n => /note-alarm/.test(n.cls) && /conventional ceilings/.test(n.text)), JSON.stringify(rl).slice(0, 600));
    // I1: CrCl 6.5, no HD, initial mode, no level.
    await c.locator('#mode-btn-initial').click();
    await typeInto(c, '#age', '85'); await typeInto(c, '#tbw', '45'); await typeInto(c, '#height', '155'); await typeInto(c, '#scr', '4.5');
    await c.locator('[data-onclick="k10"]').first().click();
    await c.locator('#init-interval').selectOption('48');
    await c.locator('[data-onclick="k31"]').click(); await c.waitForTimeout(500);
    const sev = await verdictOf();
    ok('D26: Trough withholds at CrCl 6.5 — "No empiric maintenance regimen" with the severe-renal advisory, no dose',
       sev.reg === 'No empiric maintenance regimen' && sev.hold && !sev.dose && /^Result: No empiric maintenance regimen/.test(sev.said)
       && sev.notes.some(n => /note-alarm/.test(n.cls) && /Severe renal impairment \(non-dialysis\) suspected/.test(n.word) && /loading dose/.test(n.text)),
       JSON.stringify(sev).slice(0, 600));
    // Task 4 (models report I4, ruling 8): only sourced numbers — Rec 11's basis and maximum, then measured
    // levels; none of the unsourced 15–20 mg/kg, max 2 g, 24–48 h or q24h–q72h; no Bayesian fit in the Trough module.
    const sevNote = (sev.notes.find(n => /Severe renal impairment/.test(n.word)) || {}).text || '';
    const sevAll = sev.why + ' ' + sevNote;
    ok('D26 Task 4: the Trough severe-renal refusal names Rybak 2020 Rec 11 (actual body weight, at most 3 g), then measured levels; no unsourced number, no Bayesian fit',
       /Rybak 2020 Rec 11/.test(sev.why) && /Rybak 2020 Rec 11/.test(sevNote) && /actual body weight, at most 3 g/.test(sevNote) && /measured level/.test(sev.why) && /measured level/.test(sevNote)
       && !/15\s*[–-]\s*20 mg\/kg|max 2 g|24\s*[–-]\s*48 h|q24h\s*[–-]\s*q72h|Bayesian|re-fit/i.test(sevAll), sevAll.slice(0, 700));
    // Task 3 review (ruling R7): the refusal names the intervals that reach 400-600 within the ceilings.
    // 30 M, 80 kg, 180 cm, SCr 0.7 (CrCl ~175) at q24h: bound at q24h, not at q8h or q12h.
    await typeInto(c, '#age', '30'); await typeInto(c, '#tbw', '80'); await typeInto(c, '#height', '180'); await typeInto(c, '#scr', '0.7');
    await c.locator('[data-onclick="k9"]').first().click();
    await c.locator('#init-interval').selectOption('24');
    await c.locator('[data-onclick="k31"]').click(); await c.waitForTimeout(500);
    const r7 = await verdictOf();
    const r7next = await c.evaluate(() => ((document.querySelector('#results-content .tx-verdict .vx-next') || {}).textContent || ''));
    ok('D26 review: a q24h cap-bound refusal names the shorter intervals that work, at q24h only, with no specialist line and no "obtain a level"',
       r7.reg === 'No regimen recommended' && /IV q8h|IV q12h/.test(r7.why) && r7.notes.some(n => /At q24h the target cannot be reached/.test(n.text))
       && !r7.notes.some(n => /alternative agent|specialist/.test(n.text)) && !/level/i.test(r7next), JSON.stringify({ r7, r7next }).slice(0, 700));
    // 80 F, 45 kg, 155 cm, SCr 2.65 (CrCl ~12) at q24h: the 250 mg lattice steps over the band; only q36h and q48h work.
    await typeInto(c, '#age', '80'); await typeInto(c, '#tbw', '45'); await typeInto(c, '#height', '155'); await typeInto(c, '#scr', '2.65');
    await c.locator('[data-onclick="k10"]').first().click();
    await c.locator('#init-interval').selectOption('24');   // the CrCl readout suggests an interval; choose q24h after it
    await c.locator('[data-onclick="k31"]').click(); await c.waitForTimeout(500);
    const gap = await verdictOf();
    ok('D26 review: a gap refusal at q24h names q36h and q48h, not the dose explorer',
       gap.reg === 'No regimen recommended' && /IV q36h/.test(gap.why) && /IV q48h/.test(gap.why) && !/dose explorer/i.test(gap.why), JSON.stringify(gap).slice(0, 600));
    // Task 4b (ruling R10): the Trough loading dose obeys Rybak 2020 Rec 11 (at most 3,000 mg). Fictional
    // 70 M, 130 kg, 175 cm, SCr 2.0 on the Buelga volume (127 L): 3.25 g before the cap.
    await typeInto(c, '#age', '70'); await typeInto(c, '#tbw', '130'); await typeInto(c, '#height', '175'); await typeInto(c, '#scr', '2.0');
    await c.locator('[data-onclick="k9"]').first().click();
    await c.locator('#vd-model').selectOption('buelga');
    await c.evaluate(() => { const x = document.getElementById('has-ld'); if (x && !x.checked) x.click(); });
    await c.locator('#init-interval').selectOption('24');
    await c.locator('[data-onclick="k31"]').click(); await c.waitForTimeout(500);
    const ldCap = await c.evaluate(() => { const s = document.querySelector('#results-content .tx-ld');
      return s ? { dose: ((s.querySelector('.tx-ld-dose') || {}).textContent || '').trim(), text: s.textContent.replace(/\s+/g, ' ').trim() } : null; });
    ok('D26: the Trough loading dose is capped at 3 g', !!ldCap && ldCap.dose === '3 g IV once' && /Rybak 2020 Rec 11/.test(ldCap.text) && /maximum of 3 g/.test(ldCap.text),
       JSON.stringify(ldCap).slice(0, 700));
    await c.locator('#vd-model').selectOption('vancopk');
    await c.evaluate(() => { const x = document.getElementById('has-ld'); if (x && x.checked) x.click(); });
    const cAttr2 = await attributeInjected(c, cProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + cAttr2.injected;
    results.problems.push(...cAttr2.kept);
    await cctx.close();
  }

  // v3.14.0 (D26), engine report I6 (ruling R14): two levels on the steady-state basis, q12h, 1 g over 1 h,
  // 25.9 mg/L at 2 h and 12.95 mg/L at 56 h. A level later than the interval (plus the 0.5 h trough-timing
  // window) means another dose came in between: refused, naming the times and the interval. The same times
  // after the first dose are accepted. Fictional patient: 25 M, 95 kg, 185 cm, SCr 0.5.
  {
    const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const t = await tctx.newPage();
    const tProblems = watch(t, 'two-level-late');
    await t.goto(BASE + '?v=tll-' + Date.now(), { waitUntil: 'networkidle' });
    await t.locator('[data-onclick="k1"]').click();
    await typeInto(t, '#age', '25'); await typeInto(t, '#tbw', '95'); await typeInto(t, '#height', '185'); await typeInto(t, '#scr', '0.5');
    await t.locator('[data-onclick="k9"]').first().click();
    await t.locator('#mode-btn-twolevels').click();
    await typeInto(t, '#tl-dose', '1000'); await typeInto(t, '#tl-tinf', '1'); await t.locator('#tl-tau').selectOption('12');
    await typeInto(t, '#tl-c1', '25.9'); await typeInto(t, '#tl-c2', '12.95');
    await t.locator('#tl-dose-time-date').fill(day(0)); await typeInto(t, '#tl-dose-time-time', '0000');
    await t.locator('#tl-t1-time-date').fill(day(0)); await typeInto(t, '#tl-t1-time-time', '0200');
    await t.locator('#tl-t2-time-date').fill(day(2)); await typeInto(t, '#tl-t2-time-time', '0800');
    await t.locator('[data-onclick="k25"]').click();
    await t.locator('#tl-cur-tau').selectOption('12');
    await t.locator('[data-onclick="k31"]').click(); await t.waitForTimeout(500);
    const fe = (await t.locator('#fe-trough').textContent().catch(() => '')).replace(/\s+/g, ' ');
    ok('D26: two levels at steady state, Level 2 at 56 h on a q12h interval — refused, naming the times and the interval',
       /Level 2 was drawn later than the 12 h interval/.test(fe) && /Level 2 at 56\.0 h/.test(fe) && /before the next dose/.test(fe), fe.slice(0, 500));
    ok('D26: no regimen or volume is shown for the late level', (await t.locator('#results-content .rec-dose').count()) === 0);
    await t.locator('[data-onclick="k24"]').click();
    await t.locator('[data-onclick="k31"]').click(); await t.waitForTimeout(500);
    const fe2 = await t.locator('#fe-trough').isVisible().catch(() => false);
    ok('D26: the same levels on the first-dose basis are accepted', !fe2 && (await t.locator('#results-content .tx-verdict, #results-content .tx-regimen, #tx-regimen').count()) > 0);
    const tAttr = await attributeInjected(t, tProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + tAttr.injected;
    results.problems.push(...tAttr.kept);
    await tctx.close();
  }

  // v3.12.0 (D23): IV vancomycin on peritoneal dialysis, typed in. A fictional CCPD patient
  // (61 kg at the load, 63 kg now, cycler 21:00 x 9.5 h), on a fixed clock (today 10:00) so the
  // answer cannot depend on the time of day.
  {
    const pctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pd = await pctx.newPage();
    const pdProblems = watch(pd, 'pd');
    await pd.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await pd.goto(BASE + '?v=pwpd-' + Date.now(), { waitUntil: 'networkidle' });
    await pd.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await pd.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    await typeInto(pd, '#tbw', '63');
    await pd.selectOption('#pd-modality', 'ccpd');
    await typeInto(pd, '#pd-start', '2100'); await typeInto(pd, '#pd-hours', '9.5'); await typeInto(pd, '#pd-exchanges', '5'); await typeInto(pd, '#pd-fill', '2');
    await pd.selectOption('#pd-prior', 'no'); await pd.selectOption('#pd-urine', 'anuric');
    await typeInto(pd, '#pd-load-kg', '61');
    await pd.locator('[data-goal-for="pd"] [data-onclick="k85"][data-arg="10|15"]').click();
    const pdDose = async (n, mg, tinf, d, t) => { await pd.locator('[data-onclick="k86"]').click(); await typeInto(pd, `#pd-dose-mg-${n}`, mg); await typeInto(pd, `#pd-dose-tinf-${n}`, tinf); await pd.locator(`#pd-dose-date-${n}`).fill(d); await typeInto(pd, `#pd-dose-time-${n}`, t); };
    const pdLvl = async (n, c, d, t) => { await pd.locator('[data-onclick="k88"]').click(); await typeInto(pd, `#pd-lvl-conc-${n}`, c); await pd.locator(`#pd-lvl-date-${n}`).fill(d); await typeInto(pd, `#pd-lvl-time-${n}`, t); };
    await pdDose(1, '1250', '1.5', day(-4), '0410'); await pdLvl(1, '12.4', day(-2), '0700');
    await pdDose(2, '500', '1', day(-2), '0900'); await pdLvl(2, '14.8', day(-1), '0715');
    const pdRun = async () => { await pd.locator('[data-onclick="k31"]').click(); await pd.waitForSelector('#results-content .pd-verdict', { timeout: 20000 }); await pd.waitForTimeout(250); };
    const pdRead = () => pd.evaluate(() => {
      const t = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const rec = document.querySelector('#results-content tr.is-rec th');
      return { verdict: t('#results-content .pd-verdict'), rec: rec ? rec.textContent.replace(/\s+/g, ' ').trim() : '',
        decline: t('#pd-decline'), notes: t('#results-content .tx-notes'),
        cyc: document.querySelectorAll('#results-content svg .pd-cycler').length, lv: document.querySelectorAll('#results-content svg .pd-lv').length };
    });
    const mgOf = (v) => { const m = v.match(/Give ([\d.]+) (g|mg) IV/); return m ? (m[2] === 'g' ? +m[1] * 1000 : +m[1]) : 0; };
    await pdRun();
    const p1 = await pdRead();
    ok('PD: the fictional CCPD patient gets an answer — a dose or none, the expected level at the next draw, and when to draw it',
       /^(Give [\d.]+ (g|mg) IV|No dose today)/.test(p1.verdict) && /Expected [\d.]+–[\d.]+ mg\/L at/.test(p1.verdict) && /Draw the next level/.test(p1.verdict), p1.verdict.slice(0, 300));
    {
      const paper = await pd.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
      ok('D26: print says not clinically validated (PD result)', /Peritoneal|peritoneal/.test(paper) && /not clinically validated/.test(paper) && /Clinician judgment required/.test(paper), paper.slice(-300));
      await pd.goto(BASE + '?v=pwpd-empty-' + Date.now(), { waitUntil: 'networkidle' });
      await pd.locator('.module-tab', { hasText: 'Trough' }).first().click();
      const empty = await pd.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
      ok('D26: print says not clinically validated (empty state)', /not clinically validated/.test(empty) && /Clinician judgment required/.test(empty), empty.slice(-300));
      await pd.goto(BASE + '?v=pwpd-empty2-' + Date.now(), { waitUntil: 'networkidle' });
      await pd.locator('.module-tab', { hasText: 'AUC' }).first().click();
      const empty2 = await pd.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
      ok('D26: print says not clinically validated (empty AUC)', /not clinically validated/.test(empty2), empty2.slice(-300));
      await pd.goto(BASE + '?v=pwpd-back-' + Date.now(), { waitUntil: 'networkidle' });
      await pd.locator('.module-tab', { hasText: 'Trough' }).first().click();
      await pd.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
      await typeInto(pd, '#tbw', '63');
      await pd.selectOption('#pd-modality', 'ccpd');
      await typeInto(pd, '#pd-start', '2100'); await typeInto(pd, '#pd-hours', '9.5'); await typeInto(pd, '#pd-exchanges', '5'); await typeInto(pd, '#pd-fill', '2');
      await pd.selectOption('#pd-prior', 'no'); await pd.selectOption('#pd-urine', 'anuric');
      await typeInto(pd, '#pd-load-kg', '61');
      await pd.locator('[data-goal-for="pd"] [data-onclick="k85"][data-arg="10|15"]').click();
      await pdDose(1, '1250', '1.5', day(-4), '0410'); await pdLvl(1, '12.4', day(-2), '0700');
      await pdDose(2, '500', '1', day(-2), '0900'); await pdLvl(2, '14.8', day(-1), '0715');
      await pdRun();
    }
    ok('PD: the second interval is flagged early; the options mark the recommendation; the chart shows the levels and cycler nights',
       /within 24 h of a dose ending/.test(p1.decline) && (mgOf(p1.verdict) ? p1.rec.startsWith(p1.verdict.match(/Give ([\d.]+ (?:g|mg))/)[1]) : p1.rec === 'No dose') && p1.lv === 2 && p1.cyc >= 1, JSON.stringify(p1).slice(0, 400));
    {
      // D27 (UI review I5, Task 20a): the PD answer is announced once per run, never again on a resize.
      const said = await pd.evaluate(() => (document.getElementById('sr-announce') || {}).textContent || '');
      await pd.evaluate(() => { document.getElementById('sr-announce').textContent = ''; });
      await pd.setViewportSize({ width: 1100, height: 900 }); await pd.waitForTimeout(500);
      const again = await pd.evaluate(() => (document.getElementById('sr-announce') || {}).textContent || '');
      await pd.setViewportSize({ width: 1280, height: 900 }); await pd.waitForTimeout(500);
      ok('D27: PD announces its answer once per run (and not again on resize)',
         /^Result: /.test(said) && /(Give [\d.]+ (g|mg) IV|No dose today)/.test(said) && /Expected [\d.]+–[\d.]+ mg\/L at/.test(said) && again === '', JSON.stringify({ said: said.slice(0, 200), again }));
    }
    {
      // D27 (UI review I7, Task 20a): the PD chart names its unit, labels a value at or above the drawn
      // maximum, shows every legend swatch (a hairline border and a box), and names the pre-dose decline.
      const ch = await pd.evaluate(() => {
        const svg = document.querySelector('#results-content svg.pd-chart'), v = state.pdView;
        const labels = [...svg.querySelectorAll('text.pd-axl')].map(t => t.textContent.trim());
        const nums = labels.filter(t => /^\d+(\.\d+)?$/.test(t)).map(Number);
        const peak = Math.max(...v.a.curve.map(p => p.hi), ...v.input.course.levels.map(l => l.conc), v.a.goal.max);
        const sw = ['pd-lg-goal', 'pd-lg-cyc', 'pd-lg-band', 'pd-lg-lv'].map(c => { const el = document.querySelector('#results-content .lg.' + c);
          if (!el) return { c, missing: true };
          const cs = getComputedStyle(el); return { c, h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width, bw: parseFloat(cs.borderTopWidth), bc: cs.borderTopColor, bs: cs.borderTopStyle }; });
        return { unit: labels.includes('mg/L'), maxTick: Math.max(...nums), peak, sw,
          legend: [...document.querySelectorAll('#results-content .tx-legend .legend-item')].map(e => e.textContent.trim()) };
      });
      // The goal 15-20 with the projection peaking at 20.6: the axis still labels a value at or above 20.6.
      const hi = await pd.evaluate(() => {
        const v = state.pdView, m = Math.max(...v.a.curve.map(p => p.hi)), k = 20.6 / m;
        const a2 = Object.assign({}, v.a, { goal: { min: 15, max: 20 }, curve: v.a.curve.map(p => ({ t: p.t, lo: p.lo * k, hi: p.hi * k })) });
        const inp2 = Object.assign({}, v.input, { course: Object.assign({}, v.input.course, { levels: v.input.course.levels.map(l => Object.assign({}, l, { conc: Math.min(l.conc, 14) })) }) });
        const box = document.createElement('div'); box.innerHTML = pdChartSVG(a2, inp2, v.nowH, 600);
        const labels = [...box.querySelectorAll('text.pd-axl')].map(t => t.textContent.trim()), nums = labels.filter(t => /^\d+$/.test(t)).map(Number);
        const ys = [...box.querySelectorAll('text.pd-axl')].filter(t => /^\d+$/.test(t.textContent.trim())).map(t => +t.getAttribute('y'));
        const cap = [...box.querySelectorAll('text.pd-axl')].find(t => t.textContent.trim() === 'mg/L'), capY = +cap.getAttribute('y');
        return { labels, maxTick: Math.max(...nums), capClear: ys.every(y => y - 9 > capY + 1), peak: 20.6 };
      });
      ok('D27: PD chart: goal 15-20 with a 20.6 peak still labels a value at or above the peak, clear of the mg/L caption', hi.maxTick >= hi.peak && hi.capClear, JSON.stringify(hi));
      ok('D27: PD chart: a mg/L caption, a tick at or above the drawn maximum, visible swatches, the decline named',
         ch.unit && ch.maxTick >= ch.peak && ch.sw.every(x => !x.missing && x.h >= 8 && x.w >= 8 && (x.c === 'pd-lg-lv' || (x.bw >= 1 && x.bs === 'solid' && x.bc !== 'rgba(0, 0, 0, 0)')))
         && ch.legend.some(t => /decline/i.test(t)), JSON.stringify(ch));
    }
    const pdD24 = await pd.evaluate(() => { const svg = document.querySelector('#results-content svg.pd-chart'), txt = svg && svg.querySelector('text');
      return { px: svg && txt ? +(parseFloat(getComputedStyle(txt).fontSize) * svg.getBoundingClientRect().width / svg.viewBox.baseVal.width).toFixed(1) : 0,
        hidden: ['amp-section', 'section-renal', 'section-ld'].map(id => !document.getElementById(id).offsetParent),
        verdict: document.querySelector('#results-content .pd-verdict').textContent.replace(/\s+/g, ' '),
        notes: ((document.querySelector('#results-content .tx-notes') || {}).textContent || '') }; });
    ok('D24 PD: chart text at 12 px on screen; no amputation, creatinine or loading-dose blocks; the draw is the AM labs, no cycler wording',
       pdD24.px >= 11.9 && pdD24.hidden.every(Boolean) && !/cycler|see below/i.test(pdD24.verdict) && /with AM labs/.test(pdD24.verdict) && !/Draw after the cycler/.test(pdD24.notes), JSON.stringify(pdD24).slice(0, 300));
    const printed = await pd.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return (document.getElementById('print-report') || {}).innerHTML || ''; });
    ok('PD: the weight change is said; print carries the answer and its chart',
       /Weight changed since the load/.test(p1.notes) && /pd-verdict/.test(printed) && /pd-chart/.test(printed), p1.notes.slice(0, 200));
    await pd.locator('[data-goal-for="pd"] [data-onclick="k85"][data-arg="15|20"]').click(); await pdRun();
    const p2 = await pdRead();
    ok('PD: a 15–20 goal asks for more than 10–15', mgOf(p2.verdict) > mgOf(p1.verdict), `${mgOf(p1.verdict)} → ${mgOf(p2.verdict)}`);
    await pd.locator('#pd-ip').check(); await pdRun();
    ok('PD: intraperitoneal vancomycin as well is refused', /Intraperitoneal vancomycin as well/.test((await pdRead()).verdict));
    await pd.locator('#pd-ip').uncheck();
    await pd.setViewportSize({ width: 375, height: 812 }); await pdRun();
    const pw = await pd.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
    ok('PD at 375 px: no horizontal overflow', pw.sw <= pw.iw, JSON.stringify(pw));
    await pd.setViewportSize({ width: 1280, height: 900 });
    await pd.locator('.module-tab', { hasText: 'AUC' }).first().click();
    await pd.locator('#b-rrt').selectOption('pd');   // D28: the selector replaced the #b-pd box
    await pd.locator('[data-onclick="k47"]').click(); await pd.waitForTimeout(300);
    const refusal = await pd.evaluate(() => ((document.getElementById('b-results') || {}).textContent || '').replace(/\s+/g, ' '));
    await pd.locator('#b-results [data-onclick="k93"]').click(); await pd.waitForTimeout(200);
    const opened = await pd.evaluate(() => ({ on: document.querySelector('.app-shell:not(#app-shell-bayesian) > .panel-left').dataset.mode === 'pd' && document.getElementById('t-rrt').value === 'pd', shown: !!document.getElementById('section-pd').offsetParent }));
    ok('AUC Precision refuses a PD patient; its link opens the PD mode', /On peritoneal dialysis/.test(refusal) && opened.on && opened.shown, refusal.slice(0, 160) + ' ' + JSON.stringify(opened));
    const pAttr = await attributeInjected(pd, pdProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + pAttr.injected;
    results.problems.push(...pAttr.kept);
    await pctx.close();
  }

  // v3.13.0 (D24): the workstation, 1280 × 800. A fictional class-3 obese patient (140 kg,
  // 180 cm, BMI 43.2) on Buelga, so the model mismatch shows; the D1/D2 course above.
  {
    const wctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const w = await wctx.newPage();
    const wProblems = watch(w, 'workstation');
    await w.goto(BASE + '?v=pwws-' + Date.now(), { waitUntil: 'networkidle' });
    await w.locator('[data-onclick="k2"]').click();
    await typeInto(w, '#b-age', '55'); await typeInto(w, '#b-tbw', '140'); await typeInto(w, '#b-height', '180'); await typeInto(w, '#b-scr', '1.0');
    await w.locator('[data-onclick="k39"]').click();
    const tiles = () => w.evaluate(() => [...document.querySelectorAll('#b-model-toggle .model-opt')]
      .map(b => b.id.replace('b-model-btn-', '') + ':' + b.classList.contains('is-suggested') + ':' + b.classList.contains('active')).join(','));
    const t0 = await tiles();
    ok('D24: BMI 43 marks Hughes 2024 as suggested on its tile and leaves Buelga chosen', t0 === 'buelga:false:true,goti:false:false,hughes:true:false,gotihd:false:false', t0);
    await enterCourse(w);
    await w.locator('[data-onclick="k43"]').click();
    const f5 = await w.evaluate(() => document.activeElement && document.activeElement.id);
    ok('D24: + Add dose puts the cursor in the new row', f5 === 'b-dose-mg-5', f5);
    await w.locator('[data-onclick="k61"][data-arg="5"]').click();
    const lay = await w.evaluate(() => { const pl = document.querySelector('#app-shell-bayesian > .panel-left'), run = pl.querySelector('.panel-actions [data-onclick="k47"]').getBoundingClientRect();
      return { pos: getComputedStyle(pl).position, own: pl.scrollHeight > pl.clientHeight, runBottom: Math.round(run.bottom), h: innerHeight,
        clearBesideRun: !pl.querySelector('.panel-actions [data-onclick="k48"]') }; });
    ok('D24: the input column scrolls on its own; Run is pinned on screen at its foot; Clear is not beside it',
       lay.pos === 'sticky' && lay.own && lay.runBottom <= lay.h && lay.clearBesideRun, JSON.stringify(lay));
    await w.locator('[data-onclick="k47"]').click();
    await w.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await w.waitForTimeout(600);
    const a1 = await w.evaluate(() => { const t = (q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const reg = document.getElementById('ev-regimens');
      return { dose: t('#b-results .vx-regimen'), y: Math.round(scrollY), mm: t('#b-results .vx-mismatch'), gist: t('#ev-models .ev-gist'),
        regOpen: !!reg && reg.open, regGist: t('#ev-regimens .ev-gist'), mathGuide: !!document.querySelector('#ev-math .guideline-line'),
        regGuide: !!document.querySelector('#ev-regimens .guideline-line'), print: !!document.querySelector('#b-results .vx-actions [data-onclick="k0"]') }; });
    ok('D24: a run leaves the window where it was (the answer is beside the inputs)', a1.y === 0, a1.y);
    ok('D24: the model mismatch is one line in the confidence slot and leads the Models gist',
       /Hughes 2024 is fitted to class 3 obesity \(BMI 43\.2\); this result uses Buelga 2005\./.test(a1.mm) && /^Suggested: Hughes 2024 · /.test(a1.gist), JSON.stringify([a1.mm, a1.gist]));
    ok('D24: Regimens opens closed, its gist naming the band count and the recommendation; the guideline line is in Show the math',
       !a1.regOpen && /^\d+ within 400–600 · recommended [\d.]+ (g|mg) IV q\d+h$/.test(a1.regGist) && a1.mathGuide && !a1.regGuide, JSON.stringify(a1));
    // The Regimens pick: a cell other than the recommendation.
    await w.locator('#ev-regimens > summary').click();
    const cell = w.locator('#b-results .mx-cell.mx-in:not(.is-rec)').first();
    const arg = await cell.getAttribute('data-arg');
    await cell.click(); await w.waitForTimeout(400);
    const pick = await w.evaluate((arg) => { const c = document.querySelector(`.mx-cell[data-arg="${arg}"]`), r = document.getElementById('b-tink-result');
      return { pressed: c.getAttribute('aria-pressed'), word: (c.querySelector('.mx-trying') || {}).textContent || '', explore: document.getElementById('ev-explore').open,
        shown: !!r && r.style.display !== 'none' && r.offsetParent !== null, said: document.getElementById('sr-announce').textContent,
        others: document.querySelectorAll('.mx-cell[aria-pressed="true"]').length, dose: document.getElementById('b-tink-dose').value }; }, arg);
    ok('D24: a picked Regimens cell is pressed, says "trying", opens Explore with the result, and is announced',
       pick.pressed === 'true' && pick.word === 'trying' && pick.explore && pick.shown && /^Trying /.test(pick.said) && pick.others === 1 && pick.dose === arg.split('|')[0], JSON.stringify(pick));
    // Enter in Explore previews; it used to recalculate and close the section.
    await w.evaluate(() => { document.getElementById('ev-explore').dataset.mark = 'kept'; });
    await typeInto(w, '#b-tink-dose', '1250'); await w.locator('#b-tink-dose').press('Enter'); await w.waitForTimeout(400);
    const ent = await w.evaluate(() => { const e = document.getElementById('ev-explore'); return { kept: !!e && e.dataset.mark === 'kept', open: !!e && e.open,
      res: ((document.getElementById('b-tink-result') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 80) }; });
    ok('D24: Enter in Explore previews the dose and keeps the section open', ent.kept && ent.open && /AUC/.test(ent.res), JSON.stringify(ent));
    // Enter in the profile name saves.
    await typeInto(w, '#profile-label-input', 'WS fictional'); await w.locator('#profile-label-input').press('Enter'); await w.waitForTimeout(300);
    const prof = await w.evaluate(() => ({ kept: (document.getElementById('ev-explore') || {}).dataset?.mark === 'kept',
      listed: [...document.querySelectorAll('#profile-list .profile-item')].some(e => /WS fictional/.test(e.textContent)),
      status: ((document.querySelector('#app-shell-bayesian .profile-status') || {}).textContent || '').trim() }));
    ok('D24: Enter in the profile name saves the profile and runs nothing', prof.kept && prof.listed && /^Saved/.test(prof.status), JSON.stringify(prof));
    // The Regimens grid: the trough figure and a blocked cell read at 4.5:1 or better.
    const cr = await w.evaluate(() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
      const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
      const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const paper = rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3);
      const out = {};
      for (const k of ['mx-in', 'mx-sub-b', 'mx-supra', 'mx-blocked']) {
        const c = document.querySelector(`#b-results .mx-cell.${k}`); if (!c) continue;
        const bg = over(rgba(getComputedStyle(c).backgroundColor), paper), tr = c.querySelector('.mx-tr');
        out[k] = +ratio(over(rgba(getComputedStyle(tr).color), bg), bg).toFixed(2);
      }
      return out; });
    ok('D24: Regimens trough figures and blocked cells pass 4.5:1', Object.keys(cr).length >= 2 && Object.values(cr).every(x => x >= 4.5), JSON.stringify(cr));
    // Clear, then Undo: the course comes back and gives the same answer.
    await w.locator('[data-onclick="k48"]').click(); await w.waitForTimeout(200);
    const cleared = await w.evaluate(() => ({ age: document.getElementById('b-age').value, rows: document.querySelectorAll('[id^="b-dose-row-"]').length,
      undo: !!document.querySelector('#undo-auc [data-onclick="k97"]') }));
    await w.locator('#undo-auc [data-onclick="k97"]').click(); await w.waitForTimeout(300);
    const back = await w.evaluate(() => ({ age: document.getElementById('b-age').value, rows: document.querySelectorAll('[id^="b-dose-row-"]').length,
      lvl: (document.getElementById('b-lvl-conc-1') || {}).value, male: document.querySelector('[data-onclick="k39"]').classList.contains('active'),
      rb: ((document.getElementById('course-rb-dose-3') || {}).textContent || '').trim() }));
    ok('D24: Clear all fields empties the form and offers Undo; Undo puts every row and value back',
       cleared.age === '' && cleared.rows === 0 && cleared.undo && back.age === '55' && back.rows === 4 && back.lvl === '15.2' && back.male && /after dose/.test(back.rb), JSON.stringify([cleared, back]));
    await w.locator('[data-onclick="k47"]').click();
    await w.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await w.waitForTimeout(400);
    const again = await w.evaluate(() => ((document.querySelector('#b-results .vx-regimen') || {}).textContent || '').replace(/\s+/g, ' ').trim());
    ok('D24: the restored form gives the same answer', again === a1.dose, `${a1.dose} → ${again}`);
    // The final review's paths (2026-11-10). A serial SCr row (no ids) survives Clear and Undo.
    await w.locator('[data-onclick="k42"]').click();
    await w.locator('#b-scr-tbody tr:last-child .b-scr-u').fill('1.4');   // the row's field (D35); .b-scr-val is its canonical host
    await w.locator('[data-onclick="k48"]').click(); await w.locator('#undo-auc [data-onclick="k97"]').click(); await w.waitForTimeout(200);
    const scrBack = await w.evaluate(() => (document.querySelector('#b-scr-tbody tr:last-child .b-scr-val') || {}).value);
    ok('D24 review: a serial SCr value comes back with Undo', scrBack === '1.4', scrBack);
    // Loading a profile ends the Undo, so a cleared form can never be restored over a loaded one.
    await w.locator('[data-onclick="k48"]').click();
    await w.locator('#app-shell-bayesian .profile-item-btn.load').first().click(); await w.waitForTimeout(300);
    ok('D24 review: loading a profile ends the Undo', (await w.locator('[data-onclick="k97"]').count()) === 0);
    // Trough: a cleared form leaves no CrCl override active; Undo brings it back consistent.
    await w.locator('[data-onclick="k1"]').click();
    await w.locator('#crcl-override-on').check(); await typeInto(w, '#crcl-override-val', '30');
    const aucMg = await w.evaluate(() => (document.getElementById('b-dose-mg-1') || {}).value);
    await w.locator('[data-onclick="k32"]').click(); await w.waitForTimeout(200);
    const ov1 = await w.evaluate(() => ({ box: document.getElementById('crcl-override-on').checked, on: crclOverride.on, auc: (document.getElementById('b-dose-mg-1') || {}).value }));
    await w.locator('#undo-trough [data-onclick="k97"]').click(); await w.waitForTimeout(200);
    const ov2 = await w.evaluate(() => ({ box: document.getElementById('crcl-override-on').checked, on: crclOverride.on, v: crclOverride.value }));
    ok('D24 review: Clear leaves no CrCl override active and leaves the AUC form alone; Undo restores the override with its box',
       !ov1.box && !ov1.on && ov1.auc === aucMg && !!aucMg && ov2.box && ov2.on && ov2.v === 30, JSON.stringify({ ov1, ov2, aucMg }));
    await w.locator('[data-onclick="k2"]').click(); await w.locator('[data-onclick="k43"]').click();
    const dupes = await w.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map(e => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); });
    ok('D24 review: a row added after the Trough Undo has a unique id', dupes.length === 0, JSON.stringify(dupes.slice(0, 5)));
    await w.screenshot({ path: path.join(OUT, 'desktop-1280-workstation.png') });
    const wAttr = await attributeInjected(w, wProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + wAttr.injected;
    results.problems.push(...wAttr.kept);
    await wctx.close();
  }

  // D27 (models review I3, Task 18): Hughes 2024 was built in the ranges of its Table 1 (p. 578). A fictional
  // 25 M, 200 kg, 185 cm, SCr 0.5 on Hughes has CrCl on fat-free mass 307 (built in 13-255): one caution line in
  // the confidence slot says so. A 92 M, 230 kg, 175 cm (BMI 75.1), SCr 2.8 is outside on four covariates: still
  // one line, and the Models gist does not suggest the model in use. The 45 M, 140 kg, 175 cm, SCr 1.0 patient
  // (103) gets none. The D1/D2 course.
  {
    const octx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const o = await octx.newPage();
    const oProblems = watch(o, 'hughes-range');
    await o.goto(BASE + '?v=pwhr-' + Date.now(), { waitUntil: 'networkidle' });
    await o.locator('[data-onclick="k2"]').click();
    await typeInto(o, '#b-age', '25'); await typeInto(o, '#b-tbw', '200'); await typeInto(o, '#b-height', '185'); await typeInto(o, '#b-scr', '0.5');
    await o.locator('[data-onclick="k39"]').click();
    await o.locator('#b-model-btn-hughes').click();
    await enterCourse(o);
    const slot = () => o.evaluate(() => {
      const mm = [...document.querySelectorAll('#b-results .vx-mismatch')];
      return { n: mm.length, text: mm.map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '),
        inConf: mm.every(e => !!e.closest('.vx-conf')), caution: mm.every(e => e.classList.contains('tone-caution') && !!e.querySelector('svg.ic')),
        alarm: mm.some(e => e.classList.contains('tone-alarm')), gist: ((document.querySelector('#ev-models .ev-gist') || {}).textContent || '').trim() };
    });
    // Each run starts from an empty answer, so the wait is for this run's result, not the last one.
    const run = async () => {
      await o.evaluate(() => { document.getElementById('b-results').innerHTML = ''; });
      await o.locator('[data-onclick="k47"]').click();
      await o.waitForSelector('#b-results .vx-conf', { timeout: 20000 }); await o.waitForTimeout(300);
      return slot();
    };
    const out = await run();
    ok('D27: Hughes out-of-population line: CrCl on fat-free mass above the built range is one caution line in the confidence slot',
       out.n === 1 && out.inConf && out.caution && !out.alarm
       && /^Hughes 2024 was built in patients with CrCl on fat-free mass 13–255 mL\/min; this patient's CrCl on fat-free mass \(307 mL\/min\) is above that range\.$/.test(out.text)
       && !/^Suggested:/.test(out.gist), JSON.stringify(out));
    await typeInto(o, '#b-age', '92'); await typeInto(o, '#b-tbw', '230'); await typeInto(o, '#b-height', '175'); await typeInto(o, '#b-scr', '2.8');
    const four = await run();
    ok('D27: Hughes out-of-population line: four covariates outside the range are one sentence; the gist does not suggest Hughes on Hughes',
       four.n === 1 && four.inConf && four.caution && !four.alarm
       && /^Hughes 2024 was built in patients with weight 91\.6–218 kg, BMI 40–70\.3, age 24\.2–89\.3 years and serum creatinine 0\.4–2\.51 mg\/dL; this patient's weight \(230 kg\), BMI \(75\.1\), age \(92 years\) and serum creatinine \(2\.8 mg\/dL\) are above those ranges\.$/.test(four.text)
       && !!four.gist && !/Suggested/.test(four.gist), JSON.stringify(four));
    await typeInto(o, '#b-age', '45'); await typeInto(o, '#b-tbw', '140'); await typeInto(o, '#b-height', '175'); await typeInto(o, '#b-scr', '1.0');
    const inRange = await run();
    ok('D27: Hughes out-of-population line: an in-range Hughes patient gets none', inRange.n === 0, JSON.stringify(inRange));
    const oAttr = await attributeInjected(o, oProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + oAttr.injected;
    results.problems.push(...oAttr.kept);
    await octx.close();
  }

  // v3.17.0 (the user's ruling 2026-11-17): from BMI 39 to 40 Hughes 2024 is a comparator in Models, shown and
  // marked, never counted. The audit patient, fictional: 41 F, 119 kg, 172.7 cm (BMI 39.9), SCr 0.7, on Goti, with
  // the D1/D2 course and its one level.
  {
    const qctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const q = await qctx.newPage();
    const qProblems = watch(q, 'hughes-comparator');
    await q.goto(BASE + '?v=pwhc-' + Date.now(), { waitUntil: 'networkidle' });
    await q.locator('[data-onclick="k2"]').click();
    await typeInto(q, '#b-age', '41'); await typeInto(q, '#b-tbw', '119'); await typeInto(q, '#b-height', '172.7'); await typeInto(q, '#b-scr', '0.7');
    await q.locator('[data-onclick="k40"]').click();
    await q.locator('#b-model-btn-goti').click();
    await enterCourse(q);
    await q.locator('[data-onclick="k47"]').click();
    await q.waitForSelector('#b-results .vx-conf', { timeout: 20000 }); await q.waitForTimeout(300);
    const m = await q.evaluate(() => {
      const rows = [...document.querySelectorAll('#ev-models .ev-table tbody th')].map(e => e.textContent.trim());
      return { rows, gist: ((document.querySelector('#ev-models .ev-gist') || {}).textContent || '').trim(),
        notes: [...document.querySelectorAll('#ev-models .ev-note')].map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '),
        conf: ((document.querySelector('#b-results .vx-conf') || {}).textContent || '').replace(/\s+/g, ' ') };
    });
    ok('v3.17.0: at BMI 39.9 on Goti, Models shows Hughes as a comparator, says why, and counts two priors; the confidence line does not name it',
       m.rows.includes('Hughes 2-comp · FFM · comparator') && m.rows.some(r => /^Goti 2-comp · in use$/.test(r)) && /spread across 2$/.test(m.gist)
       && /Hughes 2-comp · FFM: validated at BMI ≥ 40; this patient is 39\.9, so it is shown as a comparator and not counted in the spread\./.test(m.notes)
       && !/Hughes/.test(m.conf), JSON.stringify(m).slice(0, 700));
    // v3.18.0: the same patient before any level (the level row removed): Models compares each model's population
    // estimate on the regimen, with the daily dose each gives for AUC₂₄ 500; confidence stays "Population estimate".
    await q.locator('[data-onclick="k62"][data-arg="1"]').click();
    await q.evaluate(() => { document.getElementById('b-results').innerHTML = ''; });
    await q.locator('[data-onclick="k47"]').click();
    await q.waitForSelector('#b-results #ev-models', { timeout: 20000 }); await q.waitForTimeout(300);
    const pre = await q.evaluate(() => {
      const heads = [...document.querySelectorAll('#ev-models .ev-table thead th')].map(e => e.textContent.trim());
      const rows = [...document.querySelectorAll('#ev-models .ev-table tbody tr')].map(tr => [...tr.children].map(c => c.textContent.trim()));
      return { heads, rows, gist: ((document.querySelector('#ev-models .ev-gist') || {}).textContent || '').trim(),
        lead: ((document.querySelector('#ev-models .ev-lead') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
        conf: ((document.querySelector('#b-results .vx-conf') || {}).textContent || '').replace(/\s+/g, ' ') };
    });
    const doseOf = (lab) => (pre.rows.find(r => r[0] === lab) || [])[3];
    ok('v3.18.0: before any level, Models compares each model\'s population estimate: the daily dose for AUC₂₄ 500 is 2.6 g/day on Goti, 4.6 on Buelga, 3.2 on Crass 2018 and 2.5 on the Hughes comparator',
       /^Before a level · \d+% spread across 3$/.test(pre.gist) && /^Before any level: /.test(pre.lead) && pre.heads[3] === 'Daily dose for AUC₂₄ 500'
       && doseOf('Goti 2-comp · in use') === '2.6 g/day' && doseOf('Buelga 1-comp') === '4.6 g/day' && doseOf('Hughes 2-comp · FFM · comparator') === '2.5 g/day'
       && doseOf('Crass 1-comp · obese') === '3.2 g/day'
       && !/disagree/.test(pre.conf), JSON.stringify(pre).slice(0, 900));
    const clipped = await q.evaluate(() => [...document.querySelectorAll('#ev-models svg.forest text.lbl')].map(e => ({ t: e.textContent, x: e.getBBox().x })).filter(l => l.x < 0));
    ok('v3.18.1: no forest-plot label is cut off at the left edge', clipped.length === 0, JSON.stringify(clipped));
    const qAttr = await attributeInjected(q, qProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + qAttr.injected;
    results.problems.push(...qAttr.kept);
    await qctx.close();
  }

  // v3.17.0, the user's report 2026-11-17: after the Peritoneal dialysis tab the other tabs showed only a not-allowed
  // cursor, and the way back was a selector further down or Clear all fields. A press on a locked tab now offers one
  // deliberate action beside the tabs; the tab itself never resets renal replacement (R64).
  {
    const yctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const y = await yctx.newPage();
    const yProblems = watch(y, 'pd-way-back');
    await y.goto(BASE + '?v=pwpb-' + Date.now(), { waitUntil: 'networkidle' });
    await y.locator('[data-onclick="k1"]').click();
    await y.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    // Playwright reads aria-disabled as not enabled; a forced click is the user's pointer press.
    await y.locator('#mode-btn-level').click({ force: true }); await y.waitForTimeout(150);
    const offered = await y.evaluate(() => { const n = document.getElementById('rrt-mode-note'), b = n.querySelector('button');
      return { mode: state.calcMode, rrt: document.getElementById('t-rrt').value, shown: !n.hidden && !!n.offsetParent,
        act: b ? b.textContent.trim() : null, focused: !!b && document.activeElement === b,
        cursor: getComputedStyle(document.getElementById('mode-btn-level')).cursor }; });
    ok('v3.17.0: on peritoneal dialysis a press on Steady-state trough changes nothing by itself and offers, beside the tabs and focused, "Set Renal replacement to None and open Steady-state trough"; no not-allowed cursor',
       offered.mode === 'pd' && offered.rrt === 'pd' && offered.shown && offered.act === 'Set Renal replacement to None and open Steady-state trough'
       && offered.focused && offered.cursor !== 'not-allowed', JSON.stringify(offered));
    await y.keyboard.press('Enter'); await y.waitForTimeout(200);
    const back = await y.evaluate(() => ({ mode: state.calcMode, rrt: document.getElementById('t-rrt').value, brrt: document.getElementById('b-rrt').value,
      dis: document.getElementById('mode-btn-level').getAttribute('aria-disabled'), note: document.getElementById('rrt-mode-note').hidden,
      focus: document.activeElement && document.activeElement.id }));
    ok('v3.17.0: the action, by keyboard, sets Renal replacement to None in both modules and opens Steady-state trough, focus on its tab',
       back.mode === 'level' && back.rrt === 'none' && back.brrt === 'none' && back.dis === null && back.note && back.focus === 'mode-btn-level', JSON.stringify(back));
    const yAttr = await attributeInjected(y, yProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + yAttr.injected;
    results.problems.push(...yAttr.kept);
    await yctx.close();
  }

  // D27 (models review I2, Task 19): a level drawn before steady state reads the band simulated for early
  // levels. Fictional 45 M, 140 kg, 175 cm, SCr 1.0 on Hughes; 1.5 g at D1 08:00 and 20:00; one level,
  // 26 mg/L, at D1 23:00 (15 h after the first dose). The Early level note quotes the early band, and the
  // percentages beside "likely", the likely range and the dot count are all that row's (SUITE 45.4b in Node).
  {
    const ectx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const e = await ectx.newPage();
    const eProblems = watch(e, 'early-band');
    await e.goto(BASE + '?v=pweb-' + Date.now(), { waitUntil: 'networkidle' });
    await e.locator('[data-onclick="k2"]').click();
    await typeInto(e, '#b-age', '45'); await typeInto(e, '#b-tbw', '140'); await typeInto(e, '#b-height', '175'); await typeInto(e, '#b-scr', '1.0');
    await e.locator('[data-onclick="k39"]').click();
    await e.locator('#b-model-btn-hughes').click();
    await e.locator('[data-onclick="k43"]').click();
    await typeInto(e, '#b-dose-mg-1', '1500');
    await e.locator('#b-dose-date-1').fill(D1);
    await typeInto(e, '#b-dose-time-1', '08:00');
    await e.locator('[data-onclick="k43"]').click();
    await e.locator('[data-onclick="k46"]').click();
    await typeInto(e, '#b-lvl-conc-1', '26');
    await e.locator('#b-lvl-date-1').fill(D1);
    await typeInto(e, '#b-lvl-time-1', '23:00');
    await e.waitForTimeout(300);
    await e.locator('[data-onclick="k47"]').click();
    await e.waitForSelector('#b-results .vx-likely', { timeout: 20000 }); await e.waitForTimeout(300);
    const eb = await e.evaluate(() => {
      const row = aucUncertaintyRow(1, 'hughes', true), ss = aucUncertaintyRow(1, 'hughes', false), r = bState.result;
      const t = (sel) => ((document.querySelector(sel) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const all = document.getElementById('b-results').textContent.replace(/\s+/g, ' ');
      return { row, ss, stored: r.decisionArgs.row.id, auc: r.rec.auc24, likely: t('#b-results .vx-likely'), pct: t('#b-results .vx-pct'),
        dots: t('#b-results .vx-dots'), want: attainmentDots(r.rec.auc24, row), early: /Early level/.test(all),
        note: /band simulated for levels drawn before steady state, −\d+% \/ \+\d+%, wider than the −\d+% \/ \+\d+% simulated for steady-state troughs/.test(all) };
    });
    ok('D27: an early level reads the early band: the note, the percentages, the likely range and the dots are that row\'s',
       eb.row.design === 'early' && eb.stored === eb.row.id && eb.early && eb.note
       && eb.pct === `(−${Math.round(eb.row.lo * 100)}% / +${Math.round(eb.row.hi * 100)}%)`
       && eb.likely === `likely ${(eb.auc * (1 - eb.row.lo)).toFixed(0)} to ${(eb.auc * (1 + eb.row.hi)).toFixed(0)}`
       && new RegExp(`· ${eb.want} of 20 plausible AUCs`).test(eb.dots)
       && eb.row.lo + eb.row.hi > eb.ss.lo + eb.ss.hi, JSON.stringify(eb));
    const eAttr = await attributeInjected(e, eProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + eAttr.injected;
    results.problems.push(...eAttr.kept);
    await ectx.close();
  }
  // D27 (UI review I1, Task 20a): tabbing to Serum creatinine at 1280 x 800 must leave the field above the
  // pinned Calculate footer, not behind it.
  {
    const kctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const k = await kctx.newPage();
    const kProblems = watch(k, 'focus-footer');
    await k.goto(BASE + '?v=pwfoot-' + Date.now(), { waitUntil: 'networkidle' });
    await k.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await k.evaluate(() => { document.activeElement && document.activeElement.blur(); });
    let hit = false;
    for (let i = 0; i < 80 && !hit; i++) { await k.keyboard.press('Tab'); hit = await k.evaluate(() => document.activeElement && document.activeElement.id === 'scr-u'); }   // the creatinine field (D35)
    await k.waitForTimeout(400);
    const fm = await k.evaluate(() => {
      const f = document.activeElement.getBoundingClientRect();
      const foot = document.querySelector('.app-shell:not(#app-shell-bayesian) > .panel-left .panel-actions').getBoundingClientRect();
      return { id: document.activeElement.id, bottom: f.bottom, top: f.top, footTop: foot.top, footH: foot.height,
        pad: getComputedStyle(document.querySelector('.app-shell:not(#app-shell-bayesian) > .panel-left')).scrollPaddingBottom };
    });
    ok('D27: tabbing to #scr at 1280x800 leaves the field above the pinned footer', hit && fm.bottom <= fm.footTop + 0.5 && fm.top >= 0, JSON.stringify(fm));
    // Every tab stop inside either input column stays above that column's pinned footer (Trough and AUC Precision).
    for (const tab of ['Trough', 'AUC']) {
      await k.locator('.module-tab', { hasText: tab }).first().click();
      await k.evaluate(() => { document.activeElement && document.activeElement.blur(); });
      const hidden = [];
      let n = 0;
      for (let i = 0; i < 90; i++) {
        await k.keyboard.press('Tab'); await k.waitForTimeout(40);
        const r = await k.evaluate(() => { const el = document.activeElement, pl = el && el.closest('.panel-left');
          const foot = pl && pl.querySelector(':scope > .panel-actions');
          if (!pl || !foot || !el.offsetParent || foot.contains(el)) return null;
          const b = el.getBoundingClientRect(), ft = foot.getBoundingClientRect();
          return { id: el.id || el.className.toString().slice(0, 30), bottom: b.bottom, footTop: ft.top }; });
        if (r) { n++; if (r.bottom > r.footTop + 0.5) hidden.push(r); }
      }
      ok(`D27: every tab stop in the ${tab} column is above its pinned footer`, n > 20 && hidden.length === 0, JSON.stringify({ n, hidden: hidden.slice(0, 3) }));
    }
    const kAttr = await attributeInjected(k, kProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + kAttr.injected;
    results.problems.push(...kAttr.kept);
    await kctx.close();
  }
  // D27 (UI review M1, Task 20a): the focus ring is --terracotta-ink everywhere, light and dark. No rule that
  // matches :focus / :focus-visible / :focus-within carries raw --terracotta, and tabbing through the Trough
  // and AUC columns shows a ring of the resolved ink colour on every stop, in both schemes.
  for (const scheme of ['light', 'dark']) {
    const fctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: scheme });
    const f = await fctx.newPage();
    const fProblems = watch(f, 'focus-ring-' + scheme);
    await f.goto(BASE + '?v=pwring-' + scheme + Date.now(), { waitUntil: 'networkidle' });
    const rules = await f.evaluate(() => {
      const bad = [];
      const walk = (list) => { for (const r of list) {
        if (r.cssRules && !r.selectorText) walk(r.cssRules);
        else if (r.selectorText && /:focus/.test(r.selectorText) && /var\(--terracotta\)/.test(r.cssText)) bad.push(r.selectorText.slice(0, 80)); } };
      for (const sh of document.styleSheets) { try { walk(sh.cssRules); } catch (e) { /* cross-origin */ } }
      return bad;
    });
    const stops = [];
    for (const tab of ['Trough', 'AUC']) {
      await f.locator('.module-tab', { hasText: tab }).first().click();
      await f.evaluate(() => { document.activeElement && document.activeElement.blur(); });
      for (let i = 0; i < 40; i++) {
        await f.keyboard.press('Tab');
        stops.push(await f.evaluate(() => { const el = document.activeElement, cs = getComputedStyle(el), probe = document.createElement('i');
          probe.style.color = 'var(--terracotta-ink)'; document.body.appendChild(probe); const ink = getComputedStyle(probe).color; probe.remove();
          return { id: el.id || el.className.toString().slice(0, 30), style: cs.outlineStyle, color: cs.outlineColor, ink, w: cs.outlineWidth }; }));
      }
    }
    const bad = stops.filter(x => x.style !== 'none' && x.color !== x.ink);
    ok(`D27: the focus ring is --terracotta-ink everywhere (${scheme}): no raw --terracotta in a focus rule, every tab stop`,
       rules.length === 0 && bad.length === 0 && stops.length > 40, JSON.stringify({ rules: rules.slice(0, 8), bad: bad.slice(0, 4), stops: stops.length }));
    const fAttr = await attributeInjected(f, fProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + fAttr.injected;
    results.problems.push(...fAttr.kept);
    await fctx.close();
  }
  // D27 (UI review M3, M8 print SCr, Task 20b): one notation. "h" not "hr"; "Kel … h⁻¹"; a space before every
  // unit; "q12h" in prose; "AUC₂₄" in every sentence the user reads; the print shows the SCr as typed.
  {
    const BAD = { hr: /\bhr\b|hr⁻¹|\/hr/, glued: /(?<![A-Za-z\d.])\d+(\.\d+)?h\b/, caps: /\bQ\d+(\.\d)?H\b/, auc24: /AUC24\b/, ke: /\bKe \d/ };
    const scan = (t) => { const o = {}; for (const [k, re] of Object.entries(BAD)) { const m = t.match(new RegExp(re.source, 'g')); if (m) o[k] = [...new Set(m)].slice(0, 4); } return o; };
    const pageText = (pg) => pg.evaluate(() => { [...document.querySelectorAll('details')].forEach(d => { d.open = true; });
      const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) { const e = t.parentElement;
        if (e && !e.closest('.sr-only, #sr-announce, script, style') && e.checkVisibility()) out.push(t.textContent); }
      return out.join(' ').replace(/\s+/g, ' '); });
    const nctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const n = await nctx.newPage();
    const nProblems = watch(n, 'notation');
    await n.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await n.goto(BASE + '?v=nota-' + Date.now(), { waitUntil: 'networkidle' });
    await n.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await typeInto(n, '#age', '60'); await typeInto(n, '#tbw', '80'); await typeInto(n, '#height', '175'); await typeInto(n, '#scr', '1.0');
    await n.locator('[data-onclick="k9"]').first().click();
    await n.locator('#mode-btn-level').click();
    await typeInto(n, '#dose', '1000'); await n.locator('#interval').selectOption('12');
    await n.evaluate(() => { const h = document.getElementById('has-level'); if (h && !h.checked) h.click(); });
    await typeInto(n, '#level-val', '24');
    await n.locator('#time-dose-given-date').fill(D2); await typeInto(n, '#time-dose-given-time', '0800');
    await n.locator('#time-level-drawn-date').fill(D2); await typeInto(n, '#time-level-drawn-time', '1930');
    const tIn = scan(await pageText(n));
    await n.locator('[data-onclick="k31"]').click(); await n.waitForSelector('#results-content .tx-legend', { timeout: 20000 }); await n.waitForTimeout(500);
    const tOut = scan(await pageText(n));
    const tKel = await n.evaluate(() => /Kel \d\.\d{4} h⁻¹ fitted from [\d.]+ mg\/L at [\d.]+ h/.test(document.getElementById('results-content').innerText.replace(/\s+/g, ' ')));
    ok('D27: Trough inputs and level-time hints: "h" not "hr", a space before every unit', Object.keys(tIn).length === 0, JSON.stringify(tIn));
    ok('D27: Trough result: "Kel … h⁻¹", "11.5 h", "q12h", AUC₂₄ with its subscript in every sentence', Object.keys(tOut).length === 0 && tKel, JSON.stringify({ tOut, tKel }));
    // AUC Precision, a continued regimen: the detection note says q12h; the print shows SCr 1.0 as typed.
    await n.locator('[data-onclick="k2"]').click();
    await typeInto(n, '#b-age', '55'); await typeInto(n, '#b-tbw', '72'); await typeInto(n, '#b-height', '176'); await typeInto(n, '#b-scr', '1.0');
    await n.locator('[data-onclick="k39"]').click();
    const when = [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']];
    for (let i = 1; i <= when.length; i++) {
      await n.locator('[data-onclick="k43"]').click();
      await typeInto(n, `#b-dose-mg-${i}`, '1250'); await typeInto(n, `#b-dose-tinf-${i}`, '1.5');
      await n.locator(`#b-dose-date-${i}`).fill(when[i - 1][0]); await typeInto(n, `#b-dose-time-${i}`, when[i - 1][1]);
    }
    await n.locator('[data-onclick="k46"]').click();
    await typeInto(n, '#b-lvl-conc-1', '16'); await n.locator('#b-lvl-date-1').fill(day(0)); await typeInto(n, '#b-lvl-time-1', '07:30');
    const aIn = scan(await pageText(n));
    await n.locator('[data-onclick="k47"]').click(); await n.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await n.waitForTimeout(400);
    const aOut = scan(await pageText(n));
    const scrCell = await n.evaluate(() => { window.dispatchEvent(new Event('beforeprint'));
      const td = [...document.querySelectorAll('#print-report td')].find(c => /^SCr\b/.test(c.textContent.trim()));
      return td ? td.nextElementSibling.textContent.trim() : null; });
    ok('D27: AUC Precision: the detection note and the result read q12h, "h", AUC₂₄, with spaces', Object.keys(aIn).length === 0 && Object.keys(aOut).length === 0, JSON.stringify({ aIn, aOut }));
    ok('D27: print shows SCr as typed ("1.0 mg/dL")', scrCell === '1.0 mg/dL', String(scrCell));
    const nAttr = await attributeInjected(n, nProblems);
    results.problems.push(...nAttr.kept);
    await nctx.close();
  }
  // D27 (UI review M4-M8, Task 20b): the Trough verdict shows AUC/MIC only when MIC is not 1 (AUC Precision
  // already does); the HD dose table's row heads stay on one line; the delta line reads "141 mg·h/L higher",
  // never "+141"; the first-day caution and "steady state unchanged" are separate clauses; the print's text
  // layer has a space before "provisional".
  {
    const xctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const x = await xctx.newPage();
    const xProblems = watch(x, 'verdict-fixes');
    await x.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await x.goto(BASE + '?v=pwv-' + Date.now(), { waitUntil: 'networkidle' });
    // Trough: MIC 1, then MIC 2.
    await x.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await typeInto(x, '#age', '60'); await typeInto(x, '#tbw', '80'); await typeInto(x, '#height', '175'); await typeInto(x, '#scr', '1.0');
    await x.locator('[data-onclick="k9"]').first().click();
    const troughVerdict = async () => { await x.locator('[data-onclick="k31"]').click(); await x.waitForSelector('#results-content .vx-auc-line', { timeout: 20000 }); await x.waitForTimeout(300);
      return x.evaluate(() => document.querySelector('#results-content .tx-verdict').textContent.replace(/\s+/g, ' ')); };
    const mic1 = await troughVerdict();
    await typeInto(x, '#mic', '2');
    const mic2 = await troughVerdict();
    ok('D27: the Trough verdict shows AUC/MIC only when MIC is not 1', !/AUC\/MIC/.test(mic1) && /AUC\/MIC \d+/.test(mic2), JSON.stringify({ mic1: mic1.slice(0, 160), mic2: (mic2.match(/.{20}AUC\/MIC.{10}/) || [''])[0] }));
    // AUC Precision: a change from 1.75 g q24h (below range). v3.20.0 (U19/U21, D32): at SCr 1.0 the change is now to a
    // 2.25-2.5 g q24h whose first day is in band, so SCr 0.8: the change is to 1.5 g q12h, first day AUC 384 (below).
    await x.locator('[data-onclick="k2"]').click();
    await typeInto(x, '#b-age', '55'); await typeInto(x, '#b-tbw', '72'); await typeInto(x, '#b-height', '176'); await typeInto(x, '#b-scr', '0.8');
    await x.locator('[data-onclick="k39"]').click();
    const qtimes = [[day(-3), '08:00'], [D1, '08:00'], [D2, '08:00']];
    for (let n = 1; n <= qtimes.length; n++) {
      await x.locator('[data-onclick="k43"]').click();
      await typeInto(x, `#b-dose-mg-${n}`, '1750'); await typeInto(x, `#b-dose-tinf-${n}`, '2');
      await x.locator(`#b-dose-date-${n}`).fill(qtimes[n - 1][0]); await typeInto(x, `#b-dose-time-${n}`, qtimes[n - 1][1]);
    }
    await x.locator('[data-onclick="k46"]').click();
    await typeInto(x, '#b-lvl-conc-1', '6'); await x.locator('#b-lvl-date-1').fill(day(0)); await typeInto(x, '#b-lvl-time-1', '07:30');
    await typeInto(x, '#b-auc-target', '400');
    await x.locator('[data-onclick="k47"]').click(); await x.waitForSelector('#b-results .vx-delta', { timeout: 20000 }); await x.waitForTimeout(300);
    const dl = await x.evaluate(() => ({ delta: document.querySelector('#b-results .vx-delta').textContent.replace(/\s+/g, ' ').trim(),
      first: [...document.querySelectorAll('#b-results .vx-first, #b-results .vx-sub')].map(e => e.textContent.replace(/\s+/g, ' ').trim()).filter(t => /First 24 h/.test(t)) }));
    ok('D27: the delta line reads "141 mg·h/L higher", not "+141"',
       /^Against the current regimen: AUC₂₄ \d+ mg·h\/L (higher|lower), trough [\d.]+ mg\/L (higher|lower)\.$/.test(dl.delta) && !/[+−]/.test(dl.delta), dl.delta);
    ok('D27: the first-day caution and "steady state unchanged" are separate clauses',
       dl.first.length > 0 && dl.first.every(t => /below|above/.test(t) && /\d–\d+ · steady state unchanged/.test(t)), JSON.stringify(dl.first));
    // Goti on haemodialysis: the one-time table's row heads ("250 mg") on one line at 1280.
    await x.locator('#b-model-btn-gotihd').click();
    await x.locator('[data-onclick="k74"]').click();
    await x.locator('#b-hd-date-1').fill(D2); await typeInto(x, '#b-hd-time-1', '13:00'); await typeInto(x, '#b-hd-hours-1', '4');
    await x.locator('[data-onclick="k47"]').click();
    await x.waitForFunction(() => /One-time|No dose now|Pre-HD/.test((document.querySelector('#b-results .vx-verdict') || {}).textContent || ''), null, { timeout: 20000 });
    await x.waitForTimeout(400);
    const hd = await x.evaluate(() => { const ths = [...document.querySelectorAll('#b-results .vx-hd-onetime tbody th[scope="row"]')];
      return { n: ths.length, lines: ths.map(t => { const r = document.createRange(); r.selectNodeContents(t); return new Set([...r.getClientRects()].map(q => Math.round(q.top))).size; }),
        ws: ths.length ? getComputedStyle(ths[0]).whiteSpace : null }; });
    ok('D27: the HD dose table\'s row heads stay on one line at 1280', hd.n >= 3 && hd.lines.every(l => l === 1) && hd.ws === 'nowrap', JSON.stringify(hd));
    // A de-rated result: the print's text layer has a space before "provisional".
    await x.goto(BASE + '?v=pwv2-' + Date.now(), { waitUntil: 'networkidle' });
    await x.locator('[data-onclick="k2"]').click();
    await typeInto(x, '#b-age', '76'); await typeInto(x, '#b-tbw', '70'); await typeInto(x, '#b-height', '175'); await typeInto(x, '#b-scr', '0.5');
    await x.locator('[data-onclick="k39"]').click();
    const when = [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']];
    for (let i = 1; i <= when.length; i++) {
      await x.locator('[data-onclick="k43"]').click();
      await typeInto(x, `#b-dose-mg-${i}`, '1000'); await typeInto(x, `#b-dose-tinf-${i}`, '1');
      await x.locator(`#b-dose-date-${i}`).fill(when[i - 1][0]); await typeInto(x, `#b-dose-time-${i}`, when[i - 1][1]);
    }
    await x.locator('[data-onclick="k46"]').click();
    await typeInto(x, '#b-lvl-conc-1', '19.9'); await x.locator('#b-lvl-date-1').fill(day(0)); await typeInto(x, '#b-lvl-time-1', '07:30');
    await x.locator('[data-onclick="k47"]').click(); await x.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await x.waitForTimeout(300);
    const pv = await x.evaluate(() => { window.dispatchEvent(new Event('beforeprint'));
      const p = document.querySelector('#print-report .pr-regimen'); return { text: p ? p.textContent : null, prov: !!document.querySelector('#b-results .vx-prov') }; });
    ok('D27: the print\'s text layer reads "1 g IV q12h provisional" (a space each side of "provisional")',
       pv.prov && /^\S.* q\d+h provisional\s*$/.test(pv.text || ''), JSON.stringify(pv));
    const xAttr = await attributeInjected(x, xProblems);
    results.problems.push(...xAttr.kept);
    await xctx.close();
  }
  // D27 (UI review M10, M11, Task 20b): reduced motion also resets CSS smooth scrolling; at 375 px every
  // interactive element in both modules' input columns and results reaches 44 px (the offenders are listed).
  {
    const rctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const r = await rctx.newPage();
    await r.goto(BASE + '?v=pwrm-' + Date.now(), { waitUntil: 'networkidle' });
    const rm = await r.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
    await rctx.close();
    const nctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' });
    const r2 = await nctx2.newPage();
    await r2.goto(BASE + '?v=pwrm2-' + Date.now(), { waitUntil: 'networkidle' });
    const nm = await r2.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
    await nctx2.close();
    ok('D27: reduced motion resets scroll-behavior (smooth otherwise)', rm === 'auto' && nm === 'smooth', JSON.stringify({ reduce: rm, none: nm }));
  }
  {
    const mctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const m = await mctx.newPage();
    const mProblems = watch(m, 'touch-targets');
    await m.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await m.goto(BASE + '?v=pwt-' + Date.now(), { waitUntil: 'networkidle' });
    const small = (where) => m.evaluate((where) => {
      [...document.querySelectorAll('details')].forEach(d => { d.open = true; });
      const sel = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=radio], [role=checkbox], [tabindex]:not([tabindex="-1"]), [data-onclick]';
      const out = [];
      for (const el of document.querySelectorAll(sel)) {
        if (!el.checkVisibility() || el.closest('.sr-only')) continue;
        const rc = el.getBoundingClientRect(); if (!rc.width || !rc.height) continue;
        let w = rc.width, h = rc.height;
        // a checkbox or radio is hit through its label: the larger of the two is the target
        if (/^(checkbox|radio)$/.test(el.type)) { const l = el.closest('label') || (el.id && document.querySelector(`label[for="${el.id}"]`));
          if (l) { const lr = l.getBoundingClientRect(); w = Math.max(w, lr.width); h = Math.max(h, lr.height); } }
        if (w < 43.5 || h < 43.5) out.push(`${where}: ${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className).split(' ')[0]} ${Math.round(w)}x${Math.round(h)}`);
      }
      return out;
    }, where);
    const offenders = [];
    await m.locator('.module-tab', { hasText: 'Trough' }).first().tap();
    for (const mode of ['initial', 'level', 'twolevels', 'randomlevel', 'pd']) {
      if (mode === 'pd') await m.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the tab is gone
      else await m.locator(`#mode-btn-${mode}`).tap();
      await m.waitForTimeout(150);
      if (mode === 'level') await m.evaluate(() => { const h = document.getElementById('has-level'); if (h && !h.checked) h.click(); });
      offenders.push(...await small('Trough ' + mode));
    }
    await m.locator('#t-rrt').selectOption('none');   // D28: the creatinine modes are unavailable while the PD mode's renal replacement is set
    await m.locator('#mode-btn-initial').tap();
    await typeInto(m, '#age', '60'); await typeInto(m, '#tbw', '80'); await typeInto(m, '#height', '175'); await typeInto(m, '#scr', '1.0');
    await m.locator('[data-onclick="k9"]').first().tap();
    await m.locator('[data-onclick="k31"]').tap(); await m.waitForSelector('#results-content .tx-legend', { timeout: 20000 }); await m.waitForTimeout(500);
    offenders.push(...await small('Trough result'));
    await m.locator('.module-tab', { hasText: 'AUC' }).first().tap();
    await typeInto(m, '#b-age', '76'); await typeInto(m, '#b-tbw', '70'); await typeInto(m, '#b-height', '175'); await typeInto(m, '#b-scr', '0.5');
    await m.locator('[data-onclick="k39"]').tap();
    const when = [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']];
    for (let i = 1; i <= when.length; i++) {
      await m.locator('[data-onclick="k43"]').tap();
      await typeInto(m, `#b-dose-mg-${i}`, '1500'); await typeInto(m, `#b-dose-tinf-${i}`, '1.5');
      await m.locator(`#b-dose-date-${i}`).fill(when[i - 1][0]); await typeInto(m, `#b-dose-time-${i}`, when[i - 1][1]);
    }
    await m.locator('[data-onclick="k46"]').tap();
    await typeInto(m, '#b-lvl-conc-1', '19.9'); await m.locator('#b-lvl-date-1').fill(day(0)); await typeInto(m, '#b-lvl-time-1', '07:30');
    offenders.push(...await small('AUC input'));
    await m.locator('[data-onclick="k47"]').tap(); await m.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await m.waitForTimeout(500);
    const hasMore = await m.locator('#b-results .vx-more').count();
    offenders.push(...await small('AUC result'));
    await m.locator('#b-model-btn-gotihd').tap(); await m.locator('[data-onclick="k74"]').tap(); await m.waitForTimeout(200);
    offenders.push(...await small('AUC Goti-HD input'));
    const uniq = [...new Set(offenders.map(o => o.replace(/^[^:]+: /, '')))];
    ok('D27: at 375 px every interactive element in both modules reaches 44 px (a "N more notes" link and the projection fields included)',
       hasMore > 0 && offenders.length === 0, JSON.stringify({ hasMore, offenders: uniq.slice(0, 12), n: offenders.length }));
    const mAttr = await attributeInjected(m, mProblems);
    results.problems.push(...mAttr.kept);
    await mctx.close();
  }
  // D27 (UI review M2, M12, M13, M14, Task 20b): the keys match what is drawn (Regimens: a visible, unfilled
  // "below band" swatch beside fills that share the cells' hues; Trough chart: Peak and Trough swatches in the
  // colours of the markers the canvas draws), the PD "Options" gist reads as a choice, and the schedule says
  // "consistent schedule", never "high confidence".
  {
    const lctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const l = await lctx.newPage();
    const lProblems = watch(l, 'legends');
    await l.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await l.goto(BASE + '?v=pwl-' + Date.now(), { waitUntil: 'networkidle' });
    // The colour a CSS colour resolves to, as r,g,b (alpha apart), through a canvas pixel.
    const rgbOf = `(c) => { const k = document.createElement('canvas'); k.width = k.height = 1; const x = k.getContext('2d'); x.fillStyle = '#000'; x.fillStyle = c; x.fillRect(0, 0, 1, 1);
      const d = x.getImageData(0, 0, 1, 1).data; return d[0] + ',' + d[1] + ',' + d[2]; }`;
    // Trough, steady state with a level (current + recommendation) and an initial dose (the recommendation alone).
    await l.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await typeInto(l, '#age', '60'); await typeInto(l, '#tbw', '80'); await typeInto(l, '#height', '175'); await typeInto(l, '#scr', '1.0');
    await l.locator('[data-onclick="k9"]').first().click();
    const drawnAndKey = () => l.evaluate(`(async () => {
      const rgb = ${rgbOf};
      const P = CanvasRenderingContext2D.prototype, keep = P.arc, log = { peak: [], trough: [] };
      const paper = rgb(getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() || '#faf5ed');
      P.arc = function (x, y, r, a, b, c) { if (this.canvas && this.canvas.id === 'pk-graph-ss' && r === 3.5) {
        const f = rgb(this.fillStyle), s = rgb(this.strokeStyle); if (f !== s) { if (s === paper) log.peak.push(f); else if (f === paper) log.trough.push(s); } }
        return keep.call(this, x, y, r, a, b, c); };
      try { redrawAllCanvases(); } finally { P.arc = keep; }
      const swatches = (word) => [...document.querySelectorAll('#results-content .tx-legend .legend-item')].filter(e => e.textContent.trim() === word)
        .flatMap(e => [...e.querySelectorAll('i.lg')]).map(i => { const cs = getComputedStyle(i); return word === 'Peak' ? rgb(cs.backgroundColor) : rgb(cs.borderTopColor); });
      const uniq = (a) => [...new Set(a)].sort().join(' | ');
      return { drawnPeak: uniq(log.peak), drawnTrough: uniq(log.trough), keyPeak: uniq(swatches('Peak')), keyTrough: uniq(swatches('Trough')), n: log.peak.length };
    })()`);
    await l.locator('[data-onclick="k31"]').click(); await l.waitForSelector('#results-content .tx-legend', { timeout: 20000 }); await l.waitForTimeout(600);
    const kInit = await drawnAndKey();
    await l.locator('#mode-btn-level').click();
    await typeInto(l, '#dose', '1000'); await l.locator('#interval').selectOption('12');
    await l.evaluate(() => { const h = document.getElementById('has-level'); if (h && !h.checked) h.click(); });
    await typeInto(l, '#level-val', '24');
    await l.locator('#time-dose-given-date').fill(D2); await typeInto(l, '#time-dose-given-time', '0800');
    await l.locator('#time-level-drawn-date').fill(D2); await typeInto(l, '#time-level-drawn-time', '1930');
    await l.locator('[data-onclick="k31"]').click(); await l.waitForTimeout(700);
    const kSS = await drawnAndKey();
    const okKey = (k, want) => k.n > 0 && k.drawnPeak === k.keyPeak && k.drawnTrough === k.keyTrough && k.keyPeak.split(' | ').length === want;
    ok('D27: Trough key: Peak and Trough swatches are in the colour of the markers drawn (one series, then two)', okKey(kInit, 1) && okKey(kSS, 2), JSON.stringify({ kInit, kSS }));
    // AUC Precision, the Regimens key and the schedule words.
    await l.locator('[data-onclick="k2"]').click();
    await typeInto(l, '#b-age', '55'); await typeInto(l, '#b-tbw', '72'); await typeInto(l, '#b-height', '176'); await typeInto(l, '#b-scr', '1.0');
    await l.locator('[data-onclick="k39"]').click();
    const when = [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']];
    for (let i = 1; i <= when.length; i++) {
      await l.locator('[data-onclick="k43"]').click();
      await typeInto(l, `#b-dose-mg-${i}`, '1250'); await typeInto(l, `#b-dose-tinf-${i}`, '1.5');
      await l.locator(`#b-dose-date-${i}`).fill(when[i - 1][0]); await typeInto(l, `#b-dose-time-${i}`, when[i - 1][1]);
    }
    await l.locator('[data-onclick="k46"]').click();
    await typeInto(l, '#b-lvl-conc-1', '16'); await l.locator('#b-lvl-date-1').fill(day(0)); await typeInto(l, '#b-lvl-time-1', '07:30');
    await l.locator('[data-onclick="k47"]').click(); await l.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await l.waitForTimeout(400);
    const rg = await l.evaluate(`(() => {
      const px = (c) => { const k = document.createElement('canvas'); k.width = k.height = 1; const x = k.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
      [...document.querySelectorAll('#b-results details')].forEach(d => { d.open = true; });
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const over = (c, bg) => [0, 1, 2].map(i => c[i] * c[3] / 255 + bg[i] * (1 - c[3] / 255));
      const contrast = (c1, c2) => { const l1 = lum(over(c1, c2)), l2 = lum(c2); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
      const page = px(getComputedStyle(document.body).backgroundColor);
      const out = {};
      for (const [cls, name] of [['mx-in', 'in'], ['mx-sub-b', 'below'], ['mx-supra', 'above']]) {
        const cell = document.querySelector('#b-results .mx-grid .' + cls), sw = document.querySelector('#b-results .mx-key i.' + cls);
        if (!cell || !sw) { out[name] = { missing: true }; continue; }
        const cs = getComputedStyle(sw), c = px(getComputedStyle(cell).backgroundColor), s = px(cs.backgroundColor);
        out[name] = { cellA: c[3], swA: s[3], sameHue: c[3] === 0 || [0, 1, 2].every(i => Math.abs(c[i] - s[i]) <= 8),
          border: +contrast(px(cs.borderTopColor), page).toFixed(2), bw: cs.borderTopWidth };
      }
      return out; })()`);
    ok('D27: Regimens key: each swatch is the cells\' own hue; "below band" (an unfilled cell) is a visible hairline box',
       !rg.in.missing && !rg.below.missing && !rg.above.missing
       && rg.in.sameHue && rg.above.sameHue && rg.in.swA > rg.in.cellA - 0.001 && rg.above.swA > rg.above.cellA - 0.001
       && rg.below.cellA === 0 && rg.below.swA === 0 && rg.below.border >= 3 && parseFloat(rg.below.bw) >= 1, JSON.stringify(rg));
    const sched = await l.evaluate(() => { window.dispatchEvent(new Event('beforeprint'));
      const note = (document.getElementById('b-regimen-detected') || {}).textContent || '';
      const rows = [...document.querySelectorAll('#print-report .pr-table tr')].map(tr => [...tr.children].map(c => c.textContent.trim()).slice(0, 2)).filter(r => /^(Schedule|Confidence)$/.test(r[0]));
      return { note: note.replace(/\s+/g, ' ').trim(), rows }; });
    ok('D27: the schedule reads "consistent schedule", on screen and in print, never "high confidence"',
       /^Detected q12h — consistent schedule\.$/.test(sched.note) && !/confidence/.test(sched.note)
       && sched.rows.length === 1 && sched.rows[0][0] === 'Schedule' && sched.rows[0][1] === 'consistent', JSON.stringify(sched));
    const lAttr = await attributeInjected(l, lProblems);
    results.problems.push(...lAttr.kept);
    await lctx.close();
  }
  {
    // The PD "Options" gist: "9 doses, given now" read as nine doses given; it is nine choices, each if given now.
    const pctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pd = await pctx.newPage();
    const pdProblems = watch(pd, 'pd-gist');
    await pd.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await pd.goto(BASE + '?v=pwpdg-' + Date.now(), { waitUntil: 'networkidle' });
    await pd.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await pd.locator('#t-rrt').selectOption('pd');   // v4.3.0 (D39): PD through the selector; the mode tab is gone
    await typeInto(pd, '#tbw', '63');
    await pd.selectOption('#pd-modality', 'ccpd');
    await typeInto(pd, '#pd-start', '2100'); await typeInto(pd, '#pd-hours', '9.5'); await typeInto(pd, '#pd-exchanges', '5'); await typeInto(pd, '#pd-fill', '2');
    await pd.selectOption('#pd-prior', 'no'); await pd.selectOption('#pd-urine', 'anuric');
    await typeInto(pd, '#pd-load-kg', '61');
    await pd.locator('[data-goal-for="pd"] [data-onclick="k85"][data-arg="10|15"]').click();
    const pdDose = async (n, mg, tinf, d, t) => { await pd.locator('[data-onclick="k86"]').click(); await typeInto(pd, `#pd-dose-mg-${n}`, mg); await typeInto(pd, `#pd-dose-tinf-${n}`, tinf); await pd.locator(`#pd-dose-date-${n}`).fill(d); await typeInto(pd, `#pd-dose-time-${n}`, t); };
    const pdLvl = async (n, c, d, t) => { await pd.locator('[data-onclick="k88"]').click(); await typeInto(pd, `#pd-lvl-conc-${n}`, c); await pd.locator(`#pd-lvl-date-${n}`).fill(d); await typeInto(pd, `#pd-lvl-time-${n}`, t); };
    await pdDose(1, '1250', '1.5', day(-4), '0410'); await pdLvl(1, '12.4', day(-2), '0700');
    await pdDose(2, '500', '1', day(-2), '0900'); await pdLvl(2, '14.8', day(-1), '0715');
    await pd.locator('[data-onclick="k31"]').click(); await pd.waitForSelector('#results-content .pd-verdict', { timeout: 20000 }); await pd.waitForTimeout(300);
    const gist = await pd.evaluate(() => { const s = document.querySelector('#pd-options > summary'); return s ? s.textContent.replace(/\s+/g, ' ').trim() : null; });
    ok('D27: PD "Options" gist reads as a choice: "N choices, each if given …"', /^Options\W*\d+ choices, each if given (now|\d)/.test(gist || '') && !/doses, given/.test(gist || ''), String(gist));
    const pAttr = await attributeInjected(pd, pdProblems);
    results.problems.push(...pAttr.kept);
    await pctx.close();
  }
  // D27 (Task 20b, saved profiles): a "Delete all profiles" text action with Undo that also clears what the
  // per-row Delete cannot (entries that could not be read, an unparseable store) and never touches the
  // ".bak" recovery copy, and each row's age in days (nothing for a profile with no timestamp).
  {
    const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const d = await dctx.newPage();
    const dProblems = watch(d, 'profiles-delete-all');
    await d.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await d.goto(BASE + '?v=pwda-' + Date.now(), { waitUntil: 'networkidle' });
    const KEY = 'ainadara.profiles.v1';
    const mk = (id, label, savedAt) => ({ id, schema: 1, label, savedAt, snapshot: { demographics: { age: '60' }, doses: [], levels: [], core: { age: '60' } } });
    const at = (n, hh) => new Date(`${day(n)}T${hh}`).getTime();
    const seed = async (raw, bak) => { await d.evaluate(([k, raw, bak]) => { localStorage.removeItem(k); localStorage.removeItem(k + '.bak');
      if (raw != null) localStorage.setItem(k, raw); if (bak != null) localStorage.setItem(k + '.bak', bak); }, [KEY, raw, bak]);
      await d.reload({ waitUntil: 'networkidle' }); };
    const view = () => d.evaluate((k) => ({ main: localStorage.getItem(k), bak: localStorage.getItem(k + '.bak'),
      metas: [...document.querySelectorAll('.profile-list:first-of-type .profile-item-meta, #profile-list .profile-item-meta')].map(e => e.textContent.replace(/\s+/g, ' ').trim()),
      empty: [...document.querySelectorAll('.profile-empty-msg')].some(e => e.offsetParent),
      btn: [...document.querySelectorAll('[data-onclick="k100"]')].filter(b => b.offsetParent).map(b => b.textContent.trim()),
      status: [...document.querySelectorAll('.profile-status')].filter(e => e.offsetParent).map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '),
      undo: [...document.querySelectorAll('.profile-status [data-onclick="k97"]')].filter(b => b.offsetParent).length }), KEY);
    const clickIf = async (sel) => { const l = d.locator(sel).first(); if (await l.count()) await l.click({ timeout: 3000 }); };
    // A: three readable profiles (today, 3 days ago, no timestamp), two unreadable entries, and a recovery copy.
    const readable = [mk('p_a1', 'Today', at(0, '08:00')), mk('p_a2', 'Three days', at(-3, '09:00')), mk('p_a3', 'No stamp', 0)];
    const rawA = JSON.stringify([...readable, { id: 'bad' }, 42]);
    await seed(rawA, 'RECOVERY-TEXT');
    const a0 = await view();
    const ages = a0.metas.map(t => (t.match(/saved [^·]*$/) || [''])[0].trim());
    ok('D27: each profile row shows its age in days (today, 3 days ago); a profile with no timestamp shows none',
       a0.metas.length === 3 && ages[0] === 'saved today' && ages[1] === 'saved 3 days ago' && ages[2] === '' && !/1970/.test(a0.metas[2]), JSON.stringify(a0.metas));
    ok('D27: a "Delete all profiles" text action is offered beside the list', a0.btn.length >= 1 && a0.btn.every(t => t === 'Delete all profiles'), JSON.stringify(a0.btn));
    await clickIf('[data-onclick="k100"]:visible'); await d.waitForTimeout(250);
    const a1 = await view();
    ok('D27: Delete all removes every profile and the unreadable entries, keeps the .bak copy, says so, and offers Undo',
       a1.main === null && a1.bak === 'RECOVERY-TEXT' && a1.metas.length === 0 && a1.empty && a1.btn.length === 0
       && /^Deleted all 5 saved profiles \(2 could not be read\)\./.test(a1.status) && /ainadara\.profiles\.v1\.bak/.test(a1.status) && /kept|not deleted/.test(a1.status) && a1.undo >= 1, JSON.stringify(a1));
    await clickIf('.profile-status [data-onclick="k97"]:visible'); await d.waitForTimeout(250);
    const a2 = await view();
    ok('D27: Undo puts back the store exactly as it was, the unreadable entries included', a1.main === null && a2.main === rawA && a2.metas.length === 3 && a2.bak === 'RECOVERY-TEXT' && /2 saved profiles could not be read/.test(a2.status), JSON.stringify({ same: a2.main === rawA, n: a2.metas.length, status: a2.status }));
    // B: only an unreadable entry (the per-row Delete has nothing to click): Delete all clears it; Undo restores it.
    const rawB = JSON.stringify([{ id: 'bad' }]);
    await seed(rawB, null);
    const b0 = await view();
    await clickIf('[data-onclick="k100"]:visible'); await d.waitForTimeout(250);
    const b1 = await view();
    await clickIf('.profile-status [data-onclick="k97"]:visible'); await d.waitForTimeout(250);
    const b2 = await view();
    ok('D27: an unreadable-only store can be cleared (and undone) with Delete all', b0.btn.length >= 1 && b0.metas.length === 0 && b1.main === null && /Deleted all 1 saved profile \(1 could not be read\)\./.test(b1.status) && b2.main === rawB, JSON.stringify({ b0: b0.btn, b1: b1.status, same: b2.main === rawB }));
    // C: text that is not JSON (copied to .bak on read): cleared, the copy kept, Undo restores the text.
    const rawC = '[{"id":"p_cut","label":"Cut off","savedAt":17624';
    await seed(rawC, null);
    const c0 = await view();
    await clickIf('[data-onclick="k100"]:visible'); await d.waitForTimeout(250);
    const c1 = await view();
    await clickIf('.profile-status [data-onclick="k97"]:visible'); await d.waitForTimeout(250);
    const c2 = await view();
    ok('D27: an unparseable store is cleared with its recovery copy kept; Undo restores the text',
       c0.bak === rawC && c0.btn.length >= 1 && c1.main === null && c1.bak === rawC && /could not be read/.test(c1.status) && /ainadara\.profiles\.v1\.bak/.test(c1.status) && c2.main === rawC, JSON.stringify({ c0: c0.btn, c1: c1.status, bak: c1.bak === rawC, same: c2.main === rawC }));
    // D: nothing stored: no action.
    await seed(null, null);
    const e0 = await view();
    ok('D27: with nothing stored there is no "Delete all profiles"', e0.btn.length === 0 && e0.empty, JSON.stringify(e0.btn));
    await d.evaluate((k) => { localStorage.removeItem(k); localStorage.removeItem(k + '.bak'); }, KEY);
    const dAttr = await attributeInjected(d, dProblems);
    results.problems.push(...dAttr.kept);
    await dctx.close();
  }

  // D27 (Task 21, code report M11-M13): Copy summary returns to its label however fast it is pressed and
  // carries the stale marker on a stale result; a handler that throws is said on screen in plain words,
  // and an inherited name in data-onclick runs nothing. Real clicks under the production CSP.
  {
    const hctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const h = await hctx.newPage();
    const hProblems = watch(h, 'task21');
    await h.goto(BASE + '?v=pwt21-' + Date.now(), { waitUntil: 'networkidle' });
    // The clipboard is stubbed in the page so the copied text can be read back (headless has no clipboard).
    await h.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: (t) => { window.__copied.push(t); return Promise.resolve(); } } }); });
    await h.locator('[data-onclick="k2"]').click();
    await h.locator('[data-onclick="k39"]').first().click();
    await typeInto(h, '#b-age', '60'); await typeInto(h, '#b-tbw', '80');
    await typeInto(h, '#b-height', '175'); await typeInto(h, '#b-scr', '1.0');
    await enterCourse(h);
    await h.locator('[data-onclick="k47"]').click();
    await h.waitForSelector('#b-results .rec-dose', { timeout: 20000 });
    await h.waitForTimeout(400);
    const copyBtn = h.locator('#b-results [data-onclick="k81"]').first();
    await copyBtn.click(); await copyBtn.click();
    const during = (await copyBtn.textContent()).trim();
    await h.waitForTimeout(1900);
    const after = (await copyBtn.textContent()).trim();
    const fresh = await h.evaluate(() => ({ copied: window.__copied.slice(), summary: String(bState.summaryText || '') }));
    ok('D27: Copy summary pressed twice in quick succession says "Copied", then returns to "Copy summary"',
       during === 'Copied' && after === 'Copy summary', JSON.stringify({ during, after }));
    ok('D27: a current result is copied as its summary, with no stale marker',
       fresh.copied.length === 2 && fresh.copied[1] === fresh.summary && fresh.summary.length > 20 && !/Inputs changed/.test(fresh.copied[1]), JSON.stringify(fresh.copied[1]).slice(0, 160));
    await typeInto(h, '#b-age', '61'); await h.waitForTimeout(250);
    await copyBtn.click(); await h.waitForTimeout(150);
    const staleCopy = await h.evaluate(() => window.__copied[window.__copied.length - 1]);
    ok('D27: a stale result is copied with the stale marker first, then its summary',
       /^Inputs changed since this result — recalculate before relying on this summary\.\n/.test(staleCopy) && staleCopy.endsWith(fresh.summary), JSON.stringify(staleCopy).slice(0, 160));
    await typeInto(h, '#b-age', '60'); await h.waitForTimeout(250);
    // Fix round 1 (review 4, 5): the static dose fields carry the constants' limits once loaded, and the AUC
    // tinkerer refuses an out-of-range dose in words, then previews an in-range one.
    const lim = await h.evaluate(() => {
      const a = (id) => { const e = document.getElementById(id); return e ? ['min', 'max', 'step'].map(k => e.getAttribute(k)).join('/') : 'missing'; };
      const want = `${INPUT_LIMITS.dose.min}/${INPUT_LIMITS.dose.max}/${MATRIX_DOSE_STEP}`;
      return { want, dose: a('dose'), tl: a('tl-dose'), rl: a('rl-dose'), pd: a('pd-set-max'), wantPd: `${MATRIX_DOSE_MIN}/${HD_LOADING_MAX_MG}/${MATRIX_DOSE_STEP}` }; });
    ok('D27: the static dose fields read their min, max and step from the constants (Trough three; PD local maximum the Rec 11 cap)',
       lim.dose === lim.want && lim.tl === lim.want && lim.rl === lim.want && lim.pd === lim.wantPd, JSON.stringify(lim));
    await h.evaluate(() => { const d = document.getElementById('ev-explore'); if (d) d.open = true; });
    await typeInto(h, '#b-tink-dose', '5000');
    await h.locator('[data-onclick="k66"]').click(); await h.waitForTimeout(200);
    const refusedTxt = (await h.locator('#b-tink-result').innerText()).replace(/\s+/g, ' ').trim();
    await typeInto(h, '#b-tink-dose', '1000');
    await h.locator('[data-onclick="k66"]').click(); await h.waitForTimeout(300);
    const okTxt = (await h.locator('#b-tink-result').innerText()).replace(/\s+/g, ' ').trim();
    ok('D27: the AUC tinkerer refuses 5000 mg in words ("Enter a dose of 100–4000 mg to try."), then previews 1000 mg',
       refusedTxt === 'Enter a dose of 100–4000 mg to try.' && /AUC/.test(okTxt) && !/Enter a dose/.test(okTxt), JSON.stringify({ refusedTxt, okTxt: okTxt.slice(0, 80) }));
    // A handler that throws: Undo's runUndo is made to throw for this check only, and an Undo button is clicked.
    await h.evaluate(() => { window.runUndo = () => { throw new Error('flow-induced failure'); };
      const b = document.createElement('button'); b.type = 'button'; b.id = 't21-undo'; b.textContent = 'Undo'; b.setAttribute('data-onclick', 'k97');
      document.querySelector('#b-results').prepend(b);
      const g = document.createElement('button'); g.type = 'button'; g.id = 't21-inherited'; g.textContent = 'Inherited'; g.setAttribute('data-onclick', '__defineGetter__');
      document.querySelector('#b-results').prepend(g); });
    await h.locator('#t21-inherited').click(); await h.waitForTimeout(150);
    const inh = await h.evaluate(() => !document.getElementById('action-status').hidden);
    await h.locator('#t21-undo').click(); await h.waitForTimeout(150);
    const line = await h.evaluate(() => { const b = document.getElementById('action-status'), r = b.getBoundingClientRect();
      const head = document.querySelector('.header').getBoundingClientRect(), reg = document.querySelector('#b-results .vx-regimen, #b-results .rec-dose').getBoundingClientRect();
      return { shown: !b.hidden && getComputedStyle(b).display !== 'none' && r.height > 0, text: b.textContent.replace(/\s+/g, ' ').trim(), top: r.top, bottom: r.bottom, headBottom: head.bottom, clearOfRegimen: [reg, (document.querySelector('#app-shell-bayesian .panel-actions') || document.body).getBoundingClientRect()].every(q => q === null || r.bottom <= q.top || r.top >= q.bottom || r.right <= q.left || r.left >= q.right || q.height >= 790),
        icon: !!b.querySelector('svg.ic'), dismiss: !!b.querySelector('[data-onclick="k101"]') }; });
    ok('D27: an inherited name in data-onclick (__defineGetter__) runs nothing and shows nothing', inh === false, String(inh));
    ok('D27: a handler that throws shows one plain line in the window, below the header and clear of the regimen, naming the control, with no error text, and a Dismiss',
       line.shown && /^"Undo" did not finish\. What is on screen may be incomplete: check it before relying on it\. ?Dismiss$/.test(line.text)
       && !/flow-induced|Error|!/.test(line.text) && line.top >= line.headBottom - 0.5 && line.bottom <= 800 && line.clearOfRegimen && line.icon && line.dismiss, JSON.stringify(line));
    await h.screenshot({ path: path.join(OUT, 'task21-action-status.png') });
    await h.locator('#action-status [data-onclick="k101"]').click(); await h.waitForTimeout(100);
    ok('D27: Dismiss hides the failed-action line', await h.evaluate(() => document.getElementById('action-status').hidden), '');
    // The induced failure is logged to the console by design; anything else is a problem.
    const hAttr = await attributeInjected(h, hProblems.filter(p => !/handler k97 failed/.test(p)));
    results.problems.push(...hAttr.kept);
    await hctx.close();
  }
  // ── Task 21b (D27): Release 1 carry-overs a pharmacist reads as clinical fact. Real input under the CSP.
  {
    const bctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const b = await bctx.newPage();
    const bProblems = watch(b, 'task21b');
    await b.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await b.goto(BASE + '?v=pwt21b-' + Date.now(), { waitUntil: 'networkidle' });
    // A held planned dose is not drawn as given. D26's C1 patient (fictional 60 M, 80 kg, 178 cm, SCr 3.0, Buelga;
    // 1.5 g q8h x 6 over 2 h, a 48 mg/L level at 09:00) with a seventh 1.5 g row planned for 12:00, two hours ahead.
    await b.locator('[data-onclick="k2"]').click();
    await typeInto(b, '#b-age', '60'); await typeInto(b, '#b-tbw', '80'); await typeInto(b, '#b-height', '178'); await typeInto(b, '#b-scr', '3.0');
    await b.locator('[data-onclick="k39"]').click();
    const times = [[day(-2), '12:00'], [day(-2), '20:00'], [day(-1), '04:00'], [day(-1), '12:00'], [day(-1), '20:00'], [day(0), '04:00'], [day(0), '12:00']];
    for (let n = 1; n <= times.length; n++) {
      await b.locator('[data-onclick="k43"]').click();
      await typeInto(b, `#b-dose-mg-${n}`, '1500'); await typeInto(b, `#b-dose-tinf-${n}`, '2');
      await b.locator(`#b-dose-date-${n}`).fill(times[n - 1][0]); await typeInto(b, `#b-dose-time-${n}`, times[n - 1][1]);
    }
    await b.locator('[data-onclick="k46"]').click();
    await typeInto(b, '#b-lvl-conc-1', '48'); await b.locator('#b-lvl-date-1').fill(day(0)); await typeInto(b, '#b-lvl-time-1', '09:00');
    await b.locator('[data-onclick="k47"]').click(); await b.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await b.waitForTimeout(500);
    const plannedH = await b.evaluate((d) => new Date(`${d}T12:00`).getTime() / 3600000, day(0));
    const drawn = () => b.evaluate((pH) => {
      const c = document.getElementById('b-profile-canvas'), P = c && c._pkPlot, s = document.getElementById('b-course-strip');
      const v = document.querySelector('#b-results .vx-verdict');
      return { first: v ? v.innerText.trim().split('\n')[0].trim() : '',
        curve: P ? P.doses.map(d => d.timeH) : null, plannedOnCurve: P ? P.doses.some(d => Math.abs(d.timeH - pH) < 1e-6) : null,
        before: P ? P.predInd(pH - 0.01) : NaN, after: P ? P.predInd(pH + 2.5) : NaN,
        bars: s ? s.querySelectorAll('rect.bar:not(.proj)').length : -1, proj: s ? s.querySelectorAll('rect.bar.proj').length : -1,
        held: s ? [...s.querySelectorAll('.held')].map(g => (g.querySelector('title') || {}).textContent || '') : [],
        heldWord: s ? [...s.querySelectorAll('.held text')].map(t => t.textContent) : [] }; }, plannedH);
    const p0 = await drawn();
    ok('D27: a planned dose the answer holds is not drawn as given: off the curve\'s simulated concentration, no dose bar, a "held" mark on the strip',
       /^Hold the planned dose at /.test(p0.first) && p0.plannedOnCurve === false && p0.curve.length === 6 && p0.after < p0.before
       && p0.bars === 6 && p0.held.length === 1 && /held/.test(p0.held[0]) && p0.heldWord.indexOf('held') >= 0, JSON.stringify(p0));
    await b.locator('#b-course-strip').screenshot({ path: path.join(OUT, 'task21b-held-strip.png') });
    await b.locator('#b-proj-fwd').check(); await b.waitForTimeout(400);
    const p1 = await drawn();
    ok('D27: with the projection ticked the held planned dose stays off the curve, its "held" mark stays, and the projection is drawn',
       p1.plannedOnCurve === false && p1.bars === 6 && p1.proj > 0 && p1.held.length === 1, JSON.stringify(p1));
    await b.locator('#b-proj-fwd').uncheck(); await b.waitForTimeout(200);
    // Copy summary is pasted into notes, so it says "AUC₂₄" (Task 20b minor); the announcement may keep "AUC24" for speech.
    await b.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: (t) => { window.__copied.push(t); return Promise.resolve(); } } }); });
    await b.locator('#b-results [data-onclick="k81"]').first().click(); await b.waitForTimeout(150);
    const pasted = await b.evaluate(() => (window.__copied || [])[0] || '');
    ok('D27: Copy summary carries "AUC₂₄", never "AUC24"', /AUC₂₄ is \d+ mg·h\/L/.test(pasted) && !/AUC24/.test(pasted), pasted.slice(0, 300));
    // The severe-renal hold ("No further dose until a level is drawn") withholds a planned dose too (controller ruling):
    // drawn as held, off the curve. Fictional 70 M (70 kg, 175 cm, SCr 8.5, CrCl 8), Goti, no level; 1.5 g yesterday
    // 04:00 and 1 g today 04:00 given, 1 g planned today 12:00.
    await b.goto(BASE + '?v=pwt21bsr-' + Date.now(), { waitUntil: 'networkidle' });
    await b.locator('[data-onclick="k2"]').click();
    await typeInto(b, '#b-age', '70'); await typeInto(b, '#b-tbw', '70'); await typeInto(b, '#b-height', '175'); await typeInto(b, '#b-scr', '8.5');
    await b.locator('[data-onclick="k39"]').click(); await b.locator('#b-model-btn-goti').click();
    const sr = [['1500', day(-1), '04:00'], ['1000', day(0), '04:00'], ['1000', day(0), '12:00']];
    for (let n = 1; n <= sr.length; n++) {
      await b.locator('[data-onclick="k43"]').click();
      await typeInto(b, `#b-dose-mg-${n}`, sr[n - 1][0]); await typeInto(b, `#b-dose-tinf-${n}`, '2');
      await b.locator(`#b-dose-date-${n}`).fill(sr[n - 1][1]); await typeInto(b, `#b-dose-time-${n}`, sr[n - 1][2]);
    }
    await b.locator('[data-onclick="k47"]').click(); await b.waitForSelector('#b-results .vx-verdict', { timeout: 20000 }); await b.waitForTimeout(500);
    const srPlanned = await b.evaluate((d) => new Date(`${d}T12:00`).getTime() / 3600000, day(0));
    const sv = await b.evaluate((pH) => { const c = document.getElementById('b-profile-canvas'), P = c && c._pkPlot, st = document.getElementById('b-course-strip');
      return { text: ((document.querySelector('#b-results') || {}).textContent || '').replace(/\s+/g, ' '),
        curve: P ? P.doses.length : null, plannedOnCurve: P ? P.doses.some(d => Math.abs(d.timeH - pH) < 1e-6) : null,
        bars: st ? st.querySelectorAll('rect.bar:not(.proj)').length : -1, held: st ? st.querySelectorAll('.held').length : -1 }; }, srPlanned);
    ok('D27: under the severe-renal "No further dose until a level is drawn", a planned dose is drawn as held and kept off the curve',
       /No further dose until a level is drawn/.test(sv.text) && sv.plannedOnCurve === false && sv.curve === 2 && sv.bars === 2 && sv.held === 1,
       JSON.stringify(Object.assign({}, sv, { text: sv.text.slice(0, 160) })));
    // Task 21c (the user's ruling U5): on Goti a Hold on the fitted level alone is one caution line, never a Hold;
    // the regimen and first dose stand, and Copy summary, the announcement, print and Next follow. Fictional 70 M
    // (80 kg, 175 cm, SCr 3.0), Goti; 1.5 g q12h x 4 over 2 h, the last today 07:30; a trough of 25 mg/L at 07:00,
    // before the last dose, so there is no measured basis after it.
    await b.goto(BASE + '?v=pwt21c-' + Date.now(), { waitUntil: 'networkidle' });
    await b.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: (t) => { window.__copied.push(t); return Promise.resolve(); } } }); });
    await b.locator('[data-onclick="k2"]').click();
    await typeInto(b, '#b-age', '70'); await typeInto(b, '#b-tbw', '80'); await typeInto(b, '#b-height', '175'); await typeInto(b, '#b-scr', '3.0');
    await b.locator('[data-onclick="k39"]').click(); await b.locator('#b-model-btn-goti').click();
    const u5d = [[day(-2), '19:30'], [day(-1), '07:30'], [day(-1), '19:30'], [day(0), '07:30']];
    for (let n = 1; n <= u5d.length; n++) {
      await b.locator('[data-onclick="k43"]').click();
      await typeInto(b, `#b-dose-mg-${n}`, '1500'); await typeInto(b, `#b-dose-tinf-${n}`, '2');
      await b.locator(`#b-dose-date-${n}`).fill(u5d[n - 1][0]); await typeInto(b, `#b-dose-time-${n}`, u5d[n - 1][1]);
    }
    await b.locator('[data-onclick="k46"]').click();
    await typeInto(b, '#b-lvl-conc-1', '25'); await b.locator('#b-lvl-date-1').fill(day(0)); await typeInto(b, '#b-lvl-time-1', '07:00');
    await b.locator('[data-onclick="k47"]').click(); await b.waitForSelector('#b-results .vx-verdict', { timeout: 20000 }); await b.waitForTimeout(500);
    await b.locator('#b-results [data-onclick="k81"]').first().click(); await b.waitForTimeout(150);
    const u5v = await b.evaluate(() => {
      const t = (q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const c = document.querySelector('#b-results .vx-fitted-caution');
      window.dispatchEvent(new Event('beforeprint'));
      return { caution: c ? c.textContent.replace(/\s+/g, ' ').trim() : '', tone: !!(c && c.classList.contains('tone-caution')), icon: !!(c && c.querySelector('svg.ic')),
        hold: t('#b-hold .vx-hold-head'), reg: t('#vx-regimen'), next: t('#b-results .vx-next'), readout: t('#b-first-readout'), voi: t('#b-voi'),
        action: !!(c && c.classList.contains('vx-action')),
        said: t('#sr-announce'), copied: (window.__copied || [])[0] || '', print: t('#print-report') }; });
    ok('D27 (U5): a Goti Hold on the fitted level alone is one caution line — the regimen and first dose stand; no Hold or recheck anywhere; the caution is copied, heard and printed',
       // R2 final review I3: "no level drawn since the last dose" (an earlier level exists here), and one verb, "Draw a level".
       /^Caution: the fitted level when the next dose is due \(\d{1,2} [A-Z][a-z]{2} \d\d:\d\d\) is [\d.]+ mg\/L, at or above 20 mg\/L on the fit alone; no level drawn since the last dose confirms it\. Draw a level before giving the next dose\.$/.test(u5v.caution)
       && u5v.tone && u5v.icon && u5v.hold === '' && /IV q\d+h/.test(u5v.reg) && !/Hold/.test(u5v.readout + u5v.next + u5v.said + u5v.copied + u5v.print)
       && !/Recheck a level before the next dose/.test(u5v.next + u5v.said + u5v.copied) && u5v.copied.indexOf(u5v.caution) >= 0 && u5v.said.indexOf(u5v.caution) >= 0
       && u5v.print.indexOf(u5v.caution) >= 0 && !u5v.action
       // Fix round (review item 1): the Next line and the further-level panel ask for the level too, never "would add little".
       && u5v.next === 'Next Draw a level before giving the next dose.' && /Caution/.test(u5v.voi) && /Draw a level before giving the next dose/.test(u5v.voi)
       && !/would add little|Precision only/.test(u5v.next + u5v.voi) && /Draw a level before giving the next dose\./.test(u5v.copied + u5v.said),
       JSON.stringify(Object.assign({}, u5v, { print: u5v.print.slice(0, 120) })));
    // Task 21d (the user's ruling U6a): a Hold resting only on a level drawn after the course's first dose (before the
    // second) is one caution line (every model: the units are in 45.55). Since ruling R59 (R2 final review C1) the fitted
    // level must be under 20 for it (both at 20 or more holds), so the fixture moved: fictional 70 M (80 kg, 175 cm,
    // SCr 1.0), Goti; one 1.5 g dose over 2 h 9.5 h before now (the page's 10:00), no load; 28 mg/L 0.5 h before now; 1 g planned in 1 h. The words are
    // the R2 final review's (I1, I3): "Repeat the level", on the line, the Next line, the panel, copied, heard, printed and
    // beside the projected doses.
    const u6Course = async (doseAgo) => {
      await b.goto(BASE + '?v=pwt21d-' + Date.now(), { waitUntil: 'networkidle' });
      await b.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: (t) => { window.__copied.push(t); return Promise.resolve(); } } }); });
      await b.locator('[data-onclick="k2"]').click();
      await typeInto(b, '#b-age', '70'); await typeInto(b, '#b-tbw', '80'); await typeInto(b, '#b-height', '175'); await typeInto(b, '#b-scr', '1.0');
      await b.locator('[data-onclick="k39"]').click(); await b.locator('#b-model-btn-goti').click();
      const rows = [['1500', '2', fromTen(-doseAgo)], ['1000', '1', fromTen(1)]];
      for (let n = 1; n <= rows.length; n++) {
        await b.locator('[data-onclick="k43"]').click();
        await typeInto(b, `#b-dose-mg-${n}`, rows[n - 1][0]); await typeInto(b, `#b-dose-tinf-${n}`, rows[n - 1][1]);
        await b.locator(`#b-dose-date-${n}`).fill(rows[n - 1][2][0]); await typeInto(b, `#b-dose-time-${n}`, rows[n - 1][2][1]);
      }
      const lv = fromTen(-0.5);
      await b.locator('[data-onclick="k46"]').click();
      await typeInto(b, '#b-lvl-conc-1', '28'); await b.locator('#b-lvl-date-1').fill(lv[0]); await typeInto(b, '#b-lvl-time-1', lv[1]);
      await b.locator('[data-onclick="k47"]').click(); await b.waitForSelector('#b-results .vx-verdict', { timeout: 20000 }); await b.waitForTimeout(500);
    };
    await u6Course(9.5);
    await b.locator('#b-results [data-onclick="k81"]').first().click(); await b.waitForTimeout(150);
    await b.locator('#b-proj-fwd').check(); await b.waitForTimeout(400);
    const u6v = await b.evaluate(() => {
      const t = (q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const c = document.querySelector('#b-results .vx-fitted-caution');
      window.dispatchEvent(new Event('beforeprint'));
      return { caution: c ? c.textContent.replace(/\s+/g, ' ').trim() : '', hold: t('#b-hold .vx-hold-head'), reg: t('#vx-regimen'), next: t('#b-results .vx-next'),
        voi: t('#b-voi'), proj: t('#b-proj-auc-note'), held: document.querySelectorAll('#b-course-strip .held').length,
        said: t('#sr-announce'), copied: (window.__copied || [])[0] || '', print: t('#print-report') }; });
    ok('D27 (U6a): a Hold resting only on a level drawn after the first dose (no load) is one caution line; the regimen stands; Next, the panel and the projection repeat it; copied, heard and printed',
       /^Caution: the measured 28\.0 mg\/L at \d{1,2} [A-Z][a-z]{2} \d\d:\d\d, drawn after the first dose and before the second, carried down the fitted slope, is [\d.]+ mg\/L at the planned dose \(\d{1,2} [A-Z][a-z]{2} \d\d:\d\d\), at or above 20 mg\/L\. Repeat the level before giving the next dose\.$/.test(u6v.caution)
       && u6v.hold === '' && /IV q\d+h/.test(u6v.reg) && u6v.next === 'Next Repeat the level before giving the next dose.' && u6v.held === 0
       && /^Caution Repeat the level before giving the next dose/.test(u6v.voi) && !/ruling|U5|U6|Goti|fitted level alone/.test(u6v.voi)
       && u6v.proj === `Projected AUC₂₄ ${(u6v.proj.match(/AUC₂₄ (\d+)/) || [])[1]} mg·h/L. ${u6v.caution}`
       && !/Hold|Consider drawing/.test(u6v.said + u6v.copied + u6v.print) && [u6v.said, u6v.copied, u6v.print].every(x => x.indexOf(u6v.caution) >= 0),
       JSON.stringify(Object.assign({}, u6v, { print: u6v.print.slice(0, 100), voi: u6v.voi.slice(0, 160) })));
    // The user's ruling U7: the same course with the level 13 h after the first dose (past FIRST_INTERVAL_CAUTION_H, 12 h) is an
    // ordinary measured basis: the planned dose is held, the strip marks it, and no caution is shown.
    await u6Course(13.5);
    const u7v = await b.evaluate(() => { const t = (q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      return { hold: t('#b-hold .vx-hold-head'), why: t('#b-hold .vx-hold-why'), caution: t('#b-results .vx-fitted-caution'), next: t('#b-results .vx-next'),
        held: document.querySelectorAll('#b-course-strip .held').length }; });
    ok('D27 (U7): a level before the second dose but more than 12 h after the first is a Hold on the measured level, not a caution',
       /^Hold the planned dose at \d{1,2} [A-Z][a-z]{2} \d\d:\d\d: next dose not before /.test(u7v.hold) && /the measured 28\.0 mg\/L at .*, carried down the fitted slope, is [\d.]+ mg\/L/.test(u7v.why)
       && u7v.caution === '' && u7v.next === 'Next Recheck a level before the next dose.' && u7v.held === 1, JSON.stringify(u7v));
    // Ruling R59 (R2 final review C1): the fitted and the carried measured level both at 20 or more is a Hold on every model,
    // Goti and a first-interval level included. The review's reproduction, timed against now: fictional 70 M (70 kg, 175 cm,
    // SCr 2.7), Goti; 2 g over 2 h 11.75 h before now (the page's 10:00); 1 g planned in 0.25 h and in 12.25 h; 45 mg/L 0.25 h before now. It read a caution
    // and gave both planned doses; now both are held, as on Buelga.
    await b.goto(BASE + '?v=pwtR59-' + Date.now(), { waitUntil: 'networkidle' });
    await b.locator('[data-onclick="k2"]').click();
    await typeInto(b, '#b-age', '70'); await typeInto(b, '#b-tbw', '70'); await typeInto(b, '#b-height', '175'); await typeInto(b, '#b-scr', '2.7');
    await b.locator('[data-onclick="k39"]').click(); await b.locator('#b-model-btn-goti').click();
    const r59 = [['2000', '2', fromTen(-11.75)], ['1000', '1', fromTen(0.25)], ['1000', '1', fromTen(12.25)]];
    for (let n = 1; n <= r59.length; n++) {
      await b.locator('[data-onclick="k43"]').click();
      await typeInto(b, `#b-dose-mg-${n}`, r59[n - 1][0]); await typeInto(b, `#b-dose-tinf-${n}`, r59[n - 1][1]);
      await b.locator(`#b-dose-date-${n}`).fill(r59[n - 1][2][0]); await typeInto(b, `#b-dose-time-${n}`, r59[n - 1][2][1]);
    }
    const r59l = fromTen(-0.25);
    await b.locator('[data-onclick="k46"]').click();
    await typeInto(b, '#b-lvl-conc-1', '45'); await b.locator('#b-lvl-date-1').fill(r59l[0]); await typeInto(b, '#b-lvl-time-1', r59l[1]);
    await b.locator('[data-onclick="k47"]').click(); await b.waitForSelector('#b-results .vx-verdict', { timeout: 20000 }); await b.waitForTimeout(500);
    const r59v = await b.evaluate(() => { const t = (q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const c = document.getElementById('b-profile-canvas'), P = c && c._pkPlot;
      return { hold: t('#b-hold .vx-hold-head'), why: t('#b-hold .vx-hold-why'), caution: t('#b-results .vx-fitted-caution'), next: t('#b-results .vx-next'),
        held: document.querySelectorAll('#b-course-strip .held').length, curve: P ? P.doses.length : null }; });
    ok('D27 (R59): Goti with the fitted and the first-interval measured level both at 20 or more holds both planned doses, naming both readings; no caution',
       /^Hold the 2 planned doses from \d{1,2} [A-Z][a-z]{2} \d\d:\d\d: next dose not before /.test(r59v.hold)
       && /the fitted level at .* is [\d.]+ mg\/L, and the measured 45\.0 mg\/L at .*, carried down the fitted slope, is [\d.]+ mg\/L/.test(r59v.why) && /both fall below 20/.test(r59v.why)
       && r59v.caution === '' && r59v.next === 'Next Recheck a level before the next dose.' && r59v.held === 2 && r59v.curve === 1, JSON.stringify(r59v));
    // Trough hold "not before" is never in the past (controller ruling): a level that has fallen to 20 mg/L by now is
    // no Hold. Level mode, fictional 60 M (80 kg, 178 cm, SCr 1.0): 1.5 g q8h over 1.5 h started yesterday 01:00,
    // 30 mg/L drawn at 09:24 (8.4 h); it fell to 20 mg/L yesterday afternoon, so at today 10:00 the ordinary answer stands.
    await b.locator('[data-onclick="k1"]').click();
    await typeInto(b, '#age', '60'); await typeInto(b, '#tbw', '80'); await typeInto(b, '#height', '178'); await typeInto(b, '#scr', '1.0');
    await b.locator('[data-onclick="k9"]').first().click();
    await b.locator('#mode-btn-level').click();
    await typeInto(b, '#dose', '1500'); await b.locator('#interval').selectOption('8'); await typeInto(b, '#tinf', '1.5');
    await b.evaluate(() => { const x = document.getElementById('has-level'); if (x && !x.checked) x.click(); });
    await typeInto(b, '#level-val', '30');
    await b.locator('#time-dose-given-date').fill(day(-1)); await typeInto(b, '#time-dose-given-time', '0100');
    await b.locator('#time-level-drawn-date').fill(day(-1)); await typeInto(b, '#time-level-drawn-time', '0924');
    await b.locator('[data-onclick="k31"]').click(); await b.waitForTimeout(600);
    const tNow = await b.evaluate(() => {
      const v = document.querySelector('#results-content .tx-verdict'), a = v && v.querySelector('.vx-action'), w = v && v.querySelector('.vx-hold-why');
      return { act: a ? a.textContent.replace(/\s+/g, ' ').trim() : '', why: w ? w.textContent.replace(/\s+/g, ' ').trim() : '',
        now: fmtClock(Date.now() / 3600000), said: (document.getElementById('sr-announce') || {}).textContent || '' }; });
    const tReg = await b.evaluate(() => ((document.getElementById('tx-regimen') || {}).textContent || '').replace(/\s+/g, ' ').trim());
    ok('D27: a Trough level that fell to 20 mg/L before the calculation gives no Hold (never "not before" a time gone or now); the regimen is shown',
       !/Hold/.test(tNow.act + tNow.why) && !/Hold/.test(tNow.said) && /IV q\d+h/.test(tReg) && /^Result: /.test(tNow.said), JSON.stringify(Object.assign({ reg: tReg }, tNow)));
    // Two-level and random-level refusals name only intervals their select offers (q8h-q48h, never q6h), and the
    // no-interval alarm names the regimen whose AUC it quotes.
    const verdictText = () => b.evaluate(() => { const t = ((document.querySelector('#results-content') || {}).innerText || '').replace(/\s+/g, ' ');
      return t.slice(0, t.indexOf('Based on') > 0 ? t.indexOf('Based on') : 900); });
    await b.locator('#mode-btn-twolevels').click();
    await typeInto(b, '#tl-dose', '1000'); await typeInto(b, '#tl-tinf', '1'); await b.locator('#tl-tau').selectOption('24');
    await typeInto(b, '#tl-c1', '13.7'); await typeInto(b, '#tl-c2', '8.0');
    await b.locator('#tl-dose-time-date').fill(day(0)); await typeInto(b, '#tl-dose-time-time', '0000');
    await b.locator('#tl-t1-time-date').fill(day(0)); await typeInto(b, '#tl-t1-time-time', '0200');
    await b.locator('#tl-t2-time-date').fill(day(0)); await typeInto(b, '#tl-t2-time-time', '0600');
    await b.locator('[data-onclick="k31"]').click(); await b.waitForTimeout(500);
    const tlv = await verdictText();
    ok('D27: a two-level refusal at q24h names the intervals that work and never q6h, which two-level mode cannot select',
       /No regimen recommended/.test(tlv) && /IV q8h \(AUC₂₄ \d+\)/.test(tlv) && !/q6h/.test(tlv), tlv.slice(0, 500));
    await typeInto(b, '#age', '25'); await typeInto(b, '#tbw', '95'); await typeInto(b, '#height', '185'); await typeInto(b, '#scr', '0.5');
    await b.locator('#mode-btn-randomlevel').click();
    await typeInto(b, '#rl-dose', '1000'); await typeInto(b, '#rl-tinf', '1'); await typeInto(b, '#rl-c', '3');
    await b.locator('#rl-dose-time-date').fill(day(0)); await typeInto(b, '#rl-dose-time-time', '0000');
    await b.locator('#rl-draw-time-date').fill(day(0)); await typeInto(b, '#rl-draw-time-time', '0800');
    await b.locator('#rl-tau').selectOption('12');
    await b.locator('[data-onclick="k31"]').click(); await b.waitForTimeout(500);
    const rlv = await verdictText();
    ok('D27: a random-level refusal says "No interval from q8h to q48h", and its alarm names the regimen it quotes (1.5 g IV q8h, 357) beside the chosen interval\'s 317',
       /No interval from q8h to q48h reaches/.test(rlv) && /The highest admissible regimen, 1\.5 g IV q8h, falls short at AUC₂₄ 357\./.test(rlv)
       && /2 g IV q12h gives AUC₂₄ 317/.test(rlv) && !/q6h/.test(rlv), rlv.slice(0, 700));
    const bAttr = await attributeInjected(b, bProblems);
    results.problems.push(...bAttr.kept);
    await bctx.close();
    // Focus is not lost after a destructive text action (Task 20b minor): pressed from the keyboard, Delete all
    // profiles, a row's Delete and Clear all fields move focus to the Undo they offer; Undo moves it to the status
    // line that says what came back. Never <body>.
    const fctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const f = await fctx.newPage();
    const fProblems = watch(f, 'task21b-focus');
    await f.goto(BASE + '?v=pwt21bf-' + Date.now(), { waitUntil: 'networkidle' });
    const PKEY = 'ainadara.profiles.v1';
    const mkP = (id, label) => ({ id, schema: 1, label, savedAt: Date.now(), snapshot: { demographics: { age: '60' }, doses: [], levels: [], core: { age: '60' } } });
    const seedP = async () => { await f.evaluate(([k, v]) => { localStorage.setItem(k, v); }, [PKEY, JSON.stringify([mkP('p_f1', 'First'), mkP('p_f2', 'Second')])]);
      await f.reload({ waitUntil: 'networkidle' }); };
    await seedP();
    const focused = () => f.evaluate(() => { const e = document.activeElement;
      return { tag: e ? e.tagName : null, k: e && e.getAttribute ? e.getAttribute('data-onclick') : null, cls: e && e.className ? String(e.className) : '', id: e ? e.id : '',
        text: e ? (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '', visible: !!(e && e.getClientRects().length) }; });
    const press = async (sel) => { const l = f.locator(sel).first(); if (!(await l.count())) return { missing: sel };
      await l.focus(); await f.keyboard.press('Enter'); await f.waitForTimeout(250); return focused(); };
    const d1 = await press('[data-onclick="k100"]:visible');
    await f.keyboard.press('Enter'); await f.waitForTimeout(250);
    const d2 = await focused();
    ok('D27: Delete all profiles (keyboard) moves focus to its Undo; Undo moves it to the status line saying the profiles are back',
       d1.k === 'k97' && d1.visible && d2.tag !== 'BODY' && /profile-status/.test(d2.cls) && d2.visible && /^Restored/.test(d2.text), JSON.stringify({ d1, d2 }));
    await seedP();
    const r1 = await press('.profile-item-btn.delete:visible');
    await f.keyboard.press('Enter'); await f.waitForTimeout(250);
    const r2 = await focused();
    ok('D27: a row\'s Delete (keyboard) moves focus to its Undo; Undo moves it to the status line naming the profile restored',
       r1.k === 'k97' && r1.visible && r2.tag !== 'BODY' && /profile-status/.test(r2.cls) && r2.visible && /^Restored "First"\./.test(r2.text), JSON.stringify({ r1, r2 }));
    for (const [mod, tab, clear, line, field] of [['AUC Precision', 'k2', 'k48', 'undo-auc', '#b-age'], ['Trough', 'k1', 'k32', 'undo-trough', '#age']]) {
      await f.locator(`[data-onclick="${tab}"]`).first().click();
      await typeInto(f, field, '61');
      const c1 = await press(`[data-onclick="${clear}"]`);
      await f.keyboard.press('Enter'); await f.waitForTimeout(300);
      const c2 = await focused();
      const back = await f.locator(field).inputValue();
      ok(`D27: ${mod} Clear all fields (keyboard) moves focus to its Undo; Undo restores the form and moves focus to the status line saying so`,
         c1.k === 'k97' && c1.visible && c2.id === line && c2.visible && /^Form restored\./.test(c2.text) && back === '61', JSON.stringify({ c1, c2, back }));
    }
    const fAttr = await attributeInjected(f, fProblems);
    results.problems.push(...fAttr.kept);
    await fctx.close();
  }
  // ── end Task 21b
  // ── Release 3 (v3.16.0, D28), Task 23: one renal-replacement selector, by real input under the CSP.
  {
    const rctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const r = await rctx.newPage();
    const rProblems = watch(r, 'd28-rrt');
    await r.goto(BASE + '?v=pwd28-' + Date.now(), { waitUntil: 'networkidle' });
    const KINDS = ['ihd', 'hybrid', 'crrt', 'pd', 'none'];
    const both = () => r.evaluate(() => ({ t: document.getElementById('t-rrt').value, b: document.getElementById('b-rrt').value,
      st: state.rrt, bs: bState.rrt, dial: bState.dial, mode: state.calcMode, tile: bState.tile }));
    // Each kind chosen in the Trough column: the AUC column follows, and the reverse.
    const fromTrough = [], fromAuc = [];
    await r.locator('[data-onclick="k1"]').click();
    for (const k of KINDS) { await r.locator('#t-rrt').selectOption(k); fromTrough.push(Object.assign({ k }, await both())); }
    await r.locator('[data-onclick="k2"]').click();
    for (const k of KINDS) { await r.locator('#b-rrt').selectOption(k); fromAuc.push(Object.assign({ k }, await both())); }
    const agree = (x) => x.t === x.k && x.b === x.k && x.st === x.k && x.bs === x.k && x.dial === (x.k === 'ihd') && x.mode === (x.k === 'none' ? 'initial' : x.k);
    ok('D28: each renal-replacement kind chosen in the Trough column is the AUC column\'s, and the reverse; haemodialysis selects Goti 2018 · HD',
       fromTrough.every(agree) && fromAuc.every(agree) && fromTrough[0].tile === 'gotihd' && fromTrough[4].tile === 'goti',
       JSON.stringify({ fromTrough, fromAuc }).slice(0, 300));

    // CRRT and hybrid, by real click, under every tile: refused before any fit, the reference slot, no regimen.
    await typeInto(r, '#b-age', '60'); await typeInto(r, '#b-tbw', '80'); await typeInto(r, '#b-height', '178'); await typeInto(r, '#b-scr', '1.0');
    await r.locator('[data-onclick="k39"]').click();
    await r.locator('[data-onclick="k43"]').click();
    await typeInto(r, '#b-dose-mg-1', '1000'); await typeInto(r, '#b-dose-tinf-1', '1');
    await r.locator('#b-dose-date-1').fill(D2); await typeInto(r, '#b-dose-time-1', '08:00');
    const refusals = [];
    for (const kind of ['crrt', 'hybrid']) {
      for (const tile of ['buelga', 'goti', 'hughes', 'gotihd']) {
        await r.locator('#b-rrt').selectOption('none');
        await r.locator(`#b-model-btn-${tile}`).click();
        await r.locator('#b-rrt').selectOption(kind);
        await r.locator('[data-onclick="k47"]').click(); await r.waitForTimeout(200);
        refusals.push(await r.evaluate(([kind, tile]) => { const el = document.getElementById('b-results');
          return { kind, tile, at: bState.tile, text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120), shown: !!el.offsetParent,
            slot: !!el.querySelector('[data-rrt-reference]'), regimen: !!el.querySelector('.rec-dose, #vx-regimen'), result: !!bState.result,
            crrtBtn: !!el.querySelector('[data-onclick="k103"]') }; }, [kind, tile]));
      }
    }
    ok('D28: CRRT and hybrid are refused by real click under every tile, with the reference slot and no regimen',
       refusals.length === 8 && refusals.every(x => x.shown && x.slot && !x.regimen && !x.result
         && (x.kind === 'crrt' ? /^On CRRT — no model here describes it/.test(x.text) && x.crrtBtn : /^On hybrid therapy \(SLED \/ PIRRT\) — no model or target here describes it/.test(x.text))),
       JSON.stringify(refusals).slice(0, 300));
    // The CRRT refusal's button opens Trough-based · CRRT.
    await r.locator('#b-rrt').selectOption('crrt');
    await r.locator('[data-onclick="k47"]').click(); await r.waitForTimeout(200);
    await r.locator('#b-results [data-onclick="k103"]').click(); await r.waitForTimeout(200);
    const crrtOpen = await r.evaluate(() => ({ trough: getComputedStyle(document.getElementById('app-shell-bayesian')).display === 'none', mode: state.calcMode, rrt: state.rrt }));
    ok('D28: the CRRT refusal opens Trough-based · CRRT', crrtOpen.trough && crrtOpen.mode === 'crrt' && crrtOpen.rrt === 'crrt', JSON.stringify(crrtOpen));

    // The creatinine-based modes are shown unavailable and say why; a click changes nothing.
    const modes = await r.evaluate(() => ['initial', 'level', 'twolevels', 'randomlevel'].map(m => { const b = document.getElementById('mode-btn-' + m);
      const d = document.getElementById(b.getAttribute('aria-describedby') || '-');
      return { m, dis: b.getAttribute('aria-disabled'), desc: d ? d.textContent : '', shown: !!(d && d.offsetParent) }; }));
    // Playwright itself reads aria-disabled as not enabled (it will not click it unforced): a forced click is a pointer press.
    const enabled = await r.locator('#mode-btn-level').isEnabled();
    await r.locator('#mode-btn-level').click({ force: true }); await r.waitForTimeout(100);
    const stillCrrt = await r.evaluate(() => state.calcMode);
    const snap = await r.locator('#mode-btn-initial').ariaSnapshot().catch(() => '');
    ok('D28: on CRRT the four creatinine modes are aria-disabled, described by one visible line, and a click does not switch',
       modes.every(x => x.dis === 'true' && x.shown && x.desc === 'Not used on CRRT. Set Renal replacement to None to use it.') && !enabled && stillCrrt === 'crrt' && /disabled/.test(snap),
       JSON.stringify({ modes, enabled, stillCrrt, snap }).slice(0, 300));
    await r.locator('[data-onclick="k31"]').click(); await r.waitForTimeout(200);
    const tRef = await r.evaluate(() => ((document.getElementById('results-content') || {}).textContent || '').replace(/\s+/g, ' ').trim());
    ok('D28: Trough-based on CRRT refuses a creatinine-based regimen', /^On CRRT — no creatinine-based regimen/.test(tRef) && !/IV q\d+h/.test(tRef), tRef.slice(0, 200));
    await r.locator('#t-rrt').selectOption('none');
    const back = await r.evaluate(() => ({ dis: document.getElementById('mode-btn-initial').getAttribute('aria-disabled'), note: document.getElementById('rrt-mode-note').hidden, mode: state.calcMode }));
    ok('D28: renal replacement None makes the creatinine modes available again', back.dis === null && back.note && back.mode === 'initial', JSON.stringify(back));

    // Review Focus 2: a v3.15.0 profile, Buelga with the Trough haemodialysis flag, loads to the refusal.
    const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'profile-fixtures-v3.13.0.json'), 'utf8')).profiles;
    const bh = JSON.parse(JSON.stringify(fixture[0]));
    bh.id = 'p_d28buelgahd'; bh.label = 'Buelga HD v3.15.0'; bh.snapshot.model = 'buelga'; bh.snapshot.core.hd = true; bh.snapshot.demographics.dial = false;
    await r.evaluate(([k, list]) => { localStorage.setItem(k, JSON.stringify(list)); renderProfileList(); }, ['ainadara.profiles.v1', [bh]]);
    await r.locator('[data-onclick="k2"]').click();
    await r.locator('#app-shell-bayesian .profile-item', { hasText: 'Buelga HD v3.15.0' }).locator('.profile-item-btn.load').click();
    await r.waitForTimeout(300);
    await r.locator('[data-onclick="k47"]').click(); await r.waitForTimeout(300);
    const rf2 = await r.evaluate(() => ({ b: document.getElementById('b-rrt').value, t: document.getElementById('t-rrt').value, tile: bState.tile,
      active: (document.querySelector('#b-model-toggle .model-opt.active') || {}).id, result: !!bState.result,
      text: ((document.getElementById('b-results') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200) }));
    ok('D28: a saved Buelga profile on haemodialysis (v3.15.0) loads to the refusal naming Goti 2018 · HD (Review Focus 2)',
       rf2.b === 'ihd' && rf2.t === 'ihd' && rf2.tile === 'buelga' && rf2.active === 'b-model-btn-buelga' && !rf2.result
       && /^On haemodialysis — only Goti 2018 · HD carries dialysis/.test(rf2.text), JSON.stringify(rf2));
    // Its button selects Goti 2018 · HD, which then runs.
    await r.locator('#b-results [data-onclick="k77"]').click(); await r.waitForTimeout(200);
    const toHd = await r.evaluate(() => ({ tile: bState.tile, rrt: bState.rrt, active: (document.querySelector('#b-model-toggle .model-opt.active') || {}).id }));
    ok('D28: the refusal\'s button selects Goti 2018 · HD, still on haemodialysis', toHd.tile === 'gotihd' && toHd.rrt === 'ihd' && toHd.active === 'b-model-btn-gotihd', JSON.stringify(toHd));

    // Review Focus 1: a refusal is about the renal replacement and tile it was given. Its own button (a tile change)
    // and a selector change each take it off screen, and the placeholder returns.
    const aucArea = () => r.evaluate(() => { const el = document.getElementById('b-results'), ph = document.getElementById('b-placeholder');
      return { refusal: !!el.querySelector('[data-rrt-refusal]'), text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        shown: getComputedStyle(el).display !== 'none', ph: getComputedStyle(ph).display !== 'none', sel: document.getElementById('b-rrt').value }; });
    const afterButton = await aucArea();
    await r.locator('#b-rrt').selectOption('crrt');
    await r.locator('[data-onclick="k47"]').click(); await r.waitForTimeout(200);
    const crrtShown = await aucArea();
    await r.locator('#b-rrt').selectOption('none'); await r.waitForTimeout(100);
    const afterNone = await aucArea();
    await r.locator('#b-rrt').selectOption('hybrid');
    await r.locator('[data-onclick="k47"]').click(); await r.waitForTimeout(200);
    await r.locator('[data-onclick="k1"]').click(); await r.locator('#t-rrt').selectOption('pd'); await r.locator('[data-onclick="k2"]').click(); await r.waitForTimeout(100);
    const afterTrough = await aucArea();
    ok('D28: an AUC refusal goes when its tile (its own button) or the selector (either column) changes; the placeholder returns (Review Focus 1)',
       !afterButton.refusal && afterButton.ph && crrtShown.refusal && /^On CRRT/.test(crrtShown.text)
       && !afterNone.refusal && !afterNone.shown && afterNone.ph && afterNone.sel === 'none' && !afterTrough.refusal && afterTrough.ph && afterTrough.sel === 'pd',
       JSON.stringify({ afterButton, crrtShown, afterNone, afterTrough }));
    await r.locator('#b-rrt').selectOption('none');

    // R74: an older profile with both a PD form and a haemodialysis flag is refused on load; the form and storage stay.
    const bothP = JSON.parse(JSON.stringify(fixture[0]));
    bothP.id = 'p_d28bothflags'; bothP.label = 'Both PD and HD'; bothP.snapshot.core.hd = true; bothP.snapshot.pd.modality = 'ccpd';
    const bothRaw = JSON.stringify([bothP]);
    await r.evaluate(([k, v]) => { localStorage.setItem(k, v); renderProfileList(); }, ['ainadara.profiles.v1', bothRaw]);
    await typeInto(r, '#b-age', '77');
    await r.locator('#app-shell-bayesian .profile-item', { hasText: 'Both PD and HD' }).locator('.profile-item-btn.load').click();
    await r.waitForTimeout(300);
    const r74 = await r.evaluate((raw) => ({ status: [...document.querySelectorAll('#app-shell-bayesian .profile-status')].map(p => p.textContent).join(''),
      age: document.getElementById('b-age').value, rrt: state.rrt, same: localStorage.getItem('ainadara.profiles.v1') === raw }), bothRaw);
    ok('D28: a profile recording both haemodialysis and peritoneal dialysis is refused on load, naming both; the form and storage are unchanged (R74)',
       /records both haemodialysis and peritoneal dialysis/.test(r74.status) && /nothing was loaded/.test(r74.status) && r74.age === '77' && r74.rrt === 'none' && r74.same,
       JSON.stringify(r74));

    // 375 px: the selector, the unavailable modes and their line, and a refusal, with no horizontal scroll.
    await r.setViewportSize({ width: 375, height: 812 });
    await r.locator('#b-rrt').selectOption('hybrid');
    await r.locator('[data-onclick="k47"]').click(); await r.waitForTimeout(200);
    const narrowA = await r.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, h: document.getElementById('b-rrt').getBoundingClientRect().height }));
    await r.locator('[data-onclick="k1"]').click(); await r.waitForTimeout(150);
    const narrowT = await r.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, h: document.getElementById('t-rrt').getBoundingClientRect().height,
      note: !!document.getElementById('rrt-mode-note').offsetParent }));
    ok('D28: at 375 px the selector is a 44 px target and nothing scrolls sideways, in both modules',
       narrowA.sw <= narrowA.iw && narrowT.sw <= narrowT.iw && narrowA.h >= 43.5 && narrowT.h >= 43.5 && narrowT.note, JSON.stringify({ narrowA, narrowT }));
    await r.screenshot({ path: path.join(OUT, 'd28-rrt-375.png') });
    const rAttr = await attributeInjected(r, rProblems);
    results.problems.push(...rAttr.kept);
    await rctx.close();
  }
  // ── end Release 3 Task 23
  // ── Release 3 (v3.16.0, D28), Task 24: typed session rows, hybrid sessions to 24 h, the sessions-per-week caution.
  {
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const s = await sctx.newPage();
    const sProblems = watch(s, 'd28-sessions');
    await s.goto(BASE + '?v=pwd28s-' + Date.now(), { waitUntil: 'networkidle' });
    await s.locator('[data-onclick="k2"]').click();
    await typeInto(s, '#b-age', '64'); await typeInto(s, '#b-tbw', '78'); await typeInto(s, '#b-height', '172'); await typeInto(s, '#b-scr', '6.2');
    await s.locator('[data-onclick="k39"]').click();
    const area = () => s.evaluate(() => { const el = document.getElementById('b-results');
      return { text: (el.textContent || '').replace(/\s+/g, ' ').trim(), refusal: !!el.querySelector('[data-rrt-refusal]'),
        errors: [...el.querySelectorAll('.fe-list li')].map(li => li.textContent.replace(/\s+/g, ' ').trim()), result: !!bState.result }; });

    // Hybrid: the section shows on any tile; a new row is typed hybrid and takes a 14 h length from the keyboard.
    await s.locator('#b-model-btn-buelga').click();
    await s.locator('#b-rrt').selectOption('hybrid');
    const shown = await s.evaluate(() => !document.getElementById('b-hd-wrap').hidden);
    await s.locator('[data-onclick="k74"]').click();
    const hid = await s.evaluate(() => [...document.querySelectorAll('[id^="b-hd-row-"]')].pop().id.split('-').pop());
    const typeDefault = await s.locator(`#b-hd-type-${hid}`).inputValue();
    await s.locator(`#b-hd-date-${hid}`).fill(D1);
    await typeInto(s, `#b-hd-time-${hid}`, '20:00');
    await typeInto(s, `#b-hd-hours-${hid}`, '14');
    await s.keyboard.press('Tab');
    await s.locator('[data-onclick="k47"]').click(); await s.waitForTimeout(200);
    const hyb = Object.assign(await area(), await s.evaluate((id) => ({ hs: (bState.hybridSessions || []).map(x => [x.n, x.hours, x.type, +(x.endH - x.startH).toFixed(2)]),
      max: document.getElementById(`b-hd-hours-${id}`).max, val: document.getElementById(`b-hd-hours-${id}`).value }), hid));
    ok('D28: under hybrid the session section shows, a new row is typed hybrid, and a 14 h length typed by keyboard is read; AUC Precision still refuses',
       shown && typeDefault === 'hybrid' && hyb.max === '24' && hyb.val === '14' && hyb.refusal && !hyb.result && !hyb.errors.length
       && /^On hybrid therapy \(SLED \/ PIRRT\)/.test(hyb.text) && JSON.stringify(hyb.hs) === JSON.stringify([[Number(hid), 14, 'hybrid', 14]]), JSON.stringify({ shown, typeDefault, hyb }));

    // Haemodialysis: the hybrid row is refused naming the row (its type select marked); retyped as haemodialysis, 14 h is prolonged therapy.
    await s.locator('#b-rrt').selectOption('ihd');
    await s.locator('[data-onclick="k47"]').click(); await s.waitForTimeout(200);
    const mism = Object.assign(await area(), await s.evaluate((id) => ({ inv: document.getElementById(`b-hd-type-${id}`).getAttribute('aria-invalid'), tile: bState.tile }), hid));
    ok('D28: on haemodialysis a row typed hybrid is a blocking error naming the row, and the type is marked',
       mism.tile === 'gotihd' && !mism.result && mism.errors.some(e => e === `HD session row ${hid} is typed hybrid while Renal replacement is intermittent haemodialysis.`) && mism.inv === 'true',
       JSON.stringify(mism).slice(0, 300));
    // A real change on the select (macOS Chromium opens a closed select's menu on an arrow key rather than changing it).
    await s.locator(`#b-hd-type-${hid}`).selectOption('ihd');
    await s.locator('[data-onclick="k47"]').click(); await s.waitForTimeout(200);
    const pro = Object.assign(await area(), await s.evaluate((id) => ({ type: document.getElementById(`b-hd-type-${id}`).value, max: document.getElementById(`b-hd-hours-${id}`).max,
      inv: document.getElementById(`b-hd-hours-${id}`).getAttribute('aria-invalid') }), hid));
    ok('D28: on haemodialysis a 14 h session is refused as prolonged therapy, pointing to Hybrid; the length field is marked',
       pro.type === 'ihd' && pro.max === '12' && !pro.result && pro.inv === 'true'
       && pro.errors.some(e => e === `HD session row ${hid}: missing or invalid session length (a session longer than 12 h is prolonged therapy: set Renal replacement to Hybrid (SLED / PIRRT)).`),
       JSON.stringify(pro).slice(0, 400));
    await s.locator(`[data-onclick="k75"][data-arg="${hid}"]`).click();

    // A daily schedule ("every 1 day"), seven sessions: the Goti-HD answer carries the caution, once, citing Rec 13 and Rec 14.
    await s.locator('[data-onclick="k43"]').click();
    const did = await s.evaluate(() => [...document.querySelectorAll('[id^="b-dose-row-"]')].pop().id.split('-').pop());
    await typeInto(s, `#b-dose-mg-${did}`, '2000'); await typeInto(s, `#b-dose-tinf-${did}`, '2');
    await s.locator(`#b-dose-date-${did}`).fill(day(-6)); await typeInto(s, `#b-dose-time-${did}`, '13:00');
    await s.locator('[data-onclick="k46"]').click();
    const lid = await s.evaluate(() => [...document.querySelectorAll('[id^="b-lvl-conc-"]')].pop().id.split('-').pop());
    await typeInto(s, `#b-lvl-conc-${lid}`, '17.4'); await s.locator(`#b-lvl-date-${lid}`).fill(day(-1)); await typeInto(s, `#b-lvl-time-${lid}`, '07:30');
    await s.evaluate(() => { const d = document.querySelector('.hd-sched'); if (d) d.open = true; });
    await s.locator('#b-hds-pattern').selectOption('N');
    await typeInto(s, '#b-hds-n', '1');
    await s.locator('#b-hds-date').fill(day(-6)); await typeInto(s, '#b-hds-time', '08:00');
    await typeInto(s, '#b-hds-hours', '4'); await typeInto(s, '#b-hds-count', '7');
    await s.locator('[data-onclick="k76"]').click();
    const gen = await s.evaluate(() => [...document.querySelectorAll('[id^="b-hd-type-"]')].map(t => t.value));
    await s.locator('[data-onclick="k47"]').click();
    await s.waitForSelector('#b-results #vx-regimen', { timeout: 20000 }); await s.waitForTimeout(300);
    const cau = await s.evaluate(() => { const el = document.getElementById('b-results');
      const notes = [...el.querySelectorAll('.vx-notes .note')].map(n => n.textContent.replace(/\s+/g, ' ').trim());
      const all = [...el.querySelectorAll('#ev-notes .note')].map(n => n.textContent.replace(/\s+/g, ' ').trim());
      return { result: !!bState.result, cautions: (bState.result && bState.result.cautions || []).length,
        inline: notes.filter(t => /More than three sessions in seven days/.test(t)), all: all.filter(t => /More than three sessions in seven days/.test(t)).length }; });
    ok('D28: a daily schedule generated "every 1 day" is typed haemodialysis, and the Goti-HD answer carries one caution citing Rybak 2020 Rec 13 and Rec 14',
       gen.length === 7 && gen.every(t => t === 'ihd') && cau.result && cau.cautions === 1 && cau.inline.length === 1 && cau.all === 1
       && /7 sessions start within seven days/.test(cau.inline[0]) && /Rybak 2020 Rec 13/.test(cau.inline[0]) && /Rec 14/.test(cau.inline[0]) && /changes no number/.test(cau.inline[0]),
       JSON.stringify({ gen, cau }).slice(0, 400));

    // The final review's I1 (R104), by real clicks: Clear all fields in the Trough column sets Renal replacement None in
    // both columns and keeps the session rows; with the sex chosen again, Run is refused naming each row and the selector.
    await s.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await s.locator('[data-onclick="k32"]').click();
    await s.locator('[data-onclick="k2"]').click();
    await s.locator('[data-onclick="k39"]').click();
    await s.locator('[data-onclick="k47"]').click(); await s.waitForTimeout(250);
    const off = Object.assign(await area(), await s.evaluate(() => ({ rrt: document.getElementById('b-rrt').value, tile: bState.tile,
      rows: document.querySelectorAll('[id^="b-hd-row-"]').length, regimen: !!document.querySelector('#b-results #vx-regimen') })));
    ok('D28 (final review I1, R104): after Clear all fields in the Trough column, AUC Precision on the Goti-HD course with seven sessions is refused, each row named against Renal replacement None, with no regimen',
       off.rrt === 'none' && off.tile === 'goti' && off.rows === 7 && !off.result && !off.regimen
       && off.errors.filter(e => /^HD session row \d+ is typed haemodialysis while Renal replacement is None\.$/.test(e)).length === 7, JSON.stringify(off).slice(0, 500));

    // 375 px: a typed row's select and length field are 44 px targets and nothing scrolls sideways.
    await s.setViewportSize({ width: 375, height: 812 });
    await s.waitForTimeout(150);
    const narrow = await s.evaluate(() => { const t = document.querySelector('[id^="b-hd-type-"]'), h = document.querySelector('[id^="b-hd-hours-"]');
      return { sw: document.documentElement.scrollWidth, iw: innerWidth, th: t.getBoundingClientRect().height, hh: h.getBoundingClientRect().height,
        tr: t.getBoundingClientRect().right, hr: h.getBoundingClientRect().right }; });
    ok('D28: at 375 px a session row\'s type and length are 44 px targets inside the screen, with no horizontal scroll',
       narrow.sw <= narrow.iw && narrow.th >= 43.5 && narrow.hh >= 43.5 && narrow.tr <= narrow.iw && narrow.hr <= narrow.iw, JSON.stringify(narrow));
    await s.locator('[id^="b-hd-row-"]').first().scrollIntoViewIfNeeded();
    await s.screenshot({ path: path.join(OUT, 'd28-sessions-375.png') });
    const sAttr = await attributeInjected(s, sProblems);
    results.problems.push(...sAttr.kept);
    await sctx.close();
  }
  // ── end Release 3 Task 24
  // ── Release 3 (v3.16.0, D28), Task 25: the CRRT and hybrid guideline references and the local maximum, by real input.
  {
    const gctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const g = await gctx.newPage();
    const gProblems = watch(g, 'd28-reference');
    await g.goto(BASE + '?v=pwd28g-' + Date.now(), { waitUntil: 'networkidle' });
    await g.evaluate(() => { localStorage.removeItem('vanco.rrt.local'); localStorage.removeItem('vanco.pd.local'); });
    const txt = (sel) => g.evaluate((sel) => ((document.querySelector(sel) || {}).textContent || '').replace(/\s+/g, ' ').trim(), sel);
    const BAND = /15\s*[–-]\s*20/;
    const paper = () => g.evaluate(() => { window.dispatchEvent(new Event('beforeprint'));
      const t = ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' ');
      window.dispatchEvent(new Event('afterprint')); return t; });

    // Trough-based · CRRT: the Rec 16 table for the Trough weight, by real click; it prints, closing with the disclaimer.
    await g.locator('[data-onclick="k1"]').click();
    await typeInto(g, '#tbw', '70');
    await g.locator('#t-rrt').selectOption('crrt');
    await g.locator('[data-onclick="k31"]').click(); await g.waitForTimeout(200);
    const tC = await txt('#results-content'), tCp = await paper();
    ok('D28: Trough-based · CRRT shows the Rybak 2020 Rec 16 reference for the Trough weight, each cell with its mg/kg; it prints with the disclaimer',
       /^On CRRT/.test(tC) && /Guideline reference · CRRT/.test(tC) && /Rybak 2020, Rec 16 \(B-II\), for 70 kg actual body weight/.test(tC)
       && ['1.5 g', '20 mg/kg', '1.75 g', '25 mg/kg', '500 mg', '7.5 mg/kg', '750 mg', '10 mg/kg'].every(x => tC.includes(x)) && /at most 3 g \(Rybak 2020, Rec 11\)/.test(tC)
       && /Guideline reference · CRRT/.test(tCp) && /not clinically validated/.test(tCp), JSON.stringify({ tC: tC.slice(0, 300), tCp: tCp.slice(-160) }));

    // Trough-based · hybrid (R73): creatinine, loading dose, amputation and the trough target hidden; weight kept; no 15–20 anywhere.
    await g.locator('#t-rrt').selectOption('hybrid');
    await g.locator('[data-onclick="k31"]').click(); await g.waitForTimeout(200);
    const tH = await txt('#results-content');
    const col = await g.evaluate(() => ({ scr: !!document.getElementById('scr-u').offsetParent, ld: !!document.getElementById('section-ld').offsetParent,
      amp: !!document.getElementById('amp-section').offsetParent, tbw: !!document.getElementById('tbw-u').offsetParent,   // the fields typed in (D35)
      target: !!document.getElementById('trough-min').offsetParent, ref: !!document.getElementById('section-rrt').offsetParent, screen: document.body.innerText }));
    const tHp = await paper();
    ok('D28: Trough-based · hybrid hides creatinine, loading dose and the trough target (R73), keeps weight, shows the Rec 15 reference, and no 15–20 band is on screen or paper',
       !col.scr && !col.ld && !col.amp && col.tbw && !col.target && col.ref && /Rybak 2020, Rec 15 \(B-III\)/.test(tH)
       && /No pre-session target has been validated for hybrid therapy/.test(tH) && /within 2 h of its end reads falsely low/.test(tH)
       && !BAND.test(col.screen) && /Guideline reference · hybrid/.test(tHp) && !BAND.test(tHp) && /not clinically validated/.test(tHp),
       JSON.stringify({ col: Object.assign({}, col, { screen: (col.screen.match(/.{0,40}15\s*[–-]\s*20.{0,40}/) || [''])[0] }), tH: tH.slice(0, 200) }));

    // AUC Precision on hybrid (the selector is one value): a session row speaks of hybrid; the reference names its end.
    await g.locator('[data-onclick="k2"]').click();
    await typeInto(g, '#b-tbw', '70');
    await g.locator('[data-onclick="k74"]').click();
    const hid = await g.evaluate(() => [...document.querySelectorAll('[id^="b-hd-row-"]')].pop().id.split('-').pop());
    await g.locator(`#b-hd-date-${hid}`).fill(D2); await typeInto(g, `#b-hd-time-${hid}`, '08:00'); await typeInto(g, `#b-hd-hours-${hid}`, '8');
    await g.keyboard.press('Tab');
    const copy = { head: await txt('#b-hd-heading'), add: await txt('#b-hd-add'), hint: await txt('#b-hd-hint'), row: await txt(`#b-hd-n-${hid}`) };
    await g.locator('[data-onclick="k47"]').click(); await g.waitForTimeout(200);
    const aH = await txt('#b-results');
    const endWant = await g.evaluate((d) => fmtClock(new Date(`${d}T08:00`).getTime() / 3600000 + 8), D2);
    const aHp = await paper();
    ok('D28: AUC Precision on hybrid: the refusal, then the Rec 15 reference for the AUC weight naming the logged session\'s end; the section says hybrid sessions; it prints',
       copy.head === 'Hybrid sessions' && copy.add === '+ Add session' && copy.row === `Session ${hid}` && /Nothing is fitted/.test(copy.hint) && !/Goti-HD|pre-HD/.test(copy.hint)
       && /^On hybrid therapy/.test(aH) && /for 70 kg actual body weight/.test(aH) && aH.includes(`Session ${hid} ends ${endWant}`) && !BAND.test(aH)
       && /Guideline reference · hybrid/.test(aHp) && aHp.includes(`ends ${endWant}`) && /not clinically validated/.test(aHp) && !/Nothing to print yet/.test(aHp),
       JSON.stringify({ copy, aH: aH.slice(0, 400), endWant, aHp: aHp.slice(0, 200) }));
    await g.locator(`[data-onclick="k75"][data-arg="${hid}"]`).click();

    // AUC Precision on CRRT at 140 kg: the 3 g cap marked; a local maximum typed by keyboard redraws it in place; Clear restores it.
    await g.locator('#b-rrt').selectOption('crrt');
    await typeInto(g, '#b-tbw', '140');
    await g.locator('[data-onclick="k47"]').click(); await g.waitForTimeout(200);
    const before = await txt('#b-results');
    const aCp = await paper();
    await g.locator('#b-rrt-settings summary').click();
    await typeInto(g, '#b-rrt-set-max', '2000'); await g.keyboard.press('Tab'); await g.waitForTimeout(150);
    const set = { text: await txt('#b-results'), ls: await g.evaluate(() => localStorage.getItem('vanco.rrt.local')), other: await g.evaluate(() => document.getElementById('t-rrt-set-max').value) };
    await g.locator('#b-rrt-settings [data-onclick="k106"]').click(); await g.waitForTimeout(150);
    const cleared = { text: await txt('#b-results'), ls: await g.evaluate(() => localStorage.getItem('vanco.rrt.local')),
      field: await g.evaluate(() => document.getElementById('b-rrt-set-max').value), status: await txt('#b-rrt-set-status') };
    ok('D28: AUC Precision on CRRT prints its reference; a local maximum typed by keyboard redraws the marked cells as "your setting"; Clear removes it and Rec 11 returns',
       /^On CRRT/.test(before) && /3 g\*/.test(before) && /at most 3 g \(Rybak 2020, Rec 11\)/.test(before) && /Guideline reference · CRRT/.test(aCp) && /not clinically validated/.test(aCp)
       && /2 g\*/.test(set.text) && /at most 2 g \(your setting\)/.test(set.text) && !/at most 3 g/.test(set.text) && JSON.parse(set.ls || '{}').maxDoseMg === 2000 && set.other === '2000'
       && /3 g\*/.test(cleared.text) && /at most 3 g \(Rybak 2020, Rec 11\)/.test(cleared.text) && cleared.ls === null && cleared.field === '' && /^Cleared/.test(cleared.status),
       JSON.stringify({ before: before.slice(-300), set: Object.assign({}, set, { text: set.text.slice(-300) }), cleared: Object.assign({}, cleared, { text: cleared.text.slice(-200) }) }));

    // Task 29 (R84): a g-for-mg slip ("2") typed by keyboard is not a setting: nothing is stored, the line says so,
    // and the reference keeps the Rec 11 cap, never "at most 2 mg".
    await typeInto(g, '#b-rrt-set-max', '2'); await g.keyboard.press('Tab'); await g.waitForTimeout(150);
    const slip = { text: await txt('#b-results'), ls: await g.evaluate(() => localStorage.getItem('vanco.rrt.local')), status: await txt('#b-rrt-set-status') };
    ok('D28: Task 29 (R84, R101): a local maximum of "2" (below one 250 mg step) is not stored, the line says so, and the CRRT reference keeps the Rec 11 cap',
       slip.ls === null && /Maximum single dose of 2 mg is below 250 mg: a maximum must be at least 250 mg/.test(slip.status) && /not saved/.test(slip.status)
       && /at most 3 g \(Rybak 2020, Rec 11\)/.test(slip.text) && !/2 mg/.test(slip.text),
       JSON.stringify(Object.assign({}, slip, { text: slip.text.slice(-300) })));
    await g.evaluate(() => { document.getElementById('b-rrt-set-max').value = ''; });

    // The PD settings' Clear removes a stored PD maximum.
    await g.locator('[data-onclick="k1"]').click();
    await g.locator('#t-rrt').selectOption('pd');
    await g.locator('#section-pd .pd-settings summary').click();
    await typeInto(g, '#pd-set-max', '1500'); await g.keyboard.press('Tab'); await g.waitForTimeout(100);
    const pdSet = await g.evaluate(() => localStorage.getItem('vanco.pd.local'));
    await g.locator('[data-onclick="k107"]').click(); await g.waitForTimeout(100);
    const pdClr = await g.evaluate(() => ({ ls: localStorage.getItem('vanco.pd.local'), field: document.getElementById('pd-set-max').value, st: document.getElementById('pd-set-status').textContent }));
    ok('D28: the PD settings\' Clear removes the stored PD maximum (vanco.pd.local) and empties the field',
       JSON.parse(pdSet || '{}').maxDoseMg === 1500 && pdClr.ls === null && pdClr.field === '' && /^Cleared/.test(pdClr.st), JSON.stringify({ pdSet, pdClr }));
    // Task 29 (R84): the same slip in the PD settings is not stored either.
    await typeInto(g, '#pd-set-max', '2'); await g.keyboard.press('Tab'); await g.waitForTimeout(100);
    const pdSlip = await g.evaluate(() => ({ ls: localStorage.getItem('vanco.pd.local'), st: document.getElementById('pd-set-status').textContent }));
    ok('D28: Task 29 (R84, R101): a PD maximum of "2" is not stored and the settings line says so',
       JSON.parse(pdSlip.ls || '{}').maxDoseMg == null && /Maximum single dose of 2 mg is below 250 mg: a maximum must be at least 250 mg/.test(pdSlip.st) && /not saved/.test(pdSlip.st), JSON.stringify(pdSlip));
    await g.evaluate(() => { document.getElementById('pd-set-max').value = ''; localStorage.removeItem('vanco.pd.local'); });

    // 375 px: the hybrid reference and its settings, with no horizontal scroll.
    await g.setViewportSize({ width: 375, height: 812 });
    await g.locator('#t-rrt').selectOption('hybrid');
    await g.locator('[data-onclick="k31"]').click(); await g.waitForTimeout(200);
    const narrow = await g.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth,
      table: (document.querySelector('#results-content .rrt-ref-table') || { getBoundingClientRect: () => ({ right: 9999 }) }).getBoundingClientRect().right }));
    ok('D28: at 375 px the hybrid reference fits the screen, with no horizontal scroll', narrow.sw <= narrow.iw && narrow.table <= narrow.iw, JSON.stringify(narrow));
    await g.locator('#results-content .rrt-ref').scrollIntoViewIfNeeded();
    await g.screenshot({ path: path.join(OUT, 'd28-reference-375.png') });
    const gAttr = await attributeInjected(g, gProblems);
    results.problems.push(...gAttr.kept);
    await gctx.close();
  }
  // ── end Release 3 Task 25
  // ── Release 3 (v3.16.0, D28), Task 27: the level-based CRRT answer, by keyboard. A fictional 70 kg patient on CVVHDF at
  // 2000 mL/h, a level of 10 mg/L at D-2 06:00, 750 mg over 1 h at D-2 12:00, 13.9 mg/L at D-1 06:00 (a 23 h half-life on
  // the circuit), on a fixed clock (today 10:00).
  {
    const cctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const c = await cctx.newPage();
    const cProblems = watch(c, 'd28-crrt');
    await c.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await c.goto(BASE + '?v=pwd28c-' + Date.now(), { waitUntil: 'networkidle' });
    await c.evaluate(() => { localStorage.removeItem('vanco.rrt.local'); });
    const txt = (sel) => c.evaluate((sel) => ((document.querySelector(sel) || {}).textContent || '').replace(/\s+/g, ' ').trim(), sel);
    const press = async (sel) => { await c.locator(sel).focus(); await c.keyboard.press('Enter'); };
    const run = async () => { await press('[data-onclick="k31"]'); await c.waitForTimeout(250); };
    await c.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await c.locator('#t-rrt').selectOption('crrt');
    const col = await c.evaluate(() => ({ crrt: getComputedStyle(document.getElementById('section-crrt')).display !== 'none',
      renal: getComputedStyle(document.getElementById('section-renal')).display, shared: getComputedStyle(document.getElementById('section-trough-shared')).display,
      tbw: !!document.getElementById('tbw-u').offsetParent, vd: document.getElementById('crrt-vd').value, goal: document.getElementById('crrt-goal-min').value }));
    ok('D28: Trough-based · CRRT shows its own form; creatinine and the PK model hidden, weight kept; no volume basis and no goal preselected',
       col.crrt && col.renal === 'none' && col.shared === 'none' && col.tbw && col.vd === '' && col.goal === '', JSON.stringify(col));
    // The final review's I3 (R106) and minor 3: the placeholder says what CRRT gives (no CrCl, no AUC₂₄ regimen); the course
    // Modality select is described by a visible hint that a later change goes on an effluent rate row.
    const ph = await c.evaluate(() => ({ text: (document.getElementById('results-placeholder').textContent || '').replace(/\s+/g, ' ').trim(),
      hint: (document.getElementById('crrt-modality-hint') || {}).textContent || '', shown: !!(document.getElementById('crrt-modality-hint') || {}).offsetParent,
      desc: document.getElementById('crrt-modality').getAttribute('aria-describedby') }));
    ok('D28 (final review I3, R106): on CRRT the result placeholder names the reference, the decline and "Draw a level", and promises no CrCl and no AUC₂₄; the Modality select carries its hint',
       /Rybak 2020's reference doses/.test(ph.text) && /Draw a level/.test(ph.text) && !/CrCl|AUC₂₄|400–600/.test(ph.text)
       && ph.shown && ph.desc === 'crrt-modality-hint' && /effluent rate row/.test(ph.hint), JSON.stringify(ph));
    // The reference before any level, with the effluent rate entered.
    await typeInto(c, '#tbw', '70');
    await c.selectOption('#crrt-modality', 'cvvhdf');
    await press('[data-onclick="k108"][data-arg="circ"]');
    await c.locator('#crrt-circ-ondate-1').fill(day(-3)); await typeInto(c, '#crrt-circ-ontime-1', '0800');
    await press('[data-onclick="k108"][data-arg="eff"]');
    await typeInto(c, '#crrt-eff-ml-1', '2000'); await c.locator('#crrt-eff-date-1').fill(day(-3)); await typeInto(c, '#crrt-eff-time-1', '0800');
    await c.selectOption('#crrt-urine', 'anuric');
    await run();
    const ref = await txt('#results-content');
    ok('D28: CRRT before any level: the Rec 16 reference for the weight, the effluent line from the rate entered, modality and rate as recorded',
       /^On CRRT — no creatinine-based regimen/.test(ref) && /Rybak 2020, Rec 16 \(B-II\), for 70 kg actual body weight/.test(ref)
       && /Effluent 2000 mL\/h is 28\.6 mL\/kg\/h at 70 kg/.test(ref) && /CVVHDF · effluent 2000 mL\/h, as recorded/.test(ref) && !/AUC₂₄|AUC24/.test(ref), ref.slice(0, 500));
    // The course, by keyboard: basis, goal preset, two levels around a dose.
    await c.selectOption('#crrt-vd', 'bauer');
    await press('[data-goal-for="crrt"] [data-onclick="k85"][data-arg="15|20"]');
    await press('[data-onclick="k108"][data-arg="lvl"]');
    await typeInto(c, '#crrt-lvl-conc-1', '10'); await c.locator('#crrt-lvl-date-1').fill(day(-2)); await typeInto(c, '#crrt-lvl-time-1', '0600');
    // R107: one level measures no decline; "Draw a level", with the Rec 16 reference still shown under its lead.
    await run();
    const one = await txt('#results-content');
    ok('D28 (R107): CRRT with one level: "Draw a level", and the Rybak 2020 Rec 16 reference for the weight under the lead "until two levels"',
       /Draw a level: one level measures no decline/.test(one) && /Until two levels drawn with the circuit running/.test(one)
       && /Rybak 2020, Rec 16 \(B-II\), for 70 kg actual body weight/.test(one) && !/rec-dose/.test(one), one.slice(0, 600));
    await press('[data-onclick="k108"][data-arg="dose"]');
    await typeInto(c, '#crrt-dose-mg-1', '750'); await typeInto(c, '#crrt-dose-tinf-1', '1'); await c.locator('#crrt-dose-date-1').fill(day(-2)); await typeInto(c, '#crrt-dose-time-1', '1200');
    await press('[data-onclick="k108"][data-arg="lvl"]');
    await typeInto(c, '#crrt-lvl-conc-2', '13.9'); await c.locator('#crrt-lvl-date-2').fill(day(-1)); await typeInto(c, '#crrt-lvl-time-2', '0600');
    await run();
    const d = await c.evaluate(() => {
      const t = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const rec = document.querySelector('#results-content tr.is-rec th');
      return { verdict: t('#results-content .crrt-verdict'), all: t('#results-content'), rec: rec ? rec.textContent.trim() : '', lv: document.querySelectorAll('#results-content svg .pd-lv').length,
        said: (document.getElementById('sr-announce') || {}).textContent || '', pdGoal: document.getElementById('pd-goal-min').value,
        pressed: document.querySelector('[data-goal-for="crrt"] [data-arg="15|20"]').getAttribute('aria-pressed'),
        pdPressed: document.querySelector('[data-goal-for="pd"] [data-arg="15|20"]').getAttribute('aria-pressed') };
    });
    const drawWant = await c.evaluate(() => fmtClock(new Date(Date.now() + 24 * 3600000).getTime() / 3600000));
    ok('D28: a full CRRT course by keyboard reaches a dose: the expected range at the default draw 24 h on, the pick marked in the options, the chart, modality and rate named, no AUC',
       /^Give [\d.]+ (g|mg) IV now/.test(d.verdict) && /Expected [\d.]+–[\d.]+ mg\/L at/.test(d.verdict) && d.verdict.includes(`Draw the next level ${drawWant}`) && /24 h after the dose \(default\)/.test(d.verdict)
       && /CVVHDF · effluent 2000 mL\/h/.test(d.verdict) && d.rec && d.verdict.indexOf(d.rec) > 0 && d.lv === 2 && !/AUC/.test(d.all),
       JSON.stringify(d).slice(0, 400));
    ok('D28: the CRRT answer is announced; the goal preset is pressed in the CRRT control only, and the PD goal stays empty (one control, a value per mode)',
       /^Result: CRRT, IV vancomycin/.test(d.said) && d.pressed === 'true' && d.pdPressed === 'false' && d.pdGoal === '', JSON.stringify({ said: d.said.slice(0, 120), pressed: d.pressed, pdPressed: d.pdPressed, pdGoal: d.pdGoal }));
    // The final review's C1 (R103): a recheck an hour after the second level (13.5 mg/L) is under 12 h after it, so it is
    // not used for the rate and the dose picked is unchanged; the decline table says why.
    await press('[data-onclick="k108"][data-arg="lvl"]');
    await typeInto(c, '#crrt-lvl-conc-3', '13.5'); await c.locator('#crrt-lvl-date-3').fill(day(-1)); await typeInto(c, '#crrt-lvl-time-3', '0700');
    await run();
    const re = await c.evaluate(() => { const rec = document.querySelector('#results-content tr.is-rec th');
      return { rec: rec ? rec.textContent.trim() : '', decline: ((document.getElementById('crrt-decline') || {}).textContent || '').replace(/\s+/g, ' ') }; });
    ok('D28 (final review C1, R103): a level an hour after the second changes no dose; its interval reads "assay rounding, not a decline; not used"',
       re.rec && re.rec === d.rec && /assay rounding, not a decline; not used/.test(re.decline) && /1 interval used/.test(re.decline), JSON.stringify(re).slice(0, 400));
    // Review Focus 3: stop the circuit an hour ago; the answer becomes "Draw a level", with no options.
    await c.locator('#crrt-circ-offdate-1').fill(day(0)); await typeInto(c, '#crrt-circ-offtime-1', '0900');
    await run();
    const stop = await c.evaluate(() => ({ v: ((document.querySelector('#results-content .crrt-verdict') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      options: !!document.getElementById('crrt-options'), rec: !!document.querySelector('#results-content .rec-dose') }));
    const stopWant = await c.evaluate(() => fmtClock(new Date(Date.now() - 3600000).getTime() / 3600000));
    ok('D28 (Review Focus 3): the circuit stopped an hour ago: "Draw a level", naming the stop, with no dose and no options',
       /^Draw a level/.test(stop.v) && stop.v.includes(`the circuit stopped at ${stopWant} since the decline was measured`) && !stop.options && !stop.rec, JSON.stringify(stop).slice(0, 300));
    const paper = await c.evaluate(() => { window.dispatchEvent(new Event('beforeprint'));
      const t = ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' ');
      window.dispatchEvent(new Event('afterprint')); return t; });
    ok('D28: the CRRT answer prints: "Draw a level", the modality and rate, closing with the disclaimer',
       /Draw a level/.test(paper) && /CVVHDF/.test(paper) && /2000 mL\/h/.test(paper) && /not clinically validated/.test(paper) && !/AUC/.test(paper), paper.slice(0, 300));
    // 375 px: the CRRT rows and the answer fit, with no horizontal scroll.
    await c.setViewportSize({ width: 375, height: 812 });
    await c.waitForTimeout(150);
    const narrow = await c.evaluate(() => {
      const rights = ['crrt-circ-offtime-1', 'crrt-eff-mod-1', 'crrt-eff-ml-1', 'crrt-lvl-time-2'].map(id => document.getElementById(id).getBoundingClientRect());
      return { sw: document.documentElement.scrollWidth, iw: innerWidth, right: Math.max(...rights.map(r => r.right)), minH: Math.min(...rights.map(r => r.height)) };
    });
    ok('D28: at 375 px the CRRT rows fit the screen as 44 px targets, with no horizontal scroll', narrow.sw <= narrow.iw && narrow.right <= narrow.iw && narrow.minH >= 43.5, JSON.stringify(narrow));
    await c.locator('#section-crrt').scrollIntoViewIfNeeded();
    await c.screenshot({ path: path.join(OUT, 'd28-crrt-375.png') });
    const cAttr = await attributeInjected(c, cProblems);
    results.problems.push(...cAttr.kept);
    await cctx.close();
  }
  // ── end Release 3 Task 27
  // ── Release 3 (v3.16.0, D28), Task 28: the peak-equation haemodialysis reading from browser-only settings. A fictional
  // 80 kg patient, a pre-dialysis level of 18 mg/L at 07:00 today, the session at 11:00, the previous one ended two days
  // ago; the four settings are typed here as the user would (test values only; the app ships none), on a fixed clock.
  {
    const hctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const h = await hctx.newPage();
    const hProblems = watch(h, 'd28-hd');
    await h.clock.setFixedTime(new Date(`${day(0)}T10:00`));
    await h.goto(BASE + '?v=pwd28h-' + Date.now(), { waitUntil: 'networkidle' });
    await h.evaluate(() => { localStorage.removeItem('vanco.hd.local'); localStorage.removeItem('vanco.rrt.local'); });
    const txt = (sel) => h.evaluate((sel) => ((document.querySelector(sel) || {}).textContent || '').replace(/\s+/g, ' ').trim(), sel);
    const press = async (sel) => { await h.locator(sel).focus(); await h.keyboard.press('Enter'); };
    const run = async () => { await press('[data-onclick="k31"]'); await h.waitForTimeout(250); };
    const order = (t) => ({ notice: t.indexOf('On haemodialysis — use AUC Precision'), title: t.indexOf('Peak-equation reading (your settings)') });
    await h.locator('.module-tab', { hasText: 'Trough' }).first().click();
    await h.locator('#t-rrt').selectOption('ihd');
    const col = await h.evaluate(() => ({ hd: getComputedStyle(document.getElementById('section-hd')).display !== 'none',
      renal: getComputedStyle(document.getElementById('section-renal')).display, ld: getComputedStyle(document.getElementById('section-ld')).display,
      shared: getComputedStyle(document.getElementById('section-trough-shared')).display, tbw: !!document.getElementById('tbw-u').offsetParent,
      fields: ['hd-set-frac', 'hd-set-peak', 'hd-set-vd', 'hd-set-hold'].map(id => document.getElementById(id).value).join('|') }));
    ok('D28: Trough-based on haemodialysis shows its own section; creatinine, the loading dose and the PK model hidden (R73), weight kept; no setting has a value',
       col.hd && col.renal === 'none' && col.ld === 'none' && col.shared === 'none' && col.tbw && col.fields === '|||', JSON.stringify(col));
    await typeInto(h, '#tbw', '80');
    await typeInto(h, '#hd-pre', '18');
    await h.locator('#hd-pre-date').fill(day(0)); await typeInto(h, '#hd-pre-time', '0700');
    await h.locator('#hd-start-date').fill(day(0)); await typeInto(h, '#hd-start-time', '1100');
    await h.locator('#hd-prev-date').fill(day(-2)); await typeInto(h, '#hd-prev-time', '1600');
    await run();
    const empty = await txt('#results-content'), eo = order(empty);
    ok('D28: with storage empty the reading names all four settings and where to set them, below the Goti-HD pointer',
       eo.notice === 0 && eo.title > 0 && /No reading/.test(empty) && /Not set: Fraction remaining after the session, Target peak, Volume of distribution, Hold level\./.test(empty)
       && /Your settings \(this browser\)/.test(empty) && !/\d+ mg after the session/.test(empty), empty.slice(0, 600));
    // The four settings, by keyboard: open the settings, type each and Tab on (each saves on change; the reading follows).
    await press('#hd-settings > summary');
    for (const [id, v] of [['#hd-set-frac', '0.65'], ['#hd-set-peak', '25'], ['#hd-set-vd', '0.7'], ['#hd-set-hold', '25']]) {
      await h.locator(id).focus(); await h.keyboard.type(v); await h.keyboard.press('Tab');
    }
    await h.waitForTimeout(250);
    const dose = await h.evaluate(() => ({ t: ((document.getElementById('results-content') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      stored: localStorage.getItem('vanco.hd.local'), state: (document.querySelector('[data-hd-reading]') || { dataset: {} }).dataset.hdReading,
      rec: !!document.querySelector('#results-content .rec-dose') }));
    const dor = order(dose.t);
    ok('D28: the four settings typed by keyboard give a reading: 750 mg after the session, each setting marked "your setting", the pointer still first; stored in this browser only',
       dose.state === 'dose' && dor.notice === 0 && dor.title > 0 && /750 mg after the session/.test(dose.t) && /0\.65 \(your setting\)/.test(dose.t)
       && /0\.7 L\/kg \(your setting\)/.test(dose.t) && /25 mg\/L \(your setting\)/.test(dose.t) && /11\.7 mg\/L/.test(dose.t) && !dose.rec
       && dose.stored === JSON.stringify({ fractionRemaining: 0.65, targetPeak: 25, vdPerKg: 0.7, holdPreMgL: 25 }), JSON.stringify({ state: dose.state, stored: dose.stored, t: dose.t.slice(0, 500) }));
    const paper = await h.evaluate(() => { window.dispatchEvent(new Event('beforeprint'));
      const t = ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' ');
      window.dispatchEvent(new Event('afterprint')); return t; });
    ok('D28: the reading prints beneath the Goti-HD pointer, with its settings marked and the disclaimer',
       /use AUC Precision/.test(paper) && /Peak-equation reading \(your settings\)/.test(paper) && /your setting\)/.test(paper) && /750 mg/.test(paper) && /not clinically validated/.test(paper), paper.slice(0, 400));
    // A level drawn an hour after the previous session's end is refused, naming the 2 h rule; then Clear.
    await h.locator('#hd-prev-date').fill(day(0)); await typeInto(h, '#hd-prev-time', '0600');
    await run();
    const soon = await txt('#results-content'), so = order(soon);
    ok('D28: a pre-dialysis level drawn an hour after the previous session ended is refused, naming the 2 h rule; the pointer stays first',
       so.notice === 0 && so.title > 0 && /Too soon after the previous session/.test(soon) && /within 2 h of the previous session's end/.test(soon) && !/mg after the session/.test(soon), soon.slice(0, 500));
    // v3.16.1: a data-check refusal heading is drawn in ink, never the alarm hue (DESIGN.md: alarm is top-tier safety only).
    const soonHead = await h.evaluate(() => { const e = document.querySelector('#results-content .vx-regimen-refuse'), ink = document.createElement('span');
      ink.style.color = 'var(--ink)'; document.body.appendChild(ink); const want = getComputedStyle(ink).color; ink.remove();
      return e ? { word: e.textContent.trim(), color: getComputedStyle(e).color, ink: want, hold: !!document.querySelector('#results-content .vx-regimen-hold') } : null; });
    ok('v3.16.1: the "Too soon after the previous session" heading is ink, not the alarm hue',
       !!soonHead && soonHead.word === 'Too soon after the previous session' && soonHead.color === soonHead.ink && !soonHead.hold, JSON.stringify(soonHead));
    await h.locator('#hd-prev-date').fill(day(-2)); await typeInto(h, '#hd-prev-time', '1600');
    await run();
    // v3.19.0 (U16): a morning level before an afternoon session (04:00 → 17:00, 13 h) is read; one drawn the day before
    // (07:00 → next day 11:00, 28 h) is refused as not this session's pre-dialysis level.
    await typeInto(h, '#hd-pre-time', '0400'); await typeInto(h, '#hd-start-time', '1700');
    await run();
    const amPm = await h.evaluate(() => (document.querySelector('[data-hd-reading]') || { dataset: {} }).dataset.hdReading);
    await h.locator('#hd-pre-date').fill(day(-1)); await typeInto(h, '#hd-pre-time', '0700'); await typeInto(h, '#hd-start-time', '1100');
    await run();
    const stale = await txt('#results-content');
    ok('v3.19.0: a 04:00 level before a 17:00 session gives a reading; a level drawn 28 h before the session is refused as "Not a pre-dialysis level", naming the 24 h window and the morning labs',
       amPm === 'dose' && /Not a pre-dialysis level/.test(stale) && /28 h before this session's start/.test(stale) && /more than 24 h before it/.test(stale) && /morning labs/.test(stale) && !/mg after the session/.test(stale),
       JSON.stringify({ amPm, stale: stale.slice(0, 500) }));
    await h.locator('#hd-pre-date').fill(day(0));
    await run();
    // Review: a malformed form shows its errors by real click, with the Goti 2018 · HD pointer still visible above them.
    await typeInto(h, '#hd-pre', '200');
    await h.locator('[data-onclick="k31"]:visible').first().click(); await h.waitForTimeout(250);
    const malformed = await h.evaluate(() => {
      const rc = document.getElementById('results-content'), n = rc && rc.querySelector('.note'), e = rc && rc.querySelector('li[id^="fe-trough-"]');
      const b = rc && rc.querySelector('[data-onclick="k77"]');
      return { note: n ? n.textContent.replace(/\s+/g, ' ').trim() : '', noteVis: !!(n && n.offsetParent), err: e ? e.textContent.trim() : '', errVis: !!(e && e.offsetParent),
        above: !!(n && e && (n.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) && n.getBoundingClientRect().top < e.getBoundingClientRect().top),
        button: !!(b && b.offsetParent), reading: !!rc.querySelector('[data-hd-reading]'), invalid: document.getElementById('hd-pre').getAttribute('aria-invalid') };
    });
    ok('D28: a malformed haemodialysis form (a pre-dialysis level of 200) shows its error by real click, with the Goti 2018 · HD pointer visible above it and no reading',
       malformed.noteVis && /^On haemodialysis — use AUC Precision/.test(malformed.note) && malformed.button && malformed.errVis && /Pre-dialysis level: 0\.5–100 mg\/L\./.test(malformed.err)
       && malformed.above && !malformed.reading, JSON.stringify(malformed));
    await typeInto(h, '#hd-pre', '18');
    await run();
    await press('[data-onclick="k112"]');
    await h.waitForTimeout(250);
    const cleared = await h.evaluate(() => ({ t: ((document.getElementById('results-content') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      stored: localStorage.getItem('vanco.hd.local'), line: document.getElementById('hd-set-status').textContent,
      fields: ['hd-set-frac', 'hd-set-peak', 'hd-set-vd', 'hd-set-hold'].map(id => document.getElementById(id).value).join('|') }));
    const co = order(cleared.t);
    ok('D28: Clear removes the settings and the reading returns to the refusal naming all four; the Goti-HD pointer stays above',
       cleared.stored === null && cleared.fields === '|||' && /^Cleared/.test(cleared.line) && co.notice === 0 && co.title > 0 && /No reading/.test(cleared.t)
       && /Not set: Fraction remaining after the session, Target peak, Volume of distribution, Hold level\./.test(cleared.t), JSON.stringify(cleared).slice(0, 500));
    // 375 px: the section and the settings fit, with no horizontal scroll.
    await h.setViewportSize({ width: 375, height: 812 });
    await h.waitForTimeout(150);
    const narrow = await h.evaluate(() => {
      const rs = ['hd-pre-time', 'hd-start-time', 'hd-prev-time', 'hd-set-frac', 'hd-set-max'].map(id => document.getElementById(id).getBoundingClientRect());
      return { sw: document.documentElement.scrollWidth, iw: innerWidth, right: Math.max(...rs.map(r => r.right)), minH: Math.min(...rs.map(r => r.height)) };
    });
    ok('D28: at 375 px the haemodialysis section and its settings fit the screen as 44 px targets, with no horizontal scroll',
       narrow.sw <= narrow.iw && narrow.right <= narrow.iw && narrow.minH >= 43.5, JSON.stringify(narrow));
    await h.locator('#section-hd').scrollIntoViewIfNeeded();
    await h.screenshot({ path: path.join(OUT, 'd28-hd-375.png') });
    const hAttr = await attributeInjected(h, hProblems);
    results.problems.push(...hAttr.kept);
    await hctx.close();
  }
  // ── end Release 3 Task 28
  // ── v3.20.0 (D32): U20, the Tinkerer's course figure; U19 (2.25 g and 2.5 g offered) was reversed by U23 (D43, v4.6.0),
  // so the grid stops at 2 g again and the picked cell is a 2 g one. Real clicks under
  // the CSP. A fictional obese patient (56 F, 130 kg, 172 cm, SCr 0.8) on Hughes with the standard course.
  {
    const uctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const u = await uctx.newPage();
    const uProblems = watch(u, 'v3.20.0');
    await u.goto(BASE + '?v=pw320-' + Date.now(), { waitUntil: 'networkidle' });
    await u.locator('[data-onclick="k2"]').click();
    await typeInto(u, '#b-age', '56'); await typeInto(u, '#b-tbw', '130'); await typeInto(u, '#b-height', '172'); await typeInto(u, '#b-scr', '0.8');
    await u.locator('[data-onclick="k40"]').click();
    await u.locator('#b-model-btn-hughes').click();
    await enterCourse(u);
    await u.locator('[data-onclick="k47"]').click();
    await u.waitForSelector('#b-results .vx-conf', { timeout: 20000 }); await u.waitForTimeout(300);
    if (!(await u.evaluate(() => document.getElementById('ev-regimens').open))) await u.locator('#ev-regimens > summary').click();
    const grid = await u.evaluate(() => [...document.querySelectorAll('#b-results .mx-cell')].map(c => c.getAttribute('aria-label') || ''));
    const offerable = await u.evaluate(() => [...document.querySelectorAll('#b-results button.mx-cell')].map(c => c.getAttribute('aria-label') || ''));
    const pick = offerable.find(l => /^2 g every \d+ hours, steady-state AUC24 \d+/.test(l));
    ok('v4.6.0 (U23): the Regimens grid stops at 2 g again (no 2.25 g or 2.5 g row)', !!pick && !grid.some(l => /^(2\.25|2\.5|2\.75|3) g every/.test(l)), grid.filter(l => /^2/.test(l)).join(' | '));
    if (pick) {
      const cell = u.locator(`#b-results button.mx-cell[aria-label="${pick}"]`);
      await cell.scrollIntoViewIfNeeded(); await cell.click(); await u.waitForTimeout(500);
      const t1 = await u.evaluate(() => ({ dose: document.getElementById('b-tink-dose').value, n: (document.getElementById('b-tink-n') || {}).value,
        course: ((document.querySelector('#b-tink-result .tink-course') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
        tile: ((document.querySelector('#b-tink-result') || {}).textContent || '').replace(/\s+/g, ' ') }));
      ok('v3.20.0 (U20): a picked 2 g cell previews in the Tinkerer with the course figure over 3 doses beside steady state',
        t1.dose === '2000' && t1.n === '3' && /^Over 3 doses from .+: the last \d+ h gives AUC₂₄ \d+ mg·h\/L, peak [\d.]+, trough [\d.]+ mg\/L, with the drug already on board\. This is the figure a DoseMeRx Custom Dose of 3 doses reports; the tiles above are steady state\.$/.test(t1.course)
        && /AUC₂₄ SS/.test(t1.tile), JSON.stringify(t1).slice(0, 600));
      await typeInto(u, '#b-tink-n', '1'); await u.keyboard.press('Enter'); await u.waitForTimeout(400);
      const one = ((await u.locator('#b-tink-result .tink-course').textContent()) || '').replace(/\s+/g, ' ');
      ok('v3.20.0 (U20): the course length is typed and Enter previews it (1 dose)', /^Over 1 dose from /.test(one.trim()) && /Custom Dose of 1 dose reports/.test(one), one.slice(0, 300));
      await u.setViewportSize({ width: 375, height: 812 }); await u.waitForTimeout(400);
      const fit = await u.evaluate(() => { const row = document.querySelector('#b-results .tinkerer-row'); const r = row && row.getBoundingClientRect();
        return { page: document.scrollingElement.scrollWidth, row: r ? Math.round(r.right) : null }; });
      ok('v3.20.0: at 375 px the Tinkerer row with the course length fits (no horizontal scroll)', fit.page <= 375 && fit.row !== null && fit.row <= 375, JSON.stringify(fit));
      await u.screenshot({ path: path.join(OUT, 'v320-tinkerer-375.png'), fullPage: false });
    }
    const uAttr = await attributeInjected(u, uProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + uAttr.injected;
    results.problems.push(...uAttr.kept);
    await uctx.close();
  }
  // ── v3.21.0 (D33): the answer's alerts, the band's source, the next level's timing, the outside-the-models flags,
  // and a de-identified case file out and back in. Real clicks under the CSP. Fictional: 22 M, 95 kg, 190 cm, SCr 0.4,
  // 1 g q12h x 4, one late level of 6 mg/L.
  {
    const vctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const v = await vctx.newPage();
    const vProblems = watch(v, 'v3.21.0');
    await v.goto(BASE + '?v=pw321-' + Date.now(), { waitUntil: 'networkidle' });
    await v.locator('[data-onclick="k2"]').click();
    await typeInto(v, '#b-age', '22'); await typeInto(v, '#b-tbw', '95'); await typeInto(v, '#b-height', '190'); await typeInto(v, '#b-scr', '0.4');
    await v.locator('[data-onclick="k39"]').click();
    const vt = [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']];
    for (let n = 1; n <= vt.length; n++) {
      await v.locator('[data-onclick="k43"]').click();
      await typeInto(v, `#b-dose-mg-${n}`, '1000'); await typeInto(v, `#b-dose-tinf-${n}`, '1');
      await v.locator(`#b-dose-date-${n}`).fill(vt[n - 1][0]); await typeInto(v, `#b-dose-time-${n}`, vt[n - 1][1]);
    }
    await v.locator('[data-onclick="k46"]').click();
    await typeInto(v, '#b-lvl-conc-1', '6'); await v.locator('#b-lvl-date-1').fill(D2); await typeInto(v, '#b-lvl-time-1', '19:30');
    await v.locator('#b-fold-target > summary').click();   // v4.3.0 (D39): the scope flags are in "More about the target"
    await v.locator('#b-scope-ecmo').check();
    await v.locator('[data-onclick="k47"]').click();
    await v.waitForSelector('#b-results .vx-conf', { timeout: 20000 }); await v.waitForTimeout(300);
    const card = await v.evaluate(() => { const t = (s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
      const sec = document.querySelector('#b-results .vx-verdict'), kids = [...sec.children], at = (f) => kids.findIndex(f);
      return { reg: t('#vx-regimen'), alerts: t('#b-results .vx-alerts'), band: t('#b-results .vx-band-src'), when: t('#b-results .vx-when'), next: t('#b-results .vx-next'),
        order: at(e => e.id === 'b-next') > at(e => e.classList.contains('vx-conf')) && at(e => e.classList.contains('vx-alerts')) > at(e => e.id === 'b-next') };
    });
    ok('v3.21.0: a 4 g-a-day answer leads with "High daily dose" naming what it rests on, and a ticked ECMO box says the models were not built in these patients; both sit in the card under the Next line (D34)',
       /High daily dose \d+(\.\d+)? g a day, resting on one level/.test(card.alerts) && /Outside the models ECMO or other extracorporeal circulation\. None of the models here was built in these patients/.test(card.alerts) && card.order,
       JSON.stringify(card).slice(0, 600));
    ok('v3.21.0: the likely range says it is simulated, and under "A further level is recommended" the card names the sample and its window',
       /^The range is simulated from the model's published variability, not measured in patients/.test(card.band) && /^Next A further level is recommended\.$/.test(card.next)
       && /^Best sample: a post-distribution level 1–2 h after the first dose's infusion ends \(\d+ \w{3} \d\d:\d\d–(\d+ \w{3} )?\d\d:\d\d\); the levels so far are late in the interval\.$/.test(card.when),   // the second time carries its date when the window crosses midnight
       JSON.stringify(card).slice(0, 600));
    // Save, export, import.
    await typeInto(v, '#profile-label-input', 'Case A');
    await v.locator('#profile-label-input').press('Enter'); await v.waitForTimeout(300);
    const [dl] = await Promise.all([v.waitForEvent('download'), v.locator('#profile-list [data-onclick="k114"]').first().click()]);
    const fileText = fs.readFileSync(await dl.path(), 'utf8');
    const file = JSON.parse(fileText);
    const yr = String(new Date().getFullYear());
    ok('v3.21.0: Export writes a case file with no label, no save time and no real date; the export day reads 2000-01-01',
       file.format === 'ainadara-vancomycin-case' && !/Case A/.test(fileText) && !fileText.includes(yr + '-') && file.snapshot.doses.length === 4
       && file.snapshot.levels[0].date === '1999-12-31' && file.snapshot.scope.join() === 'ecmo' && /^vancomycin-case-[a-z0-9]+\.json$/.test(dl.suggestedFilename()),
       fileText.slice(0, 300));
    await v.locator('#profile-list ~ .profile-import .profile-import-input').setInputFiles({ name: 'case.json', mimeType: 'application/json', buffer: Buffer.from(fileText) });
    await v.waitForTimeout(600);
    const imp = await v.evaluate(() => ({ status: (document.querySelector('#app-shell-bayesian .profile-status') || document.querySelector('.profile-status')).textContent,
      lvlDate: document.getElementById('b-lvl-date-1')?.value, doses: document.querySelectorAll('[id^="b-dose-row-"]').length,
      ecmo: document.getElementById('b-scope-ecmo')?.checked, items: [...document.querySelectorAll('#profile-list .profile-item-label')].map(e => e.textContent) }));
    ok('v3.21.0: Import adds the case as a profile and loads it, its export day moved to today (the level back on yesterday), ECMO still ticked',
       /^Imported and loaded "Imported case \(\d{4}-\d{2}-\d{2}\)"/.test(imp.status) && imp.lvlDate === D2 && imp.doses === 4 && imp.ecmo === true && /^Imported case/.test(imp.items[0]),
       JSON.stringify(imp));
    await v.setViewportSize({ width: 375, height: 812 }); await v.waitForTimeout(300);
    await v.locator('[data-onclick="k47"]').click(); await v.waitForSelector('#b-results .vx-alerts', { timeout: 20000 }); await v.waitForTimeout(300);
    const fit375 = await v.evaluate(() => ({ page: document.scrollingElement.scrollWidth, alerts: Math.round(document.querySelector('#b-results .vx-alerts').getBoundingClientRect().right) }));
    ok('v3.21.0: at 375 px the alerts fit (no horizontal scroll)', fit375.page <= 375 && fit375.alerts <= 375, JSON.stringify(fit375));
    await v.screenshot({ path: path.join(OUT, 'v321-card-375.png') });
    const vAttr = await attributeInjected(v, vProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + vAttr.injected;
    results.problems.push(...vAttr.kept);
    await vctx.close();
  }
  // ── v3.23.0 (D35): units on entry. Real keystrokes under the CSP. Fictional: 60 M, 180 lb, 70 in, SCr 62 µmol/L, whose
  // canonical hosts are 81.6466 kg, 177.8 cm and 0.7014 mg/dL, against the same patient typed in kg, cm and mg/dL;
  // 1 g q12h x 4 and one level of 15.2 (enterCourse).
  {
    const unitRun = async (us) => {
      const uctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const u = await uctx.newPage();
      const uProblems = watch(u, 'v3.23.0-' + (us ? 'us' : 'metric'));
      await u.goto(BASE + '?v=pw323-' + (us ? 'us-' : 'm-') + Date.now(), { waitUntil: 'networkidle' });
      if (us) {
        await u.locator('.app-shell:not(#app-shell-bayesian) [data-arg="scr:umol"]').click();
        await u.locator('.app-shell:not(#app-shell-bayesian) [data-arg="body:us"]').click();
      }
      const [wt, ht, scr] = us ? ['180', '70', '62'] : ['81.6466', '177.8', '0.7014'];
      await typeInto(u, '#age', '60'); await typeInto(u, '#tbw', wt); await typeInto(u, '#height', ht); await typeInto(u, '#scr', scr);
      await u.locator('[data-onclick="k9"]').click();
      await u.locator('[data-onclick="k31"]').click(); await u.waitForTimeout(400);
      const tText = (await u.locator('#results-content').innerText()).replace(/\s+/g, ' ');
      const trough = { crcl: ((await u.locator('#crcl-result').textContent()) || '').trim(), reg: (tText.match(/\d+(\.\d+)? ?g IV q\d+h|\d+ mg IV q\d+h/) || [''])[0],
        hosts: await u.evaluate(() => ['tbw', 'height', 'scr'].map(id => document.getElementById(id).value).join('|')) };
      await u.locator('[data-onclick="k2"]').click();
      await enterCourse(u);
      await u.locator('[data-onclick="k47"]').click();
      await u.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await u.waitForTimeout(300);
      const auc = await u.evaluate(() => { const t = (s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
        return { crcl: t('#b-crcl-result'), reg: t('#b-results .rec-dose'), conf: t('#b-results .vx-conf'),
          hosts: ['b-tbw', 'b-height', 'b-scr'].map(id => document.getElementById(id).value).join('|') }; });
      return { u, uctx, uProblems, trough, auc };
    };
    const ref = await unitRun(false), us = await unitRun(true);
    ok('v3.23.0: 62 µmol/L, 180 lb and 70 in give the same CrCl and regimen as 0.7014 mg/dL, 81.6466 kg and 177.8 cm in both modules; the hosts hold the canonical values',
       us.trough.hosts === '81.6466|177.8|0.7014' && us.auc.hosts === '81.6466|177.8|0.7014' && !!us.trough.reg && us.trough.reg === ref.trough.reg
       && !!us.trough.crcl && us.trough.crcl === ref.trough.crcl && !!us.auc.reg && us.auc.reg === ref.auc.reg && us.auc.crcl === ref.auc.crcl && us.auc.conf === ref.auc.conf,
       JSON.stringify({ ref: [ref.trough, ref.auc], us: [us.trough, us.auc] }).slice(0, 600));
    const refAttr = await attributeInjected(ref.u, ref.uProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + refAttr.injected;
    results.problems.push(...refAttr.kept);
    await ref.uctx.close();

    const u = us.u;
    const sw = (arg) => u.locator(`#app-shell-bayesian [data-arg="${arg}"]`).click();
    const fieldsOf = () => u.evaluate(() => ({ hosts: ['b-tbw', 'b-height', 'b-scr'].map(id => document.getElementById(id).value).join('|'),
      shown: ['b-tbw-u', 'b-height-u', 'b-scr-u'].map(id => document.getElementById(id).value).join('|'),
      rb: ['b-tbw-urb', 'b-height-urb', 'b-scr-urb'].map(id => document.getElementById(id).textContent).join('|'),
      stale: !!document.querySelector('#b-results .stale-line') }));
    const f0 = await fieldsOf();
    for (let i = 0; i < 3; i++) for (const a of ['scr:mgdl', 'body:metric', 'scr:umol', 'body:us']) await sw(a);
    const f1 = await fieldsOf();
    ok('v3.23.0: switching back and forth (three times each way) leaves every host as it was and the result current; the fields read 180 lb, 70 in and 62 µmol/L with the canonical read-backs',
       f0.hosts === '81.6466|177.8|0.7014' && f1.hosts === f0.hosts && f1.shown === '180|70|62' && f1.rb === '= 81.6 kg|= 177.8 cm|= 0.70 mg/dL' && !f1.stale,
       JSON.stringify({ f0, f1 }));
    const paper = await u.evaluate(() => { window.dispatchEvent(new Event('beforeprint'));
      const cell = (re) => { const td = [...document.querySelectorAll('#print-report td')].find(c => re.test(c.textContent.trim())); return td ? td.nextElementSibling.textContent.trim() : null; };
      return { wt: cell(/^Weight$/), ht: cell(/^Height$/), scr: cell(/^SCr\b/) }; });
    ok('v3.23.0: print gives weight and height as entered with kg and cm beside them, and the SCr in µmol/L with the mg/dL the formula used',
       paper.wt === '180 lb (81.6 kg)' && paper.ht === '70 in (177.8 cm)' && paper.scr === '62 µmol/L (0.70 mg/dL)', JSON.stringify(paper));

    // A profile saved under µmol/L, lb and in loads under mg/dL, kg and cm with the canonical values.
    await typeInto(u, '#profile-label-input', 'Units A');
    await u.locator('#profile-label-input').press('Enter'); await u.waitForTimeout(300);
    const saved = await u.evaluate(() => { const p = JSON.parse(localStorage.getItem('ainadara.profiles.v1') || '[]')[0]; return p ? p.snapshot.core : null; });
    await sw('scr:mgdl'); await sw('body:metric');
    await u.locator('[data-onclick="k48"]:visible').first().click(); await u.waitForTimeout(200);
    await u.locator('#app-shell-bayesian .profile-item-btn.load').first().click(); await u.waitForTimeout(300);
    const loaded = await fieldsOf();
    const tLoaded = await u.evaluate(() => ['tbw-u', 'height-u', 'scr-u'].map(id => document.getElementById(id).value).join('|'));
    ok('v3.23.0: a profile saved under µmol/L, lb and in stores mg/dL, kg and cm, and loads under mg/dL, kg and cm with those values in both modules',
       !!saved && saved.scr === '0.7014' && saved.tbw === '81.6466' && saved.height === '177.8' && loaded.hosts === '81.6466|177.8|0.7014'
       && loaded.shown === '81.6466|177.8|0.7014' && loaded.rb === '||' && tLoaded === '81.6466|177.8|0.7014', JSON.stringify({ saved, loaded, tLoaded }));
    await sw('scr:umol'); await sw('body:us');

    // Serial SCr rows, typed in µmol/L.
    await u.locator('[data-onclick="k42"]').click(); await u.locator('#b-scr-tbody tr:last-child .b-scr-u').fill('62');
    await u.locator('[data-onclick="k42"]').click(); await u.locator('#b-scr-tbody tr:last-child .b-scr-u').fill('97');
    const rowsOf = () => u.evaluate(() => ({ hosts: [...document.querySelectorAll('#b-scr-tbody .b-scr-val')].map(e => e.value).join('|'),
      shown: [...document.querySelectorAll('#b-scr-tbody .b-scr-u')].map(e => e.value).join('|'),
      unit: [...document.querySelectorAll('#b-scr-tbody .course-unit')].map(e => e.textContent).join('|'),
      rb: [...document.querySelectorAll('#b-scr-tbody .unit-rb')].map(e => e.hidden ? '' : e.textContent).join('|'),
      name: document.querySelector('#b-scr-tbody tr:last-child .b-scr-u').getAttribute('aria-label'),
      trend: ((document.getElementById('b-scr-trend-display') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      help: document.getElementById('b-scr-help').textContent }));
    const r1 = await rowsOf();
    await sw('scr:mgdl');
    const r2 = await rowsOf();
    ok('v3.23.0: serial SCr rows typed in µmol/L hold mg/dL; the row read-backs, their names, the trend and the help text follow a switch',
       r1.hosts === '0.7014|1.0973' && r1.shown === '62|97' && r1.unit === 'µmol/L|µmol/L' && r1.rb === '= 0.70 mg/dL|= 1.10 mg/dL' && r1.name === 'SCr 2 value (µmol/L)'
       && /from 62 → 97 µmol\/L/.test(r1.trend) && /differs by 26\.5 µmol\/L or more/.test(r1.help)
       && r2.hosts === r1.hosts && r2.shown === '0.7014|1.0973' && r2.unit === 'mg/dL|mg/dL' && r2.rb === '|' && r2.name === 'SCr 2 value (mg/dL)'
       && /from 0\.70 → 1\.10 mg\/dL/.test(r2.trend) && /differs by 0\.3 mg\/dL or more/.test(r2.help), JSON.stringify({ r1, r2 }));
    await sw('scr:umol');

    // Clear and Undo; a switch ends a pending Undo.
    await u.locator('[data-onclick="k48"]:visible').first().click(); await u.waitForTimeout(200);
    const cl = await fieldsOf();
    await u.locator('#undo-auc [data-onclick="k97"]').click(); await u.waitForTimeout(300);
    const un = await fieldsOf(), unRows = await rowsOf();
    ok('v3.23.0: Clear empties the fields and their hosts; Undo brings back the hosts and the fields as typed, serial rows included',
       cl.hosts === '||' && cl.shown === '||' && un.hosts === '81.6466|177.8|0.7014' && un.shown === '180|70|62' && unRows.hosts === '0.7014|1.0973' && unRows.shown === '62|97',
       JSON.stringify({ cl, un, unRows }));
    await u.locator('[data-onclick="k48"]:visible').first().click(); await u.waitForTimeout(200);
    const offered = await u.locator('#undo-auc [data-onclick="k97"]').count();
    await sw('body:metric');
    const after = await u.locator('#undo-auc [data-onclick="k97"]').count();
    ok('v3.23.0: a unit switch ends a pending Clear\'s Undo (its fields were typed in the unit before)', offered === 1 && after === 0, JSON.stringify({ offered, after }));
    await sw('body:us');

    // An out-of-range µmol/L entry is refused in µmol/L, and its link goes to the field typed in.
    await u.locator('[data-onclick="k1"]').click();
    await typeInto(u, '#scr', '5000');
    await u.locator('[data-onclick="k31"]').click(); await u.waitForTimeout(300);
    const err = ((await u.locator('#fe-trough').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
    await u.locator('#fe-trough .fe-link', { hasText: 'Serum creatinine' }).click(); await u.waitForTimeout(200);
    const focus = await u.evaluate(() => ({ id: document.activeElement && document.activeElement.id, invalid: document.getElementById('scr-u').getAttribute('aria-invalid') }));
    ok('v3.23.0: an out-of-range µmol/L creatinine is refused in µmol/L, and its link focuses the µmol/L field',
       /Serum creatinine must be between 9 and 2,210 µmol\/L\. Got 5,000\./.test(err) && focus.id === 'scr-u' && focus.invalid === 'true', JSON.stringify({ err: err.slice(0, 300), focus }));
    // The AKI banner in µmol/L, KDIGO's fold criterion.
    await typeInto(u, '#scr', '62'); await typeInto(u, '#scr-baseline', '35'); await u.waitForTimeout(200);
    const banner = ((await u.locator('#aki-banner').textContent()) || '').replace(/\s+/g, ' ');
    ok('v3.23.0: the AKI banner reads the creatinine in µmol/L', /SCr 62 is 1\.8× baseline 35 µmol\/L \(KDIGO Stage 1\)/.test(banner), banner.slice(0, 200));
    ok('v4.7.0 (U30): the AKI banner keeps a schedule, checked by an early level; no "avoid scheduled dosing"',
       /A scheduled regimen can continue; check it with an early level: before the second dose on q24h or longer, the third on shorter intervals\./.test(banner.replace(/\s+/g, ' ')) && !/Avoid scheduled dosing/.test(banner), banner.replace(/\s+/g, ' ').slice(0, 400));

    // The preference survives a reload; the fields come back in it.
    await u.reload({ waitUntil: 'networkidle' });
    const pref = await u.evaluate(() => ({ stored: localStorage.getItem('vanco.units'),
      pressed: [...document.querySelectorAll('[data-unit-switch] .toggle-opt[aria-pressed="true"]')].map(b => b.getAttribute('data-arg')).join(','),
      badges: [...document.querySelectorAll('.app-shell:not(#app-shell-bayesian) [data-unit-badge]')].map(b => b.textContent).join(','),
      min: document.getElementById('scr-u').getAttribute('min') }));
    ok('v3.23.0: the preference survives a reload, in both modules',
       pref.stored === '{"scr":"umol","body":"us"}' && pref.pressed === 'body:us,scr:umol,body:us,scr:umol' && pref.badges === 'lb,in,µmol/L,µmol/L,µmol/L,lb' && pref.min === '9', JSON.stringify(pref));   // + v4.7.0 (D44): the baseline range's upper end

    // 375 px: no horizontal scroll in either module, and each switch option is a 44 px target.
    await u.setViewportSize({ width: 375, height: 812 }); await u.waitForTimeout(300);
    const narrow = async () => u.evaluate(() => ({ page: document.scrollingElement.scrollWidth,
      sw: [...document.querySelectorAll('[data-unit-switch] .toggle-opt')].filter(b => b.getClientRects().length).map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.height), Math.round(r.right)]; }) }));
    const n1 = await narrow();
    await u.locator('[data-onclick="k2"]').click(); await u.waitForTimeout(300);
    const n2 = await narrow();
    ok('v3.23.0: at 375 px neither module scrolls sideways, and every unit switch option is at least 44 px tall and on screen',
       n1.page <= 375 && n2.page <= 375 && n1.sw.length === 4 && n2.sw.length === 4 && n1.sw.concat(n2.sw).every(([h, r]) => h >= 44 && r <= 375), JSON.stringify({ n1, n2 }));
    await u.screenshot({ path: path.join(OUT, 'v323-auc-375.png') });
    const uAttr = await attributeInjected(u, us.uProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + uAttr.injected;
    results.problems.push(...uAttr.kept);
    await us.uctx.close();
  }
  // ── v4.0.0 (D36, R124): clearance follows serial creatinine, interpolated between draws (Buelga, Hughes; Goti keeps the
  // most recent). Real keystrokes under the CSP. Fictional: 60 M, 80 kg, 178 cm; 1 g q12h x 4 from D1 08:00; one level of
  // 15.2 at D2 19:30; creatinine recovering, 2.0 at D1 06:00 then 1.2 at D2 06:00. The probe (docs/audit/probe-tv-cl.cjs)
  // shows the newest-creatinine fit reading clearance now low when creatinine has been falling, so the course with both
  // readings should read clearance now higher, and a daily dose no lower, than the same course with the newest alone.
  {
    const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const t = await tctx.newPage();
    const tProblems = watch(t, 'v4.0.0');
    await t.goto(BASE + '?v=pw400-' + Date.now(), { waitUntil: 'networkidle' });
    await t.locator('[data-onclick="k2"]').click();
    await typeInto(t, '#b-age', '60'); await typeInto(t, '#b-tbw', '80'); await typeInto(t, '#b-height', '178'); await typeInto(t, '#b-scr', '1.2');
    await t.locator('[data-onclick="k39"]').click();
    const dt = [[D1, '08:00'], [D1, '20:00'], [D2, '08:00'], [D2, '20:00']];
    for (let n = 1; n <= dt.length; n++) {
      await t.locator('[data-onclick="k43"]').click();
      await typeInto(t, `#b-dose-mg-${n}`, '1000'); await typeInto(t, `#b-dose-tinf-${n}`, '1');
      await t.locator(`#b-dose-date-${n}`).fill(dt[n - 1][0]); await typeInto(t, `#b-dose-time-${n}`, dt[n - 1][1]);
    }
    await t.locator('[data-onclick="k46"]').click();
    await typeInto(t, '#b-lvl-conc-1', '15.2'); await t.locator('#b-lvl-date-1').fill(D2); await typeInto(t, '#b-lvl-time-1', '19:30');
    const addScr = async (val, date, time) => {
      await t.locator('[data-onclick="k42"]').click();
      const row = t.locator('#b-scr-tbody tr:last-child');
      await row.locator('.b-scr-u').fill(val); await row.locator('.b-scr-date').fill(date);
      await row.locator('.b-scr-time').fill(''); await row.locator('.b-scr-time').pressSequentially(time);
    };
    const run = async () => {
      await t.locator('[data-onclick="k47"]').click();
      await t.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await t.waitForTimeout(400);
      return t.evaluate(() => { const r = bState.result, txt = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ').trim();
        return { CL: r.CL_ind, sched: !!r.clSched, daily: r.rec && r.rec.dose ? r.rec.dose * 24 / r.rec.tau : null, reg: txt('#b-results .rec-dose'),
          all: txt('#b-results'), summary: (bState.summaryText || ''), math: txt('#ev-math'),
          rows: document.querySelectorAll('#ev-math .vx-clsched tbody tr').length }; });
    };
    await addScr('1.2', D2, '06:00');
    const one = await run();
    ok('v4.0.0: with one serial creatinine there is no schedule and none of its words', !one.sched && !/interpolated between draws|Clearance over the course/.test(one.all + one.summary),
       JSON.stringify({ sched: one.sched, math: one.math.slice(0, 200) }));
    await addScr('2.0', D1, '06:00');
    const two = await run();
    ok('v4.0.0: with two different readings the note and Copy summary say clearance follows each creatinine, interpolated between draws, and name the reading the dose is sized at',
       two.sched && /Clearance follows each creatinine, interpolated between draws; the dose is sized at the most recent, 1\.20 mg\/dL \(\d+ \w{3} 06:00\)\./.test(two.summary)
       && /Clearance follows each creatinine, interpolated between draws/.test(two.all), two.summary.slice(0, 400));
    ok('v4.0.0: Show the math gives clearance over the course, a row per draw', /Clearance over the course\. Clearance at each creatinine draw/.test(two.math) && two.rows === 2, `${two.rows} rows; ${two.math.slice(0, 300)}`);
    ok('v4.0.0: as the probe predicts for a falling creatinine, clearance now reads higher and the daily dose no lower than with the newest reading alone',
       two.CL > one.CL * 1.01 && two.daily >= one.daily, JSON.stringify({ one: [one.CL, one.reg, one.daily], two: [two.CL, two.reg, two.daily] }));
    const paper = await t.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
    ok('v4.0.0: print carries the line', /Clearance follows each creatinine, interpolated between draws; the dose is sized at the most recent, 1\.20 mg\/dL/.test(paper), paper.slice(0, 300));
    await t.locator('[data-onclick="k34"]').click();
    const goti = await run();
    ok('v4.0.0: on Goti 2018 the fit keeps the most recent creatinine and Show the math says so in one line',
       !goti.sched && /Goti 2018: clearance from the most recent creatinine; a clearance interpolated between draws did not improve its predictions in simulation\./.test(goti.math)
       && goti.rows === 0 && !/Clearance follows each creatinine/.test(goti.summary), goti.math.slice(0, 400));
    await t.locator('[data-onclick="k33"]').click(); await run();
    await t.setViewportSize({ width: 375, height: 812 }); await t.waitForTimeout(300);
    await t.evaluate(() => { const d = document.getElementById('ev-math'); if (d && 'open' in d) d.open = true; });
    const fit = await t.evaluate(() => ({ page: document.scrollingElement.scrollWidth }));
    ok('v4.0.0: at 375 px the clearance table does not make the page scroll sideways', fit.page <= 375, JSON.stringify(fit));
    await t.screenshot({ path: path.join(OUT, 'v400-375.png') });
    const tAttr = await attributeInjected(t, tProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + tAttr.injected;
    results.problems.push(...tAttr.kept);
    await tctx.close();
  }
  // ── v4.1.0 (D37): a continuous infusion in AUC Precision. Real clicks and keystrokes under the CSP. Fictional: 60 M,
  // 80 kg, 178 cm, SCr 1.5; vancomycin 2 g over 24 h, bag after bag, the first from 60 h ago (so the third runs now),
  // entered as one row and two presses of "+ Add infusion"; one level 6 h ago.
  {
    const cctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const c = await cctx.newPage();
    const cProblems = watch(c, 'v4.1.0');
    await c.goto(BASE + '?v=pw410-' + Date.now(), { waitUntil: 'networkidle' });
    await c.locator('[data-onclick="k2"]').click();
    await typeInto(c, '#b-age', '60'); await typeInto(c, '#b-tbw', '80'); await typeInto(c, '#b-height', '178'); await typeInto(c, '#b-scr', '1.5');
    await c.locator('[data-onclick="k39"]').click();
    const at = (hAgo) => { const d = new Date(Date.now() - hAgo * 3600000), p = (v) => String(v).padStart(2, '0');
      return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, `${p(d.getHours())}:${p(d.getMinutes())}`]; };
    const [d1, t1] = at(60), [dl, tl] = at(6);
    await c.locator('[data-onclick="k120"]').click();
    const first = await c.evaluate(() => document.getElementById('b-dose-tinf-1').value);
    await typeInto(c, '#b-dose-mg-1', '2000');
    await c.locator('#b-dose-date-1').fill(d1); await typeInto(c, '#b-dose-time-1', t1);
    await c.locator('[data-onclick="k120"]').click(); await c.locator('[data-onclick="k120"]').click();
    const rows = await c.evaluate(() => [1, 2, 3].map(n => ['mg', 'tinf', 'date', 'time'].map(k => document.getElementById(`b-dose-${k}-${n}`).value)));
    const t0 = new Date(`${d1}T${t1}`).getTime(), want = (k) => { const d = new Date(t0 + k * 24 * 3600000), p = (v) => String(v).padStart(2, '0');
      return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, `${p(d.getHours())}:${p(d.getMinutes())}`]; };
    ok('v4.1.0: "+ Add infusion" starts a 24 h row, keeps 24 h when the amount is typed, and adds rows that start when the last ends at the same amount',
       first === '24' && rows[0][1] === '24' && rows.every(x => x[0] === '2000' && x[1] === '24') && rows[1][2] === want(1)[0] && rows[1][3] === want(1)[1] && rows[2][2] === want(2)[0] && rows[2][3] === want(2)[1],
       JSON.stringify({ first, rows }));
    await c.locator('[data-onclick="k46"]').click();
    await typeInto(c, '#b-lvl-conc-1', '21.5'); await c.locator('#b-lvl-date-1').fill(dl); await typeInto(c, '#b-lvl-time-1', tl);
    const read = () => c.evaluate(() => { const r = bState.result, rec = r && r.rec, txt = (s) => ((document.querySelector(s) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      return { ci: !!(rec && rec.ci), action: rec && rec.action, rate: rec && rec.rateMgH, css: rec && rec.css, CL: r && r.CL_ind,
        dose: txt('#b-results .rec-dose'), freq: txt('#b-results .vx-freq'), head: txt('#b-results .vx-action'), next: txt('#b-results .vx-next'),
        all: txt('#b-results'), summary: bState.summaryText || '', regimens: txt('#ev-regimens'), ciRows: document.querySelectorAll('#ev-regimens .ci-table tbody tr').length,
        recRow: txt('#ev-regimens .ci-table tr.is-rec'), matrix: !!document.querySelector('#b-results .mx-grid'), proj: !!document.querySelector('#b-results .vx-proj'),
        sw: [...document.querySelectorAll('.ci-switch [data-onclick="k118"]')].map(b => b.getAttribute('aria-pressed')).join(), hint: txt('#b-ci-hint') }; });
    const run = async () => { await c.locator('[data-onclick="k47"]').click(); await c.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await c.waitForTimeout(400); return read(); };
    const a = await run();
    const fmt = (x) => `${(Math.round(x * 10) / 10).toFixed(1)} mg/h`;
    ok('v4.1.0: a course that ends in an infusion sets the switch to Continuous infusion, and the answer is a rate in mg/h on the 20–25 mg/L band',
       a.ci && a.sw === 'false,true' && /^Continuous infusion: the answer is a rate for a steady state of 20–25 mg\/L/.test(a.hint) && a.dose === fmt(a.rate) && a.freq === 'continuous infusion'
       && /^(Continue the infusion|Change the infusion from 83\.3 mg\/h)$/.test(a.head) && /Steady state [\d.]+ mg\/L · AUC₂₄ \d+ mg·h\/L/.test(a.all) && Math.abs(a.css - a.rate / a.CL) < 1e-9,
       JSON.stringify({ ci: a.ci, sw: a.sw, dose: a.dose, freq: a.freq, head: a.head, hint: a.hint }));
    ok('v4.1.0: Next asks for a level at steady state; no intermittent hold, first dose, projection row or dose × interval matrix',
       /^Next A level at any time/.test(a.next) && !/Hold:|First dose|Next dose /.test(a.all) && !a.proj && !a.matrix, a.next + ' | ' + a.all.slice(0, 200));
    await c.evaluate(() => { const d = document.getElementById('ev-regimens'); if (d) d.open = true; });
    const reg = await read();
    ok('v4.1.0: Regimens lists daily doses as rates with steady state, AUC₂₄ and plausible AUCs in range, the recommended row marked',
       reg.ciRows >= 3 && reg.recRow.indexOf(fmt(reg.rate)) > 0 && /recommended/.test(reg.recRow) && /Steady state \(mg\/L\)/.test(reg.regimens), `${reg.ciRows} rows; ${reg.recRow}; ${reg.regimens.slice(0, 200)}`);
    const paper = await c.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
    ok('v4.1.0: print leads with the rate, its steady state and the band, and gives the infusion as the current regimen',
       paper.indexOf(`${fmt(a.rate)} IV continuous infusion`) > 0 && /Target\s*20–25 mg\/L \(AUC₂₄ 480–600\)/.test(paper) && /Continuous infusion\s*83\.3 mg\/h \(2 g per 24 h\)/.test(paper) && /Next\s*A level at any time/.test(paper),
       paper.slice(paper.indexOf('Dose recommendation'), paper.indexOf('Dose recommendation') + 300) + ' … ' + paper.slice(paper.indexOf('Current regimen'), paper.indexOf('Current regimen') + 200));
    // The Dose Tinkerer tries a rate, by keyboard.
    await c.evaluate(() => { const d = document.getElementById('ev-explore'); if (d) d.open = true; });
    await typeInto(c, '#b-tink-rate', '100'); await c.locator('#b-tink-rate').press('Enter'); await c.waitForTimeout(300);
    const tink = await c.evaluate(() => (document.getElementById('b-tink-ci-result') || {}).textContent || '');
    ok('v4.1.0: the Dose Tinkerer tries a rate (Enter): steady state, AUC₂₄ and the plausible AUCs in range', /^100\.0 mg\/h \(2\.4 g per 24 h, 30\.0 mg\/kg\/day\): steady state [\d.]+ mg\/L, AUC₂₄ \d+ mg·h\/L, \d+ of 20 plausible AUCs in 20–25 mg\/L/.test(tink), tink);
    // The switch, by a real click: Intermittent gives the q-interval answer and says the course is an infusion.
    await c.locator('.ci-switch [data-onclick="k118"][data-arg="ii"]').click();
    await c.waitForTimeout(600);
    const ii = await read();
    ok('v4.1.0: pressing Intermittent re-runs the answer as intermittent dosing and says the course ends in an infusion',
       !ii.ci && ii.sw === 'true,false' && /^q\d+h$/.test(ii.freq) && /Intermittent dosing chosen/.test(ii.all), JSON.stringify({ sw: ii.sw, freq: ii.freq, ci: ii.ci }));
    await c.locator('.ci-switch [data-onclick="k118"][data-arg="ci"]').click();
    await c.waitForTimeout(600);
    const back = await read();
    ok('v4.1.0: pressing Continuous infusion brings the same rate back; the fit is the same either way',
       back.ci && back.sw === 'false,true' && back.rate === a.rate && back.CL === a.CL && ii.CL === a.CL, JSON.stringify({ rate: [a.rate, back.rate], CL: [a.CL, ii.CL, back.CL] }));
    await c.setViewportSize({ width: 375, height: 812 }); await c.waitForTimeout(300);
    await c.evaluate(() => { const d = document.getElementById('ev-regimens'); if (d) d.open = true; });
    const fit = await c.evaluate(() => ({ page: document.scrollingElement.scrollWidth,
      sw: [...document.querySelectorAll('.ci-switch .toggle-opt')].map(b => Math.round(b.getBoundingClientRect().height)) }));
    ok('v4.1.0: at 375 px the answer and the rate table do not scroll sideways, and the switch\'s options are at least 44 px tall', fit.page <= 375 && fit.sw.length === 2 && fit.sw.every(h => h >= 44), JSON.stringify(fit));
    await c.screenshot({ path: path.join(OUT, 'v410-375.png') });
    const cAttr = await attributeInjected(c, cProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + cAttr.injected;
    results.problems.push(...cAttr.kept);
    await cctx.close();
  }
  // ── v4.2.0 (D38): a starting regimen with no dose given. Real clicks and keystrokes under the CSP. Fictional: 62 M,
  // 80 kg, 178 cm, SCr 1.0; nothing in the course table.
  {
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const s = await sctx.newPage();
    const sProblems = watch(s, 'v4.2.0');
    await s.goto(BASE + '?v=pw420-' + Date.now(), { waitUntil: 'networkidle' });
    await s.locator('[data-onclick="k2"]').click();
    const placeholder = await s.evaluate(() => (document.getElementById('b-placeholder') || {}).textContent || '');
    await typeInto(s, '#b-age', '62'); await typeInto(s, '#b-tbw', '80'); await typeInto(s, '#b-height', '178'); await typeInto(s, '#b-scr', '1.0');
    await s.locator('[data-onclick="k39"]').click();
    await s.locator('#b-icu').scrollIntoViewIfNeeded(); await s.locator('#b-icu').check();
    const read = () => s.evaluate(() => { const r = bState.result, rec = r && r.rec, txt = (q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      return { start: !!(r && r.start), load: r && r.start && r.start.load ? r.start.load.mg : null, dose: rec && rec.dose, tau: rec && rec.tau, ci: !!(rec && rec.ci), now: r && r.fitNowH,
        all: txt('#b-results'), verdict: txt('#b-results .vx-verdict'), first: txt('#b-first-readout'), next: txt('#b-results .vx-next'), summary: bState.summaryText || '',
        legend: (document.getElementById('b-proj-legend') || { style: {} }).style.display, legendText: txt('#b-proj-legend') }; });
    const clockOf = (h) => s.evaluate((h) => fmtClock(h), h);
    const runIt = async () => { await s.locator('[data-onclick="k47"]').click(); await s.waitForSelector('#b-results .rec-dose', { timeout: 20000 }); await s.waitForTimeout(500); return read(); };
    const a = await runIt();
    const iS = a.verdict.indexOf('Starting regimen (population estimate): no dose given yet'), iL = a.verdict.indexOf('Loading dose 2.25 g IV over 2.5 h'), iR = a.verdict.indexOf('1.25 g IV q12h');
    ok('v4.2.0: with no dose entered, Run gives a starting regimen, not a refusal; the placeholder says so',
       a.start && /With no dose entered yet, Run gives a starting regimen/.test(placeholder) && !/Add at least one dose/.test(a.all) && /Population estimate — No dose and no level yet/.test(a.all),
       placeholder.slice(0, 160) + ' | ' + a.verdict.slice(0, 200));
    ok('v4.2.0: ICU ticked, the loading dose (27.5 mg/kg, Rec 10, at most 3 g) leads, above the regimen and not folded into it',
       a.load === 2250 && iS >= 0 && iL > iS && iR > iL && /20–35 mg\/kg that Rybak 2020 summary Rec 10 \(Table 2 item 12\), B-II/.test(a.verdict) && /at most 3 g \(summary Rec 11\)/.test(a.verdict),
       `${iS} ${iL} ${iR} ${a.verdict.slice(0, 400)}`);
    const want1 = `Loading dose ${await clockOf(a.now)} · maintenance ${await clockOf(a.now + a.tau)} · then`;
    ok('v4.2.0: the first-dose line gives the loading dose now and maintenance one interval after it starts; the curve draws the plan as a projection',
       a.first.startsWith(want1) && a.legend === '' && /Projected doses \(population estimate\)/.test(a.legendText) && !/Posterior prediction|Population prior/.test(a.all) && (await canvasInk(s, '#b-profile-canvas')).painted > 0,
       `${a.first} | want ${want1} | legend ${a.legend} ${a.legendText}`);
    // k82 by real input: the first dose three hours later moves the loading dose and maintenance together.
    await s.locator('[data-onclick="k83"]').click();
    const later = await s.evaluate((h) => { const d = new Date((h + 3) * 3600000), p = (v) => String(v).padStart(2, '0');
      return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, `${p(d.getHours())}:${p(d.getMinutes())}`]; }, a.now);
    await s.locator('#b-first-date').fill(later[0]); await s.locator('#b-first-date').dispatchEvent('change');
    await typeInto(s, '#b-first-time', later[1]); await s.locator('#b-first-time').press('Tab'); await s.waitForTimeout(400);
    const laterH = await s.evaluate(([d, t]) => new Date(`${d}T${t}`).getTime() / 3600000, later);
    const moved = await read();
    ok('v4.2.0: a chosen first-dose time (real input) moves the loading dose and maintenance together',
       moved.first.startsWith(`Loading dose ${await clockOf(laterH)} · maintenance ${await clockOf(laterH + a.tau)}`), moved.first);
    const paper = await s.evaluate(() => { window.dispatchEvent(new Event('beforeprint')); return ((document.getElementById('print-report') || {}).textContent || '').replace(/\s+/g, ' '); });
    ok('v4.2.0: print and Copy summary say "starting regimen (population estimate)" and give the loading dose',
       /Starting regimen \(population estimate\): no dose given yet\s*Loading dose 2\.25 g IV over 2\.5 h/.test(paper) && /First dose\s*Loading dose/.test(paper)
       && a.summary.startsWith('Starting regimen (population estimate), no dose given yet: loading dose 2.25 g IV over 2.5 h (27.5 mg/kg; Rybak 2020, summary Rec 10), then 1.25 g IV q12h'),
       paper.slice(paper.indexOf('Dose recommendation'), paper.indexOf('Dose recommendation') + 300) + ' | ' + a.summary.slice(0, 160));
    // ICU unticked, BMI 25: no loading dose; the first dose is now.
    await s.locator('#b-icu').uncheck();
    const b = await runIt();
    ok('v4.2.0: neither ICU nor BMI 30, intermittent: no loading dose line; the first dose is now',
       b.start && b.load === null && !/Loading dose/.test(b.all + b.summary) && /Starting regimen \(population estimate\): no dose given yet/.test(b.verdict) && b.first.startsWith(`${await clockOf(b.now)} · then`),
       b.first + ' | ' + b.verdict.slice(0, 200));
    // Continuous infusion, by a real click on the switch: Rec 7's loading dose, then the rate from its end.
    await s.locator('.ci-switch [data-onclick="k118"][data-arg="ci"]').click();
    await s.waitForTimeout(700);
    const c = await read();
    ok('v4.2.0: Continuous infusion chosen: the loading dose (17.5 mg/kg, Rec 7), then the infusion from its end; Next counts steady state from there',
       c.ci && c.load === 1500 && /Loading dose 1\.5 g IV over 1\.5 h/.test(c.verdict) && /The infusion starts when the loading dose ends\./.test(c.verdict)
       && c.first.startsWith(`Loading dose ${await clockOf(c.now)} · infusion from ${await clockOf(c.now + 1.5)}`) && /^Next A level at any time from/.test(c.next) && /mg\/h/.test(c.verdict),
       c.first + ' | ' + c.next + ' | ' + c.verdict.slice(0, 300));
    await s.setViewportSize({ width: 375, height: 812 }); await s.waitForTimeout(300);
    const fitC = await s.evaluate(() => document.scrollingElement.scrollWidth);
    await s.screenshot({ path: path.join(OUT, 'v420-ci-375.png') });
    await s.locator('.ci-switch [data-onclick="k118"][data-arg="ii"]').click(); await s.waitForTimeout(700);
    await s.locator('#b-icu').scrollIntoViewIfNeeded(); await s.locator('#b-icu').check();
    await runIt();
    const fitI = await s.evaluate(() => ({ page: document.scrollingElement.scrollWidth, change: Math.round((document.querySelector('[data-onclick="k83"]') || { getBoundingClientRect: () => ({ height: 0 }) }).getBoundingClientRect().height) }));
    ok('v4.2.0: at 375 px the starting regimen, with its loading dose, and the infusion start do not scroll sideways',
       fitC <= 375 && fitI.page <= 375, JSON.stringify({ fitC, fitI }));
    await s.screenshot({ path: path.join(OUT, 'v420-375.png') });
    const sAttr = await attributeInjected(s, sProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + sAttr.injected;
    results.problems.push(...sAttr.kept);
    await sctx.close();
  }
  // ── v4.3.0 (D39): the input forms. The Trough mode row carries the four methods (peritoneal dialysis is set by the
  // Renal replacement selector); optional settings fold into closed disclosures whose gist names every value set; a refusal
  // inside a closed fold opens it. Real clicks and keystrokes under the CSP. Fictional: 60 M, 80 kg, 175 cm, SCr 1.0.
  // Every fold's state is read through evaluate, which the harness's open-before-typing wrapper does not touch; a fold
  // this block wants closed is closed by a real click on its summary.
  {
    const fctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const f = await fctx.newPage();
    const fProblems = watch(f, 'v4.3.0');
    await f.goto(BASE + '?v=pw430-' + Date.now(), { waitUntil: 'networkidle' });   // returns to Trough-Based
    const folds = () => f.evaluate(() => Object.fromEntries([...document.querySelectorAll('details.form-fold')].map(d => [d.id,
      { open: d.open, gist: ((document.getElementById(d.id + '-gist') || {}).textContent || '').trim(), set: !!(document.getElementById(d.id + '-gist') || { classList: { contains: () => false } }).classList.contains('is-set') }])));
    const close = async (id) => { if (await f.evaluate((id) => document.getElementById(id).open, id)) await f.locator(`#${id} > summary`).click(); };
    const f0 = await folds();
    const tabs = await f.evaluate(() => [...document.querySelectorAll('.calc-mode-bar[aria-label="Calculation mode"] .calc-mode-btn')].map(b => b.id));
    ok('v4.3.0: the Trough mode row carries the four methods only, no peritoneal dialysis tab',
       JSON.stringify(tabs) === JSON.stringify(['mode-btn-initial', 'mode-btn-level', 'mode-btn-twolevels', 'mode-btn-randomlevel']), JSON.stringify(tabs));
    ok('v4.3.0: every fold opens closed, its gist saying what is set or that nothing is',
       Object.keys(f0).length === 8 && Object.values(f0).every(x => !x.open && !x.set)
       && f0['t-fold-renal'].gist === 'none set' && f0['t-fold-amp'].gist === 'none' && f0['t-fold-model'].gist === 'Clearance VancoPK · volume VancoPK · the defaults'
       && f0['b-fold-target'].gist === 'MIC 1 mg/L · no scope flags' && f0['b-fold-scr'].gist === 'none entered' && f0['b-fold-course'].gist === 'current regimen detected from the doses'
       && f0['t-fold-profiles'].gist === 'none saved' && f0['b-fold-profiles'].gist === 'none saved', JSON.stringify(f0));
    // Peritoneal dialysis through the selector, as CRRT, haemodialysis and hybrid are; the four tabs keep their off-None line
    // and its one-press way back (k113).
    await f.locator('#t-rrt').selectOption('pd'); await f.waitForTimeout(200);
    const pdOn = await f.evaluate(() => ({ mode: document.querySelector('.app-shell:not(#app-shell-bayesian) > .panel-left').dataset.mode, shown: !!document.getElementById('section-pd').offsetParent,
      locked: [...document.querySelectorAll('.calc-mode-bar[aria-label="Calculation mode"] .calc-mode-btn')].every(b => b.getAttribute('aria-disabled') === 'true') }));
    await f.locator('#mode-btn-level').click({ force: true }); await f.waitForTimeout(150);
    await f.locator('#rrt-mode-note [data-onclick="k113"]').click(); await f.waitForTimeout(200);
    const back = await f.evaluate(() => ({ rrt: document.getElementById('t-rrt').value, mode: document.querySelector('.app-shell:not(#app-shell-bayesian) > .panel-left').dataset.mode }));
    ok('v4.3.0: Renal replacement set to Peritoneal dialysis opens the PD form; the four tabs are locked with the way back, which returns to None and the tab pressed',
       pdOn.mode === 'pd' && pdOn.shown && pdOn.locked && back.rrt === 'none' && back.mode === 'level', JSON.stringify({ pdOn, back }));
    await f.locator('#mode-btn-initial').click();
    // Typing and pressing update the gist; closed again, the fold still says what is set.
    await typeInto(f, '#age', '60'); await f.locator('[data-onclick="k9"]').first().click();
    await typeInto(f, '#tbw', '80'); await typeInto(f, '#height', '175'); await typeInto(f, '#scr', '1.0');
    await typeInto(f, '#cysc', '1.1');
    const typed = (await folds())['t-fold-renal'];
    await f.locator('[data-onclick="k15"]').click();
    await close('t-fold-renal');
    const pressed = (await folds())['t-fold-renal'];
    ok('v4.3.0: typing and pressing inside a fold update its gist, which stays in sight, in full ink, once the fold is closed',
       typed.open && typed.gist === 'Cystatin C 1.1 mg/L' && typed.set && !pressed.open && pressed.gist === 'Cystatin C 1.1 mg/L · CrCl weight IBW' && pressed.set,
       JSON.stringify({ typed, pressed }));
    // Saved, cleared, restored by Undo, cleared again and loaded: every gist follows.
    await typeInto(f, '.app-shell:not(#app-shell-bayesian) .profile-label-input', 'D39 fold'); await f.locator('[data-onclick="k37"]:visible').first().click(); await f.waitForTimeout(300);
    const saved = await folds();
    await f.locator('[data-onclick="k32"]:visible').first().click(); await f.waitForTimeout(200);
    const cleared = await folds();
    await f.locator('#undo-trough [data-onclick="k97"]').click(); await f.waitForTimeout(250);
    const undone = await folds();
    await f.locator('[data-onclick="k32"]:visible').first().click(); await f.waitForTimeout(200);
    await f.locator('.profile-item-btn.load:visible').first().click(); await f.waitForTimeout(300);
    const loaded = await folds();
    ok('v4.3.0: the gists follow a profile save (the count), Clear ("none set"), Undo and a profile load (the patient\'s values)',
       saved['t-fold-profiles'].gist === '1 saved' && saved['b-fold-profiles'].gist === '1 saved'
       && cleared['t-fold-renal'].gist === 'none set' && !cleared['t-fold-renal'].set
       && undone['t-fold-renal'].gist === 'Cystatin C 1.1 mg/L · CrCl weight IBW' && loaded['t-fold-renal'].gist === 'Cystatin C 1.1 mg/L · CrCl weight IBW' && loaded['t-fold-renal'].set,
       JSON.stringify({ saved: saved['t-fold-profiles'], cleared: cleared['t-fold-renal'], undone: undone['t-fold-renal'], loaded: loaded['t-fold-renal'] }));
    // AUC Precision: a serial creatinine row with no time, its fold closed, refuses on Run; the refusal opens the fold and its
    // link focuses the field.
    await f.locator('[data-onclick="k2"]').click(); await f.waitForTimeout(200);
    await typeInto(f, '#b-mic', '2'); await f.locator('#b-scope-ecmo').check(); await close('b-fold-target');
    await f.locator('#b-fold-scr > summary').click();
    await f.locator('[data-onclick="k42"]').click();
    await f.locator('.b-scr-u').first().fill('1.2'); await f.locator('.b-scr-u').first().dispatchEvent('input');
    await f.locator('.b-scr-time').first().fill(''); await f.locator('.b-scr-time').first().dispatchEvent('input');
    await close('b-fold-scr');
    const before = await folds();
    await f.locator('[data-onclick="k47"]').click(); await f.waitForTimeout(400);
    const after = await folds();
    const errText = await f.evaluate(() => ((document.getElementById('fe-auc') || {}).textContent || '').replace(/\s+/g, ' ').trim());
    const link = f.locator('#fe-auc .fe-link', { hasText: 'Serial SCr row 1' }).first();
    await close('b-fold-scr');
    await link.click(); await f.waitForTimeout(300);
    const focus = await f.evaluate(() => { const e = document.activeElement; return { cls: e ? String(e.className) : '', inFold: !!(e && e.closest('#b-fold-scr')), open: document.getElementById('b-fold-scr').open }; });
    ok('v4.3.0: in AUC Precision the target\'s gist names a MIC of 2 and the ECMO flag; the serial creatinine gist names its row',
       before['b-fold-target'].gist === 'MIC 2 mg/L · ECMO or other extracorporeal circulation' && before['b-fold-target'].set && !before['b-fold-target'].open
       && /^1 row · no complete reading$/.test(before['b-fold-scr'].gist) && !before['b-fold-scr'].open, JSON.stringify({ t: before['b-fold-target'], s: before['b-fold-scr'] }));
    ok('v4.3.0: a refusal whose field is in a closed fold opens it; its link (the fold closed again) opens it and focuses the field',
       /Serial SCr row 1/.test(errText) && after['b-fold-scr'].open && focus.open && focus.inFold && /b-scr-/.test(focus.cls), JSON.stringify({ errText: errText.slice(0, 160), open: after['b-fold-scr'].open, focus }));
    // From 1001 px the workstation column is as it was: its own scroller, the run action pinned at its foot, the title and
    // Clear on their own rows, the add actions stacked.
    const desk = await f.evaluate(() => { const pl = document.querySelector('#app-shell-bayesian > .panel-left'), cs = getComputedStyle(pl), act = getComputedStyle(pl.querySelector(':scope > .panel-actions'));
      const head = pl.querySelector('.panel-head'), title = head.firstElementChild.getBoundingClientRect(), tools = head.querySelector('.panel-tools').getBoundingClientRect();
      const adds = [...document.querySelectorAll('#app-shell-bayesian .course-add-row .course-add-btn')].map(b => b.getBoundingClientRect());
      return { pos: cs.position, over: cs.overflowY, act: act.position, head: getComputedStyle(head).display, toolsBelow: tools.top >= title.bottom - 1, stacked: adds.length === 2 && adds[1].top >= adds[0].bottom }; });
    ok('v4.3.0: from 1001 px the input column is laid out as before (its own scroller, the run action pinned, the title and Clear on their own rows, the add actions stacked)',
       desk.pos === 'sticky' && desk.over === 'auto' && desk.act === 'sticky' && desk.head === 'contents' && desk.toolsBelow && desk.stacked, JSON.stringify(desk));
    const fAttr = await attributeInjected(f, fProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + fAttr.injected;
    results.problems.push(...fAttr.kept);
    await fctx.close();

    // 375 px, an empty form: the distance from the top of the input column to its run action falls by at least a third in
    // each module. v4.2.0 (d216a88), measured the same way on this harness before the build: Trough-Based 2,716 px, AUC
    // Precision 2,633 px (D39).
    const V420_TO_RUN = { trough: 2716, auc: 2633 };
    const pctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const p = await pctx.newPage();
    const pProblems = watch(p, 'v4.3.0 375');
    await p.goto(BASE + '?v=pw430p-' + Date.now(), { waitUntil: 'networkidle' });
    const toRun = async (mod) => { await p.locator(mod === 'trough' ? '[data-onclick="k1"]' : '[data-onclick="k2"]').first().click(); await p.waitForTimeout(200);
      return p.evaluate((mod) => { const pl = document.querySelector(mod === 'trough' ? '.app-shell:not(#app-shell-bayesian) > .panel-left' : '#app-shell-bayesian > .panel-left');
        const sums = [...pl.querySelectorAll('details.form-fold > summary')].filter(s => s.getClientRects().length).map(s => Math.round(s.getBoundingClientRect().height));
        return { d: Math.round(pl.querySelector('.calc-btn').getBoundingClientRect().top - pl.getBoundingClientRect().top), wide: document.scrollingElement.scrollWidth, sums }; }, mod); };
    const pt = await toRun('trough'), pa = await toRun('auc');
    await p.screenshot({ path: path.join(OUT, 'v430-auc-375.png'), fullPage: true });
    ok('v4.3.0: at 375 px with an empty form the run action is at least a third nearer the top of the input column in each module',
       pt.d <= V420_TO_RUN.trough * 2 / 3 && pa.d <= V420_TO_RUN.auc * 2 / 3,
       JSON.stringify({ trough: [V420_TO_RUN.trough, pt.d, (1 - pt.d / V420_TO_RUN.trough).toFixed(3)], auc: [V420_TO_RUN.auc, pa.d, (1 - pa.d / V420_TO_RUN.auc).toFixed(3)] }));
    const head = await p.evaluate(() => { const h = document.querySelector('#app-shell-bayesian .panel-head'), t = h.firstElementChild.getBoundingClientRect(), c = h.querySelector('[data-onclick="k48"]').getBoundingClientRect();
      return { row: c.top < t.bottom, right: c.left > t.left }; });
    ok('v4.3.0: at 375 px nothing scrolls sideways, every fold\'s summary is a 44 px target, and Clear shares the title\'s row',
       pt.wide <= 375 && pa.wide <= 375 && pt.sums.concat(pa.sums).every(h => h >= 44) && pt.sums.length >= 3 && pa.sums.length === 4 && head.row && head.right,
       JSON.stringify({ pt, pa, head }));
    const pAttr = await attributeInjected(p, pProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + pAttr.injected;
    results.problems.push(...pAttr.kept);
    await pctx.close();
  }
  // ── v4.3.1: the fixes deferred from v4.2.0 and v4.3.0. Real clicks and keystrokes under the CSP. Fictional: 62 M, 80 kg,
  // SCr 1.0, no height then 178 cm, nothing in the course table; then 85 M, 50 kg, SCr 8.0 (CrCl under 10 mL/min).
  {
    const xctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const x = await xctx.newPage();
    const xProblems = watch(x, 'v4.3.1');
    await x.goto(BASE + '?v=pw431-' + Date.now(), { waitUntil: 'networkidle' });
    // The Trough mode row at the workstation width: two by two, never three and one.
    const rowOf = (pg) => pg.evaluate(() => [...document.querySelectorAll('.calc-mode-bar > .calc-mode-btn')].filter(b => b.getClientRects().length).map(b => Math.round(b.getBoundingClientRect().top)));
    const deskRow = await rowOf(x);
    ok('v4.3.1: at 1440 px the Trough mode row is two by two ("Random level" never alone on a second row)',
       deskRow.length === 4 && deskRow[0] === deskRow[1] && deskRow[2] === deskRow[3] && deskRow[2] > deskRow[0], JSON.stringify(deskRow));
    await x.locator('#mode-btn-randomlevel').click(); await x.waitForTimeout(200);
    const scen = await x.evaluate(() => ['rl-btn-firstdose', 'rl-btn-ss'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.width)]; }));
    ok('v4.3.1: the Random level scenario bar (two buttons) still sits on one row', scen[0][0] === scen[1][0] && scen[0][1] > 0, JSON.stringify(scen));
    await x.locator('#mode-btn-initial').click();
    await x.locator('[data-onclick="k2"]').click();
    await typeInto(x, '#b-age', '62'); await typeInto(x, '#b-tbw', '80'); await typeInto(x, '#b-scr', '1.0');
    await x.locator('[data-onclick="k39"]').click();
    const read = () => x.evaluate(() => { const txt = (q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const band = document.getElementById('b-band-legend');
      return { verdict: txt('#b-results .vx-verdict'), summary: bState.summaryText || '', band: band ? getComputedStyle(band).display : 'missing', hold: !!(bState.result && bState.result.lowCrClHold) }; });
    const runIt = async () => { await x.locator('[data-onclick="k47"]').click(); await x.waitForSelector('#b-results .vx-verdict', { timeout: 20000 }); await x.waitForTimeout(500); return read(); };
    await x.locator('[data-onclick="k47"]').click(); await x.waitForTimeout(600);
    const noHt = await x.evaluate(() => ({ err: ((document.getElementById('fe-auc') || {}).textContent || '').replace(/\s+/g, ' ').trim(), result: !!(bState.result) }));
    ok('v4.3.1: with no height AUC Precision refuses before any start (Cockcroft-Gault needs it), so a start\'s BMI is always known',
       /Could not calculate CrCl/.test(noHt.err) && !noHt.result, JSON.stringify(noHt));
    await typeInto(x, '#b-height', '178');
    const b = await runIt();
    ok('v4.3.1: with a height (BMI 25), no ICU tick and no infusion, the start has no loading dose and reads as in v4.2.0',
       !/Loading dose/.test(b.verdict + b.summary) && b.summary.startsWith('Starting regimen (population estimate), no dose given yet: '), b.verdict.slice(0, 200) + ' | ' + b.summary.slice(0, 120));
    // The severe-renal hold with no dose given: an empty chart and no "80% range" key, until the projection draws doses.
    await typeInto(x, '#b-age', '85'); await typeInto(x, '#b-tbw', '50'); await typeInto(x, '#b-scr', '8.0');
    const c = await runIt();
    ok('v4.3.1: the severe-renal hold with no dose given shows no "80% range" key beside its empty chart',
       c.hold && c.band === 'none' && /No empiric maintenance regimen/.test(c.verdict), JSON.stringify({ hold: c.hold, band: c.band, v: c.verdict.slice(0, 120) }));
    await x.locator('#b-proj-fwd').check(); await x.waitForTimeout(500);
    const d = await read();
    ok('v4.3.1: ticking "Project next doses" draws doses and brings the key back', d.band !== 'none' && d.band !== 'missing', d.band);
    // 375 px: the mode row two by two, nothing sideways.
    await x.setViewportSize({ width: 375, height: 812 }); await x.locator('[data-onclick="k1"]').click(); await x.waitForTimeout(300);
    const phoneRow = await rowOf(x), wide = await x.evaluate(() => document.scrollingElement.scrollWidth);
    ok('v4.3.1: at 375 px the Trough mode row is two by two and nothing scrolls sideways',
       phoneRow.length === 4 && phoneRow[0] === phoneRow[1] && phoneRow[2] === phoneRow[3] && phoneRow[2] > phoneRow[0] && wide <= 375, JSON.stringify({ phoneRow, wide }));
    const xAttr = await attributeInjected(x, xProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + xAttr.injected;
    results.problems.push(...xAttr.kept);
    await xctx.close();
  }
  // ── v4.4.0 (D41): Fit vs measured leads with the clinical reading. The user's review case, fictional: 39 M, 102.3 kg,
  // 167.6 cm, SCr 0.9, Goti; 2.5 g then 1 g q12h x 2; one level 35.5 h after the first dose, at 30 mg/L so it misses by 1 σ
  // or more on this build (the review's 20.3 sits inside 1 σ here; SUITE 59 reads both).
  {
    const fctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const f = await fctx.newPage();
    const fProblems = watch(f, 'v4.4.0');
    await f.goto(BASE + '?v=pw440-' + Date.now(), { waitUntil: 'networkidle' });
    await f.locator('[data-onclick="k2"]').click();
    await typeInto(f, '#b-age', '39'); await f.locator('[data-onclick="k39"]').click();
    await typeInto(f, '#b-tbw', '102.3'); await typeInto(f, '#b-height', '167.6'); await typeInto(f, '#b-scr', '0.9');
    await f.locator('#b-model-btn-goti').click();
    const when = [[day(-2), '08:00', '2500', '2.5'], [day(-2), '20:00', '1000', '1'], [day(-1), '08:18', '1000', '1']];
    for (let i = 1; i <= when.length; i++) {
      await f.locator('[data-onclick="k43"]').click();
      await typeInto(f, `#b-dose-mg-${i}`, when[i - 1][2]); await typeInto(f, `#b-dose-tinf-${i}`, when[i - 1][3]);
      await f.locator(`#b-dose-date-${i}`).fill(when[i - 1][0]); await typeInto(f, `#b-dose-time-${i}`, when[i - 1][1]);
    }
    await f.locator('[data-onclick="k46"]').click();
    await typeInto(f, '#b-lvl-conc-1', '30'); await f.locator('#b-lvl-date-1').fill(day(-1)); await typeInto(f, '#b-lvl-time-1', '19:30');
    await f.locator('[data-onclick="k47"]').click(); await f.waitForSelector('#b-results #ev-fit', { timeout: 20000 }); await f.waitForTimeout(400);
    const fit = await f.evaluate(() => {
      const t = (el) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
      const sec = document.getElementById('ev-fit'), adv = sec.querySelector('details.ev-adv');
      const advTop = adv ? adv.getBoundingClientRect().top : NaN;
      return { open: sec.open, gist: t(sec.querySelector('.ev-gist')), next: t(document.querySelector('#b-results .vx-next')).replace(/^Next /, ''),
        advOpen: adv ? adv.open : null, conf: t(document.querySelector('#b-results .vx-conf .conf-level')),
        items: [...sec.querySelectorAll('#b-fit-action li')].map(t), head: t(sec.querySelector('.ev-body')).split('Advanced PK explanation')[0] };
    });
    ok('v4.4.0: Fit vs measured stays closed, its line says the level ran high and the rating ("Level higher than predicted (+x mg/L) · … confidence")',
       fit.open === false && /^Level higher than predicted \(\+\d+\.\d mg\/L\) · /.test(fit.gist) && fit.gist.endsWith(' · ' + fit.conf), JSON.stringify({ open: fit.open, gist: fit.gist, conf: fit.conf }));
    await f.locator('#ev-fit > summary').click(); await f.waitForTimeout(200);
    const shown = await f.evaluate(() => { const sec = document.getElementById('ev-fit'); const vis = (q) => { const e = sec.querySelector(q); return !!(e && e.checkVisibility({ contentVisibilityAuto: true }) && e.getBoundingClientRect().height > 0); };
      return { table: vis('.ev-fitcheck'), action: vis('#b-fit-action'), advBody: vis('.ev-adv-body'), sum: Math.round(sec.querySelector('details.ev-adv > summary').getBoundingClientRect().height) }; });
    ok('v4.4.0: opened, the table, interpretation and actions show; the mechanics stay under a closed 44 px "Advanced PK explanation"',
       shown.table && shown.action && !shown.advBody && shown.sum >= 44 && fit.advOpen === false
       && /Interpretation.*may indicate.*clearance is lower.*could be higher.*Recommended action/.test(fit.head) && !/shrinkage|MAP|identifiable/.test(fit.head),
       JSON.stringify({ shown, head: fit.head.slice(0, 300) }));
    ok('v4.4.0: the first action is the Next line\'s own sentence, so the two never disagree',
       fit.next.length > 10 && fit.items[0] === `${fit.next} (the Next line at the top)` && fit.items.some(i => /^Check the (demographics, )?dose, infusion and draw times/.test(i)), JSON.stringify({ next: fit.next, items: fit.items }));
    await f.locator('#ev-fit details.ev-adv > summary').click(); await f.waitForTimeout(200);
    const adv = await f.evaluate(() => { const b = document.querySelector('#ev-fit .ev-adv-body'); return { vis: !!(b && b.checkVisibility() && b.getBoundingClientRect().height > 0), txt: (b.textContent || '').replace(/\s+/g, ' ') }; });
    ok('v4.4.0: "Advanced PK explanation" opens to the shrinkage, MAP and identifiability notes', adv.vis && /shrinkage/.test(adv.txt) && /MAP/.test(adv.txt) && /not separately identifiable/.test(adv.txt), adv.txt.slice(0, 200));
    await f.setViewportSize({ width: 375, height: 812 }); await f.waitForTimeout(300);
    const wide = await f.evaluate(() => document.scrollingElement.scrollWidth);
    ok('v4.4.0: at 375 px the Fit section scrolls nothing sideways', wide <= 375, String(wide));
    const fAttr = await attributeInjected(f, fProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + fAttr.injected;
    results.problems.push(...fAttr.kept);
    await fctx.close();
  }
  // ── v4.5.0 (D42): the suggested model follows the MHHS flow chart; before a level a Buelga answer carries one quiet line.
  // Real clicks and keystrokes under the CSP. A case-derived fixture with fictional dates: 53 M, 119.3 kg, 188 cm, SCr 0.8
  // (BMI 33.8, which v4.4.0 sent to Goti), one 1.25 g dose and no level.
  {
    const mctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const m = await mctx.newPage();
    const mProblems = watch(m, 'v4.5.0');
    await m.goto(BASE + '?v=pw450-' + Date.now(), { waitUntil: 'networkidle' });
    await m.locator('[data-onclick="k2"]').click();
    await typeInto(m, '#b-age', '53'); await m.locator('[data-onclick="k39"]').click();
    await typeInto(m, '#b-tbw', '119.3'); await typeInto(m, '#b-height', '188'); await typeInto(m, '#b-scr', '0.8');
    const marked = () => m.evaluate(() => [...document.querySelectorAll('#b-model-toggle .model-opt.is-suggested')].map(b => b.id.replace('b-model-btn-', '')).join());
    const m0 = await marked();
    const tile = await m.evaluate(() => { const b = document.getElementById('b-model-btn-buelga'); return { sub: b.querySelector('.model-opt-sub').textContent, title: b.title }; });
    ok('v4.5.0: BMI 33.8 with stable creatinine marks Buelga 2005, the protocol\'s 1-compartment model; its tile names its cohort',
       m0 === 'buelga' && tile.sub === '1-comp · haematology cohort' && /haematological malignancy/.test(tile.title), JSON.stringify({ m0, tile }));
    await m.locator('#b-vaso').scrollIntoViewIfNeeded(); await m.locator('#b-vaso').check(); await m.waitForTimeout(150);
    const m1 = await marked();
    await m.locator('#b-vaso').uncheck(); await m.waitForTimeout(150);
    const m2 = await marked();
    await m.locator('#b-fold-target > summary').click(); await m.locator('#b-scope-pregnancy').check(); await m.waitForTimeout(150);
    const m3 = await marked();
    await m.locator('#b-scope-pregnancy').uncheck(); await m.locator('#b-fold-target > summary').click(); await m.waitForTimeout(150);
    const icuHint = await m.evaluate(() => (document.getElementById('b-icu').closest('div').textContent || '').replace(/\s+/g, ' ').trim());
    ok('v4.5.0: ticking On vasopressors, or Pregnancy inside its fold, moves the mark to Goti at once, and unticking moves it back; nothing is selected',
       m1 === 'goti' && m2 === 'buelga' && m3 === 'goti' && await m.evaluate(() => document.getElementById('b-model-btn-buelga').classList.contains('active'))
       && /ICU, critically ill or complex PK \(sets the loading dose\)/.test(icuHint), JSON.stringify({ m1, m2, m3, icuHint }));
    await m.locator('[data-onclick="k43"]').click();
    await typeInto(m, '#b-dose-mg-1', '1250'); await typeInto(m, '#b-dose-tinf-1', '1.5');
    await m.locator('#b-dose-date-1').fill(day(-1)); await typeInto(m, '#b-dose-time-1', '08:00');
    await m.locator('[data-onclick="k47"]').click(); await m.waitForSelector('#b-results .vx-conf', { timeout: 20000 }); await m.waitForTimeout(400);
    const q = await m.evaluate(() => { const e = document.querySelector('#b-results .vx-conf .vx-premodels'); const al = document.querySelector('#b-results .vx-alerts');
      return { txt: e ? e.textContent.replace(/\s+/g, ' ').trim() : '', inNote: !!(e && e.closest('.note')), alerts: al ? al.textContent : '',
        summary: bState.summaryText || '', regimen: ((document.querySelector('#b-results .rec-dose') || {}).textContent || '').trim() }; });
    ok('v4.5.0: before a level on Buelga the answer carries one quiet line, Goti\'s and Crass\'s AUC₂₄ for the same regimen, in the confidence slot and the Copy summary, never an alert',
       /^Before a level, the other models put this regimen at AUC₂₄ \d+ on Goti 2018 \(2-comp\), \d+ on Crass 2018\.$/.test(q.txt) && !q.inNote && !/other models put/.test(q.alerts) && q.summary.endsWith(q.txt),
       JSON.stringify(q));
    await m.locator('#b-fold-scr > summary').click();
    for (const [i, v, d] of [[0, '0.9', -2], [1, '1.6', -1]]) {
      await m.locator('[data-onclick="k42"]').click();
      await m.locator('.b-scr-u').nth(i).fill(v); await m.locator('.b-scr-u').nth(i).dispatchEvent('input');
      await m.locator('.b-scr-date').nth(i).fill(day(d)); await m.locator('.b-scr-date').nth(i).dispatchEvent('change');
      await m.locator('.b-scr-time').nth(i).fill('06:00'); await m.locator('.b-scr-time').nth(i).dispatchEvent('input');
    }
    await m.waitForTimeout(200);
    const m4 = await marked();
    ok('v4.5.0: a serial creatinine rise of 0.5 mg/dL or more (0.9 → 1.6) moves the mark to Goti as it is typed', m4 === 'goti', m4);
    await m.setViewportSize({ width: 375, height: 812 }); await m.waitForTimeout(300);
    const wide = await m.evaluate(() => document.scrollingElement.scrollWidth);
    await m.evaluate(() => { const e = document.querySelector('#b-results .vx-conf'); if (e) e.scrollIntoView({ behavior: 'instant', block: 'center' }); });
    await m.screenshot({ path: path.join(OUT, 'v450-premodels-375.png') });
    ok('v4.5.0: at 375 px the new box and the quiet line scroll nothing sideways', wide <= 375, String(wide));
    const mAttr = await attributeInjected(m, mProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + mAttr.injected;
    results.problems.push(...mAttr.kept);
    await mctx.close();
  }
  // ── v4.7.0 (D44): a baseline creatinine in AUC Precision stages a KDIGO AKI, routes to Goti and asks for an early level; the dose
  // is not changed. Fictional: 62 M, 80 kg, 178 cm, SCr 1.2 (baseline 0.6, then 0.6–0.8), one 1.5 g dose, no level.
  {
    const kctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const k = await kctx.newPage();
    const kProblems = watch(k, 'v4.7.0');
    await k.goto(BASE + '?v=pw470-' + Date.now(), { waitUntil: 'networkidle' });
    await k.locator('[data-onclick="k2"]').click();
    await typeInto(k, '#b-age', '62'); await k.locator('[data-onclick="k39"]').click();
    await typeInto(k, '#b-tbw', '80'); await typeInto(k, '#b-height', '178'); await typeInto(k, '#b-scr', '1.2');
    const marked = () => k.evaluate(() => [...document.querySelectorAll('#b-model-toggle .model-opt.is-suggested')].map(b => b.id.replace('b-model-btn-', '')).join());
    const read = () => k.evaluate(() => ({ gist: (document.getElementById('b-fold-scr-gist') || {}).textContent || '',
      trend: ((document.getElementById('b-scr-trend-display') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      host: document.getElementById('b-scr-baseline').value, hostHi: document.getElementById('b-scr-baseline-hi').value }));
    const k0 = await marked();
    await k.locator('#b-fold-scr > summary').click();
    await typeInto(k, '#b-scr-baseline-u', '0.6'); await k.waitForTimeout(200);
    const k1 = await marked(), r1 = await read();
    ok('v4.7.0: a baseline of 0.6 against SCr 1.2 is typed into the Serial SCr fold, shows "KDIGO AKI Stage 2", names the baseline in the fold\'s gist and moves the mark to Goti',
       k0 === 'buelga' && k1 === 'goti' && r1.host === '0.6' && /KDIGO AKI Stage 2/.test(r1.trend) && /creatinine only/.test(r1.trend) && r1.gist === 'baseline 0.6 mg/dL',
       JSON.stringify({ k0, k1, r1 }));
    await typeInto(k, '#b-scr-baseline-hi-u', '0.8'); await k.waitForTimeout(200);
    const r2 = await read();
    ok('v4.7.0: a range 0.6–0.8 flags at its upper end (1.5x, stage 1) and names the lower end\'s stage beside it ("Stage 1–2"); the gist names the range',
       /KDIGO AKI Stage 1–2/.test(r2.trend) && r2.gist === 'baseline 0.6–0.8 mg/dL' && r2.hostHi === '0.8', JSON.stringify(r2));
    // Shared with Trough-Based (the user, 2026-12-21): switching carries the pair into the empty Trough column, and its banner reads it.
    await k.locator('[data-onclick="k1"]').first().click(); await k.waitForTimeout(250);
    const tr = await k.evaluate(() => ({ lo: document.getElementById('scr-baseline-u').value, hi: document.getElementById('scr-baseline-hi-u').value,
      gist: document.getElementById('t-fold-renal-gist').textContent,
      banner: (document.getElementById('aki-banner').style.display === 'block' ? document.getElementById('aki-banner').textContent : '').replace(/\s+/g, ' ') }));
    await k.locator('[data-onclick="k2"]').first().click(); await k.waitForTimeout(250);
    ok('v4.7.0: the baseline is shared: Trough-Based shows 0.6 to 0.8 after the switch, its fold names the range, and its banner flags at the upper end ("Stage 1–2")',
       tr.lo === '0.6' && tr.hi === '0.8' && /Baseline SCr 0\.6–0\.8 mg\/dL/.test(tr.gist) && /1\.5× the baseline's upper end, 0\.6–0\.8 mg\/dL \(KDIGO Stage 1–2\)/.test(tr.banner), JSON.stringify(tr));
    await k.locator('.app-shell#app-shell-bayesian [data-arg="scr:umol"], #app-shell-bayesian [data-arg="scr:umol"]').first().click(); await k.waitForTimeout(200);
    const u = await k.evaluate(() => ({ vis: document.getElementById('b-scr-baseline-u').value, host: document.getElementById('b-scr-baseline').value,
      gist: document.getElementById('b-fold-scr-gist').textContent }));
    await k.locator('#app-shell-bayesian [data-arg="scr:mgdl"]').first().click(); await k.waitForTimeout(200);
    ok('v4.7.0: under µmol/L the baseline field shows 53 and the gist says µmol/L; the stored host stays 0.6 mg/dL',
       u.vis === '53' && u.host === '0.6' && /µmol\/L/.test(u.gist), JSON.stringify(u));
    await typeInto(k, '#b-scr-baseline-hi-u', ''); await k.locator('#b-scr-baseline-hi-u').dispatchEvent('input'); await k.waitForTimeout(150);
    await k.locator('[data-onclick="k43"]').click();
    await typeInto(k, '#b-dose-mg-1', '1500'); await typeInto(k, '#b-dose-tinf-1', '1.5');
    await k.locator('#b-dose-date-1').fill(day(-1)); await typeInto(k, '#b-dose-time-1', '20:00');
    await k.locator('[data-onclick="k47"]').click(); await k.waitForSelector('#b-results .vx-conf', { timeout: 20000 }); await k.waitForTimeout(400);
    const a = await k.evaluate(() => ({ next: ((document.getElementById('b-next') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      alerts: ((document.querySelector('#b-results .vx-alerts') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      voi: ((document.querySelector('#b-results .voi') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      summary: bState.summaryText || '', regimen: ((document.querySelector('#b-results .rec-dose') || {}).textContent || '').trim() }));
    ok('v4.7.0: the answer leads Next with "Draw an early level: renal function is changing" and its time, the detail names the dose, one AKI caution, and the Copy summary says it',
       /Draw an early level: renal function is changing/.test(a.next) && /before the (second|third) dose \(due /.test(a.next) && /before the (second|third) dose of this regimen/.test(a.voi)
       && (a.alerts.match(/KDIGO stage 2/g) || []).length === 1 && /AKI: KDIGO stage 2/.test(a.summary), JSON.stringify(a).slice(0, 900));
    await k.locator('#b-fold-scr > summary').click().catch(() => {});
    if (!(await k.locator('#b-fold-scr').evaluate(d => d.open))) await k.locator('#b-fold-scr > summary').click();
    await typeInto(k, '#b-scr-baseline-u', ''); await k.locator('#b-scr-baseline-u').dispatchEvent('input');
    await k.locator('[data-onclick="k47"]').click(); await k.waitForTimeout(800);
    const b = await k.evaluate(() => ({ next: ((document.getElementById('b-next') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
      regimen: ((document.querySelector('#b-results .rec-dose') || {}).textContent || '').trim() }));
    ok('v4.7.0: clearing the baseline removes the early-level line and leaves the regimen as it was (the dose is not changed)',
       !/Draw an early level/.test(b.next) && b.regimen === a.regimen && !!a.regimen, JSON.stringify({ a: a.regimen, b }));
    await k.setViewportSize({ width: 375, height: 812 }); await k.waitForTimeout(300);
    await k.evaluate(() => { const e = document.getElementById('b-scr-baseline-u'); if (e) e.scrollIntoView({ behavior: 'instant', block: 'center' }); });
    const wide = await k.evaluate(() => document.scrollingElement.scrollWidth);
    const tgt = await k.evaluate(() => ['b-scr-baseline-u', 'b-scr-baseline-hi-u'].map(id => Math.round(document.getElementById(id).getBoundingClientRect().height)));
    await k.screenshot({ path: path.join(OUT, 'v470-baseline-375.png') });
    ok('v4.7.0: at 375 px the baseline row scrolls nothing sideways and its fields are 44 px targets', wide <= 375 && tgt.every(h => h >= 44), JSON.stringify({ wide, tgt }));
    const kAttr = await attributeInjected(k, kProblems);
    results.cloudflareInjected = (results.cloudflareInjected || 0) + kAttr.injected;
    results.problems.push(...kAttr.kept);
    await kctx.close();
  }
  await browser.close();

  results.checks = checks;
  const failed = checks.filter(c => !c.pass);
  console.log(JSON.stringify(results, null, 1));
  const cf = results.cloudflareInjected ? `; ${results.cloudflareInjected} Cloudflare-injected inline script(s) refused by the CSP, as designed` : '';
  console.log(`\n${checks.length - failed.length}/${checks.length} checks pass; ${results.problems.length} console problem(s)${cf}; screenshots in ${OUT}`);
  process.exit(failed.length || results.problems.length ? 1 : 0);
})().catch(e => { console.error('RUN FAILED:', e); process.exit(2); });
