#!/usr/bin/env node
// Validation runner (v3.21.0, D33). Scores the shipped engine against de-identified case files: the calculator's
// own "Export" format (format 'ainadara-vancomycin-case', version 1). Two questions, per case:
//
//   held-out   With two or more levels: fit every level but the last, predict the last from that fit, and score
//              the prediction (error = predicted - measured). This is the standard external test of a Bayesian
//              TDM tool (bias, precision), and the one an institution's validation study would report.
//   reference  When the file carries a "reference" block ({ "CL": L/h, "V": L, "source": "..." }, added by hand,
//              e.g. another tool's fit of the same case), compare the calculator's fit on every level with it.
//
// Usage:  node docs/audit/validate-cases.cjs <case.json | folder of case files> [--json]
// Case files are private: keep them outside this repository (they hold age, weight and laboratory values). This
// script reads them, prints numbers only, and writes nothing. Dialysis cases are reported as skipped.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const HTML = path.join(__dirname, '..', '..', 'index.html');
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const target = args.find(a => !a.startsWith('--'));
if (!target) { console.error('usage: node docs/audit/validate-cases.cjs <case.json | folder> [--json]'); process.exit(2); }

// ─── the engine, as the suites load it ───
function makeEl(id, vals) {
  return { id, value: (vals && vals[id]) || '', textContent: '', innerHTML: '', checked: false, style: { display: '' }, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, setAttribute() {}, getAttribute() { return null; },
    removeAttribute() {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, appendChild() {}, removeChild() {}, scrollIntoView() {} };
}
const script = fs.readFileSync(HTML, 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const sb = { document: { getElementById: (id) => makeEl(id), querySelector: () => null, querySelectorAll: () => [], createElement: () => makeEl('_') },
  window: {}, alert() {}, requestAnimationFrame() {}, console, Math, parseFloat, parseInt, isNaN, isFinite, NaN, Infinity,
  Object, Array, String, Number, Boolean, Function, Date, Error, TypeError, JSON, RegExp,
  bState: { sex: 'M', model: 'buelga', dial: false, result: null, tinkCompare: [] } };
sb.window = sb;
vm.runInNewContext(script, sb);
const appVersion = vm.runInContext('APP_VERSION', sb);

// ─── a case file to the fit's inputs ───
const toH = (date, time) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '')), t = /^(\d{2}):(\d{2})$/.exec(String(time || ''));
  return m && t ? Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1], +t[2]) / 3600000 : NaN;
};
function caseInputs(file) {
  if (!file || file.format !== 'ainadara-vancomycin-case' || file.formatVersion !== 1) return { skip: 'not a version-1 case file' };
  const s = file.snapshot || {}, d = s.demographics || {}, core = s.core || {};
  const rrt = core.rrt || (d.dial ? 'ihd' : 'none');
  if (rrt !== 'none' || d.dial || (s.hdSessions || []).length) return { skip: 'renal replacement' };
  const doses = (s.doses || []).map(x => ({ mg: +x.mg, tinfH: +x.tinf, timeH: toH(x.date, x.time) }));
  const levels = (s.levels || []).map(x => ({ conc: +x.conc, timeH: toH(x.date, x.time) }));
  const scr = (s.scrRows || []).map(x => ({ scr: +x.val, timeH: toH(x.date, x.time) })).filter(x => x.scr > 0 && isFinite(x.timeH));
  if (doses.some(x => !(x.mg > 0 && x.tinfH > 0 && isFinite(x.timeH))) || levels.some(x => !(x.conc > 0 && isFinite(x.timeH)))) return { skip: 'an unreadable dose or level' };
  if (!doses.length) return { skip: 'no dose' };
  // Only intervals matter to the fit: the course is moved so its last event was one hour before now.
  const last = Math.max(...doses.map(x => x.timeH), ...levels.map(x => x.timeH), ...scr.map(x => x.timeH));
  const shift = Date.now() / 3600000 - 1 - last;
  [doses, levels, scr].forEach(a => a.forEach(x => { x.timeH += shift; }));
  doses.sort((a, b) => a.timeH - b.timeH); levels.sort((a, b) => a.timeH - b.timeH); scr.sort((a, b) => a.timeH - b.timeH);
  const pick = (k) => String(core[k] != null && core[k] !== '' ? core[k] : d[k] != null ? d[k] : '');
  return { model: ['buelga', 'goti', 'hughes'].includes(s.model) ? s.model : 'buelga', sex: core.sex || d.sex || null,
    vals: { 'b-age': pick('age'), 'b-tbw': pick('tbw'), 'b-height': pick('height'), 'b-scr': pick('scr'), 'b-auc-target': String((s.target || {}).auc || 450), 'b-mic': String((s.target || {}).mic || 1) },
    doses, levels, scr };
}

// ─── one fit, as runBayesian makes it ───
function fit(inp, levels) {
  const els = {};
  const keep = {}; ['parseBayesCourse', 'showFormErrors', 'beginFormRun', 'readSerialScrChecked', 'setTimeout', 'announceResult'].forEach(n => { keep[n] = sb[n]; });
  const prevDoc = sb.document;
  sb.document = { getElementById: (id) => els[id] || (els[id] = makeEl(id, inp.vals)), querySelector: () => null, querySelectorAll: () => [], createElement: () => makeEl('_') };
  vm.runInContext(`bState.sex = ${JSON.stringify(inp.sex)}; bState.model = ${JSON.stringify(inp.model)}; bState.dial = false; bState.result = null; bState.firstDoseAtH = null;`, sb);
  sb.beginFormRun = () => {}; sb.setTimeout = () => 0; sb.announceResult = () => {};
  sb.readSerialScrChecked = () => ({ errors: [], readings: inp.scr.map(x => Object.assign({ label: '' }, x)) });
  sb.parseBayesCourse = () => ({ doses: inp.doses.map((x, i) => Object.assign({ row: String(i + 1) }, x)), levels: levels.map((x, i) => Object.assign({ row: String(i + 1), label: 'x' }, x)), sessions: [], errors: [] });
  let errs = null; sb.showFormErrors = (s, m) => { errs = [].concat(m); };
  let threw = null;
  try { sb.runBayesian(); } catch (e) { threw = e; }
  const r = vm.runInContext('bState.result', sb);
  Object.assign(sb, keep); sb.document = prevDoc;
  if (errs || threw || !r) return { error: errs ? errs.join(' ') : threw ? threw.message : 'no result' };
  return { r };
}

// ─── run ───
const files = fs.statSync(target).isDirectory()
  ? fs.readdirSync(target).filter(f => f.endsWith('.json')).sort().map(f => path.join(target, f)) : [target];
const rows = [], held = [], refs = [];
files.forEach((f, i) => {
  let file;
  try { file = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { rows.push({ n: i + 1, skip: 'not JSON' }); return; }
  const inp = caseInputs(file);
  if (inp.skip) { rows.push({ n: i + 1, skip: inp.skip }); return; }
  const row = { n: i + 1, model: inp.model, levels: inp.levels.length };
  const all = inp.levels.length ? fit(inp, inp.levels) : null;
  if (all && all.r) {
    // V is the volume at steady state: Vc + Vp on a 2-compartment fit, so a 1-compartment reference compares like with like.
    const g = all.r.goti;
    row.CL = all.r.CL_ind; row.V = g && g.Vc_ind > 0 && g.Vp_ind > 0 ? g.Vc_ind + g.Vp_ind : all.r.V_ind;
    const ref = file.reference;
    if (ref && ref.CL > 0) {
      row.refCL = +ref.CL; row.clErrPct = 100 * (all.r.CL_ind - ref.CL) / ref.CL;
      if (ref.V > 0) { row.refV = +ref.V; row.vErrPct = 100 * (row.V - ref.V) / ref.V; }
      refs.push(row);
    }
  } else if (all) row.error = all.error;
  if (inp.levels.length >= 2) {
    const last = inp.levels[inp.levels.length - 1];
    const part = fit(inp, inp.levels.slice(0, -1));
    if (part.r) {
      const pred = sb.predictFittedAt(part.r, last.timeH);
      row.heldOut = { measured: last.conc, predicted: pred, error: pred - last.conc, relPct: 100 * (pred - last.conc) / last.conc };
      held.push(row.heldOut);
    } else row.heldOutError = part.error;
  }
  rows.push(row);
});

const med = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; };
const summary = held.length ? {
  n: held.length,
  meanError: held.reduce((a, h) => a + h.error, 0) / held.length,
  medianError: med(held.map(h => h.error)),
  medianAbsError: med(held.map(h => Math.abs(h.error))),
  rmse: Math.sqrt(held.reduce((a, h) => a + h.error * h.error, 0) / held.length),
  medianAbsRelPct: med(held.map(h => Math.abs(h.relPct))),
  within20Pct: 100 * held.filter(h => Math.abs(h.relPct) <= 20).length / held.length,
  within30Pct: 100 * held.filter(h => Math.abs(h.relPct) <= 30).length / held.length,
} : null;
const out = { appVersion, cases: files.length, scored: rows.filter(r => !r.skip).length, heldOut: summary,
  reference: refs.length ? { n: refs.length, medianAbsClErrPct: med(refs.map(r => Math.abs(r.clErrPct))) } : null, rows };

if (asJson) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
const f2 = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');
console.log(`Vancomycin calculator v${appVersion}: ${out.cases} case file(s), ${out.scored} scored`);
rows.forEach(r => {
  if (r.skip) { console.log(`  #${r.n}  skipped: ${r.skip}`); return; }
  const parts = [`#${r.n}`, r.model, `${r.levels} level${r.levels === 1 ? '' : 's'}`, `CL ${f2(r.CL)} L/h`, `V ${f2(r.V, 1)} L`];
  if (r.refCL) parts.push(`reference CL ${f2(r.refCL)} (${f2(r.clErrPct, 1)}%)${r.refV ? `, V ${f2(r.refV, 1)} (${f2(r.vErrPct, 1)}%)` : ''}`);
  if (r.heldOut) parts.push(`held-out level ${f2(r.heldOut.measured, 1)} predicted ${f2(r.heldOut.predicted, 1)} (${f2(r.heldOut.relPct, 0)}%)`);
  if (r.error || r.heldOutError) parts.push(`error: ${r.error || r.heldOutError}`);
  console.log('  ' + parts.join(' · '));
});
if (summary) {
  console.log(`\nHeld-out prediction, ${summary.n} case(s): mean error ${f2(summary.meanError)} mg/L, median ${f2(summary.medianError)}, `
    + `median absolute ${f2(summary.medianAbsError)}, RMSE ${f2(summary.rmse)}; median absolute ${f2(summary.medianAbsRelPct, 0)}%; `
    + `within ±20% ${f2(summary.within20Pct, 0)}%, within ±30% ${f2(summary.within30Pct, 0)}%.`);
}
if (out.reference) console.log(`Against the reference fits, ${out.reference.n} case(s): median absolute CL difference ${f2(out.reference.medianAbsClErrPct, 1)}%.`);
