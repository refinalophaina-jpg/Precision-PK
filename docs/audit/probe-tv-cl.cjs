'use strict';
// ════════════════════════════════════════════════════════════════════════
// PROBE — clearance that follows serial creatinine (v4.0.0, D36).
//
// Does the step schedule (the user's ruling U25: each creatinine holds from its draw time until the next) fit an
// acute kidney injury better than v3.23.0's fit, which set one clearance for the whole course from the newest
// creatinine? Fictional patients, simulated from each model's own prior and residual error:
//
//   truth      A creatinine that rises then falls over four days: readings at 06:00 on days 0-4 (t = -2, 22, 46, 70,
//              94 h from the first dose), baseline b, then b·(1 + (F-1)·{0.5, 1, 0.7, 0.35}) with peak F in 1.8-3.0.
//              Clearance follows that creatinine through the model's own population function (getBayesCrCl /
//              getGotiCrCl / getHughesCrCl and *PopPK, the functions the fit uses), times the patient's exp(eta_CL);
//              volumes are the patient's. --truth=linear (default): the creatinine runs in a straight line between
//              draws and holds after the last, so neither fit is exactly right; --truth=step: the step itself (the
//              step fit is then the true model, a sanity check). Concentrations come from a fine-step RK4 integration
//              of the model's ODEs with that time-varying clearance (this file's own, not the app's kernels).
//   course     q12h from t = 0 for nine doses (Buelga and Goti 1 g over 1 h; Hughes 1.5 g over 1.5 h). Levels: a
//              trough at 23.5 h, a level 2 h after the fifth infusion ends, a trough at 71.5 h, and the held-out trough
//              at 95.5 h (after the day-4 creatinine). Each measured as truth x (1 + sigma_prop e1) + sigma_add e2,
//              the model's published residual error (a draw at or below 0.1 mg/L is redrawn).
//   fits       The shipped mapFit and objective (burtonObjective / burtonObj3D / burtonObj3D_hughes), as runBayesian
//              calls them, at the population value of the most recent creatinine:
//                step     with clScheduleFor(model, readings) (v4.0.0)
//                newest   with no schedule (v3.23.0: the newest creatinine for the whole course)
//   scores     held-out   fit the first three levels, predict the fourth; error against the measured level and against
//                         the noise-free truth (mg/L).
//              CL now     fit all four; (CL_ind - true clearance now) / true clearance now, where "now" is after the
//                         day-4 creatinine (%).
//              Paired: the same patients, levels and noise for both fits.
//
// Seeded (an LCG), so the figures repeat. Usage:
//   node docs/audit/probe-tv-cl.cjs [n=200] [models=buelga,goti,hughes] [--truth=linear|step] [--seed=20261201]
// Fictional patients only. Reads index.html; changes nothing.
// ════════════════════════════════════════════════════════════════════════
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const C = require(path.join(ROOT, 'harness_constants.cjs')).extract();

// The engine, with a form the population functions read (b-age, b-tbw, b-height, b-scr) and bState.sex.
let FORM = {};
const el = (id) => ({ id, value: FORM[id] != null ? String(FORM[id]) : '', textContent: '', innerHTML: '', style: { display: '' }, checked: false,
  classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, querySelectorAll: () => [], querySelector: () => null,
  getAttribute: () => null, setAttribute() {}, addEventListener() {}, appendChild() {}, removeChild() {} });
const sb = { document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], createElement: () => el('_') },
  window: {}, alert() {}, requestAnimationFrame() {}, console, Math, parseFloat, parseInt, isNaN, isFinite, NaN, Infinity,
  Object, Array, String, Number, Boolean, Function, Date, Error, TypeError, JSON, RegExp,
  bState: { sex: 'M', model: 'buelga', dial: false, result: null, tinkCompare: [] } };
sb.window = sb;
vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], sb);
const E = sb;
const APP_VERSION = vm.runInContext('APP_VERSION', sb);

const args = process.argv.slice(2);
const N = +(args.find(a => /^\d+$/.test(a)) || 200);
const MODELS = (args.find(a => /^[a-z,]+$/.test(a)) || 'buelga,goti,hughes').split(',');
const opt = (k, d) => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const TRUTH = opt('truth', 'linear');
if (!['linear', 'step'].includes(TRUTH)) throw new Error('--truth must be linear or step');
const SEED = +opt('seed', 20261201);

let seed = SEED;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.max(seed / 0x7fffffff, 1e-12); };
const randn = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const uni = (a, b) => a + (b - a) * rnd();

const READ_H = [-2, 22, 46, 70, 94];
const SHAPE = [0, 0.5, 1, 0.7, 0.35];          // fraction of the rise (F - 1) at each draw
const LEVEL_H = [23.5, 51, 71.5, 95.5];          // the last is held out

// Each model's population function at one creatinine (the app's own), its prior and its residual error.
const MODEL = {
  buelga: {
    pop: (scr, p) => { const b = E.buelgaPopPK(E.getBayesCrCl(scr), p.tbw); return { CL: b.CL_pop, V: b.V_pop }; },
    omega: [C.OMEGA2_CL_BUELGA, C.OMEGA2_V_BUELGA], sigma: [C.SIGMA_PROP_BUELGA, C.SIGMA_ADD_BUELGA], dose: [1000, 1],
  },
  goti: {
    pop: (scr, p) => { const g = E.gotiPopPK(E.getGotiCrCl(scr), p.tbw, false); return { CL: g.TVCL, Vc: g.TVVc, Vp: g.TVVp, Q: g.Q }; },
    omega: [C.OMEGA2_CL_GOTI, C.OMEGA2_VC_GOTI, C.OMEGA2_VP_GOTI], sigma: [C.SIGMA_PROP_GOTI, C.SIGMA_ADD_GOTI], dose: [1000, 1],
  },
  hughes: {
    pop: (scr, p) => { const h = E.hughesPopPK(E.getHughesCrCl(scr), p.ffm); return { CL: h.TVCL, Vc: h.TVVc, Vp: h.TVVp, Q: h.TVQ }; },
    omega: [C.OMEGA2_CL_HUGHES, C.OMEGA2_VC_HUGHES, C.OMEGA2_VP_HUGHES], sigma: [C.SIGMA_PROP_HUGHES, C.SIGMA_ADD_HUGHES], dose: [1500, 1.5],
  },
};

function patient(model) {
  const sex = rnd() < 0.5 ? 'M' : 'F', ht = uni(155, 188), age = Math.round(uni(35, 80));
  const tbw = model === 'hughes' ? uni(40, 55) * (ht / 100) ** 2 : uni(55, 100);
  const base = uni(0.7, 1.2), F = uni(1.8, 3.0);
  const scr = SHAPE.map(f => +(base * (1 + (F - 1) * f)).toFixed(2));
  return { sex, ht, age, tbw, ffm: E.computeFFM(tbw, ht, sex), scr };
}
function setForm(p) {
  FORM = { 'b-age': p.age, 'b-tbw': p.tbw, 'b-height': p.ht, 'b-scr': p.scr[p.scr.length - 1] };
  vm.runInContext(`bState.sex = ${JSON.stringify(p.sex)};`, sb);
}
// The truth's creatinine at t: linear between draws (or the step), held before the first and after the last.
function scrAt(p, t) {
  if (t <= READ_H[0]) return p.scr[0];
  for (let i = 1; i < READ_H.length; i++) {
    if (t < READ_H[i]) return TRUTH === 'step' ? p.scr[i - 1] : p.scr[i - 1] + (p.scr[i] - p.scr[i - 1]) * (t - READ_H[i - 1]) / (READ_H[i] - READ_H[i - 1]);
  }
  return p.scr[p.scr.length - 1];
}

// The truth's concentrations at the level times: fine-step RK4 of the model's ODEs, clearance read at every stage.
function simulate(model, p, eta, doses) {
  const M = MODEL[model], two = model !== 'buelga';
  const pop0 = M.pop(p.scr[0], p);
  const Vc = (two ? pop0.Vc : pop0.V) * Math.exp(eta[1]);
  const Vp = two ? pop0.Vp * Math.exp(eta[2]) : 1, Q = two ? pop0.Q : 0;
  const clAt = (t) => M.pop(scrAt(p, t), p).CL * Math.exp(eta[0]);
  const rAt = (t) => doses.reduce((a, d) => a + (d.timeH < t && t < d.timeH + d.tinfH ? d.mg / d.tinfH : 0), 0);
  const cuts = new Set([0]);
  doses.forEach(d => { cuts.add(d.timeH); cuts.add(d.timeH + d.tinfH); });
  READ_H.forEach(h => { if (h > 0) cuts.add(h); });
  LEVEL_H.forEach(h => cuts.add(h));
  const pts = [...cuts].filter(t => t >= 0 && t <= LEVEL_H[LEVEL_H.length - 1]).sort((a, b) => a - b);
  const out = {};
  let a1 = 0, a2 = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const lo = pts[i], hi = pts[i + 1], R = rAt((lo + hi) / 2), n = Math.max(1, Math.ceil((hi - lo) / 0.02)), h = (hi - lo) / n;
    const f = (t, x1, x2) => { const k10 = clAt(t) / Vc;
      return two ? [R - (k10 + Q / Vc) * x1 + (Q / Vp) * x2, (Q / Vc) * x1 - (Q / Vp) * x2] : [R - k10 * x1, 0]; };
    for (let j = 0; j < n; j++) {
      const t = lo + j * h;
      const [p1, p2] = f(t, a1, a2), [q1, q2] = f(t + h / 2, a1 + h / 2 * p1, a2 + h / 2 * p2);
      const [r1, r2] = f(t + h / 2, a1 + h / 2 * q1, a2 + h / 2 * q2), [s1, s2] = f(t + h, a1 + h * r1, a2 + h * r2);
      a1 += h / 6 * (p1 + 2 * q1 + 2 * r1 + s1); a2 += h / 6 * (p2 + 2 * q2 + 2 * r2 + s2);
    }
    if (LEVEL_H.includes(hi)) out[hi] = a1 / Vc;
  }
  return { conc: LEVEL_H.map(h => out[h]), clNow: clAt(LEVEL_H[LEVEL_H.length - 1]) };
}

// One MAP fit, as runBayesian makes it, at the population value of the most recent creatinine.
function fit(model, p, doses, levels, sched) {
  const M = MODEL[model], pk = M.pop(p.scr[p.scr.length - 1], p);
  if (model === 'buelga') {
    const mf = E.mapFit((a, b) => E.burtonObjective(a, b, pk.CL, pk.V, doses, levels, sched), 2, C.OMEGA2_CL_BUELGA, C.OMEGA2_V_BUELGA, 300);
    const CL = pk.CL * Math.exp(mf.eta[0]), V = pk.V * Math.exp(mf.eta[1]);
    return { CL, at: (t) => E.predictConc1compSched(doses, t, CL / V, V, sched) };
  }
  const obj = model === 'goti'
    ? (a, b, c) => E.burtonObj3D(a, b, c, pk.CL, pk.Vc, pk.Vp, doses, levels, sched)
    : (a, b, c) => E.burtonObj3D_hughes(a, b, c, pk.CL, pk.Vc, pk.Vp, pk.Q, doses, levels, sched);
  const mf = E.mapFit(obj, 3, M.omega[0], M.omega[1], 400, M.omega[2]);
  const CL = pk.CL * Math.exp(mf.eta[0]), Vc = pk.Vc * Math.exp(mf.eta[1]), Vp = pk.Vp * Math.exp(mf.eta[2]);
  return { CL, at: (t) => E.predictConc2compSched(doses, t, CL / Vc, pk.Q / Vc, pk.Q / Vp, Vc, sched) };
}

const med = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const rmse = (a) => Math.sqrt(mean(a.map(x => x * x)));

const rows = [];
const t0 = Date.now();
for (const model of MODELS) {
  const M = MODEL[model];
  seed = SEED + MODELS.indexOf(model) * 7919;
  const S = { step: { ho: [], hoT: [], cl: [] }, newest: { ho: [], hoT: [], cl: [] } };
  let stepBetterHo = 0, stepBetterCl = 0, schedNull = 0;
  for (let i = 0; i < N; i++) {
    const p = patient(model);
    setForm(p);
    const eta = M.omega.map(w => Math.sqrt(w) * randn());
    const doses = Array.from({ length: 9 }, (_, k) => ({ mg: M.dose[0], tinfH: M.dose[1], timeH: 12 * k }));
    const truth = simulate(model, p, eta, doses);
    const meas = truth.conc.map(c => { let y; do { y = c * (1 + M.sigma[0] * randn()) + M.sigma[1] * randn(); } while (!(y > 0.1)); return y; });
    const levels = LEVEL_H.map((h, k) => ({ timeH: h, conc: meas[k] }));
    const readings = READ_H.map((h, k) => ({ scr: p.scr[k], timeH: h, label: null }));
    const sched = E.clScheduleFor(model, readings, { tbw: p.tbw, ffm: p.ffm, dial: false });
    if (!sched) { schedNull++; }
    const res = {};
    for (const [k, sc] of [['step', sched], ['newest', null]]) {
      const part = fit(model, p, doses, levels.slice(0, 3), sc), full = fit(model, p, doses, levels, sc);
      const pred = part.at(LEVEL_H[3]);
      res[k] = { ho: pred - meas[3], hoT: pred - truth.conc[3], cl: 100 * (full.CL - truth.clNow) / truth.clNow };
      S[k].ho.push(res[k].ho); S[k].hoT.push(res[k].hoT); S[k].cl.push(res[k].cl);
    }
    if (Math.abs(res.step.hoT) < Math.abs(res.newest.hoT)) stepBetterHo++;
    if (Math.abs(res.step.cl) < Math.abs(res.newest.cl)) stepBetterCl++;
  }
  for (const k of ['step', 'newest']) {
    const s = S[k];
    rows.push({ model, fit: k, n: N,
      hoMedAbs: med(s.ho.map(Math.abs)), hoRmse: rmse(s.ho), hoBias: mean(s.ho),
      hoTMedAbs: med(s.hoT.map(Math.abs)), hoTRmse: rmse(s.hoT),
      clMedAbs: med(s.cl.map(Math.abs)), clBias: mean(s.cl), clP90: pct(s.cl.map(Math.abs), 0.9),
      better: k === 'step' ? { ho: 100 * stepBetterHo / N, cl: 100 * stepBetterCl / N } : null, schedNull });
  }
}

const f = (x, d = 2) => x.toFixed(d);
console.log(`Clearance that follows serial creatinine — v${APP_VERSION}, truth: ${TRUTH} creatinine, n = ${N} per model, seed ${SEED}`);
console.log('Held-out = the fourth level predicted from a fit of the first three (mg/L); CL now = the fit on all four against');
console.log('the true clearance after the last creatinine (%). "vs measured" includes the residual error; "vs truth" does not.\n');
console.log('model   fit     | held-out vs measured          | held-out vs truth  | CL now error (%)            | step closer');
console.log('                | med|e|   RMSE    bias          | med|e|   RMSE      | med|e|   bias     p90|e|      | held-out  CL now');
for (const r of rows) {
  console.log(`${r.model.padEnd(7)} ${r.fit.padEnd(7)} | ${f(r.hoMedAbs).padStart(6)}  ${f(r.hoRmse).padStart(6)}  ${f(r.hoBias).padStart(6)}        | ${f(r.hoTMedAbs).padStart(6)}  ${f(r.hoTRmse).padStart(6)}    | ${f(r.clMedAbs, 1).padStart(6)}  ${f(r.clBias, 1).padStart(6)}   ${f(r.clP90, 1).padStart(6)}      | ${r.better ? `${f(r.better.ho, 0).padStart(4)}%     ${f(r.better.cl, 0).padStart(4)}%` : ''}`);
}
const nulls = rows.filter(r => r.fit === 'step' && r.schedNull);
if (nulls.length) console.log(`\n(no schedule, so the two fits coincide, for ${nulls.map(r => `${r.schedNull} ${r.model}`).join(', ')} patient(s))`);
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s`);
