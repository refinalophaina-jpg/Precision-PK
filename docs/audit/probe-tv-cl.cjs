'use strict';
// ════════════════════════════════════════════════════════════════════════
// PROBE — clearance that follows serial creatinine (v4.0.0, D36).
//
// How well does each way of letting clearance follow serial creatinine fit an acute kidney injury? Fictional
// patients, simulated from each model's own prior and residual error (Buelga, Goti, Hughes):
//
//   creatinine  Readings at 06:00 on days 0-4 (t = -2, 22, 46, 70, 94 h from the first dose): baseline b, then
//               b·(1 + (F-1)·{0.5, 1, 0.7, 0.35}) with the peak F in 1.8-3.0. It rises, then falls.
//   truth       Clearance through the model's own population function (getBayesCrCl / getGotiCrCl / getHughesCrCl and
//               *PopPK, the functions the fit uses) times the patient's exp(eta_CL); volumes are the patient's.
//                 linear  clearance follows the creatinine in a straight line between draws (held before the first
//                         and after the last), so no arm is exactly right;
//                 step    clearance follows the step itself (the step arm is then the true model: a sanity check);
//                 lead    clearance leads creatinine by 24 h (the linear creatinine curve shifted 24 h earlier), as true
//                         filtration does in real AKI, where creatinine lags it.
//               Concentrations come from this file's own fine-step RK4 of the model's ODEs (not the app's kernels).
//   course      q12h from t = 0 for nine doses (Buelga and Goti 1 g over 1 h; Hughes 1.5 g over 1.5 h). Measured
//               levels: a trough at 23.5 h, a level 2 h after the fifth infusion ends, a trough at 71.5 h, and a
//               trough at 95.5 h; each the truth x (1 + sigma_prop e1) + sigma_add e2 (the model's published residual
//               error; a draw at or below 0.1 mg/L is redrawn).
//   arms        The shipped mapFit at the population value of the most recent creatinine. Each draw's multiplier is
//               m = CLpop(reading) / CLpop(most recent) through the model's own population function, built here for every
//               model (the app builds it for Buelga and Hughes only, R119). Then:
//                 step    each reading holds from its draw time until the next (the user's ruling U25; built here);
//                 interp  the same multipliers, linear between consecutive draws, the first held back before the
//                         first draw and the last held forward after the newest, as a step schedule sub-stepped at
//                         0.25 h (each sub-step at its midpoint's multiplier); built here, and for speed its objective
//                         is evaluated by this file's own one-pass copy of the app's kernel and Burton objective,
//                         checked at start-up against the app's own (agreement printed; the run stops above 1e-9);
//                 app     the app's own schedule, clScheduleFor (v4.0.0 with ruling R119: interpolated for Buelga and
//                         Hughes, none for Goti), fitted with the app's own objectives: it should reproduce interp for
//                         Buelga and Hughes and newest for Goti;
//                 newest  no schedule (v3.23.0: the newest creatinine for the whole course).
//               Fitted predictions are read with the app's own kernel.
//   scores      held-out A  fit the first three levels, predict the trough at 95.5 h (just after the day-4 draw);
//               held-out B  from the same fit, the concentration at 82 h (12 h after the day-3 draw, mid-interval);
//                           both against the noise-free truth (mg/L);
//               CL now      fit all four measured levels; (CL_ind - true clearance at 95.5 h) / true clearance (%).
//               Paired: the same patients, levels and noise for every arm, and the same patients under every truth.
//
// Seeded (an LCG), so the figures repeat. Usage:
//   node docs/audit/probe-tv-cl.cjs [n=400] [models=buelga,goti,hughes] [--truth=linear,step,lead]
//                                    [--seed=20261201,31415] [--arms=step,interp,app,newest]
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
const N = +(args.find(a => /^\d+$/.test(a)) || 400);
const MODELS = (args.find(a => /^[a-z,]+$/.test(a)) || 'buelga,goti,hughes').split(',');
const opt = (k, d) => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const TRUTHS = opt('truth', 'linear,step,lead').split(',');
TRUTHS.forEach(t => { if (!['linear', 'step', 'lead'].includes(t)) throw new Error('--truth takes linear, step, lead'); });
const SEEDS = opt('seed', '20261201,31415').split(',').map(Number);
const ARMS = opt('arms', 'step,interp,app,newest').split(',');
ARMS.forEach(a => { if (!['step', 'interp', 'app', 'newest'].includes(a)) throw new Error('--arms takes step, interp, app, newest'); });
const INTERP_STEP_H = 0.25;     // the interp arm's sub-step
const LEAD_H = 24;              // the lead truth: clearance runs this far ahead of creatinine

let seed = 0;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.max(seed / 0x7fffffff, 1e-12); };
const randn = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const uni = (a, b) => a + (b - a) * rnd();

const READ_H = [-2, 22, 46, 70, 94];
const SHAPE = [0, 0.5, 1, 0.7, 0.35];          // fraction of the rise (F - 1) at each draw
const LEVEL_H = [23.5, 51, 71.5, 95.5];          // measured; the fit for held-out uses the first three
const HOLD_A = 95.5, HOLD_B = 82;                // held-out points: just after the day-4 draw; 12 h after the day-3 draw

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
// The creatinine that drives the truth's clearance at t: linear between draws (or the step), held before the first and
// after the last; the lead truth reads the linear curve LEAD_H ahead.
function scrAt(p, t, truth) {
  if (truth === 'lead') t += LEAD_H;
  if (t <= READ_H[0]) return p.scr[0];
  for (let i = 1; i < READ_H.length; i++) {
    if (t < READ_H[i]) return truth === 'step' ? p.scr[i - 1] : p.scr[i - 1] + (p.scr[i] - p.scr[i - 1]) * (t - READ_H[i - 1]) / (READ_H[i] - READ_H[i - 1]);
  }
  return p.scr[p.scr.length - 1];
}

// The truth's concentrations at the measured and held-out times: fine-step RK4, clearance read at every stage.
function simulate(model, p, eta, doses, truth) {
  const M = MODEL[model], two = model !== 'buelga';
  const pop0 = M.pop(p.scr[0], p);
  const Vc = (two ? pop0.Vc : pop0.V) * Math.exp(eta[1]);
  const Vp = two ? pop0.Vp * Math.exp(eta[2]) : 1, Q = two ? pop0.Q : 0;
  const clAt = (t) => M.pop(scrAt(p, t, truth), p).CL * Math.exp(eta[0]);
  const rAt = (t) => doses.reduce((a, d) => a + (d.timeH < t && t < d.timeH + d.tinfH ? d.mg / d.tinfH : 0), 0);
  const want = LEVEL_H.concat([HOLD_B]);
  const cuts = new Set([0]);
  doses.forEach(d => { cuts.add(d.timeH); cuts.add(d.timeH + d.tinfH); });
  READ_H.forEach(h => { if (h > 0) cuts.add(h); if (h - LEAD_H > 0) cuts.add(h - LEAD_H); });
  want.forEach(h => cuts.add(h));
  const pts = [...cuts].filter(t => t >= 0 && t <= Math.max(...want)).sort((a, b) => a - b);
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
    if (want.includes(hi)) out[hi] = a1 / Vc;
  }
  return { conc: LEVEL_H.map(h => out[h]), holdA: out[HOLD_A], holdB: out[HOLD_B], clNow: clAt(HOLD_A) };
}

// ── Each draw's multiplier through the model's own population function, or null when they are all 1 (one clearance).
function drawsOf(model, p) {
  const M = MODEL[model], ref = M.pop(p.scr[p.scr.length - 1], p).CL;
  const d = READ_H.map((h, k) => ({ drawnH: h, m: M.pop(p.scr[k], p).CL / ref }));
  return d.every(x => Math.abs(x.m - 1) <= 1e-9) ? null : d;
}
// The step arm (U25): each draw holds from its draw time; the first back to the start.
function stepSchedule(draws) {
  return draws ? draws.map((d, i) => ({ fromH: i === 0 ? -Infinity : d.drawnH, m: d.m, drawnH: d.drawnH })) : null;
}
// ── The interp arm's schedule: the step schedule's multipliers, linear between consecutive draws, as a step schedule
// sub-stepped at INTERP_STEP_H (each sub-step at its midpoint). The first holds back, the newest (m = 1) holds forward.
function interpSchedule(step) {
  if (!step) return null;
  const out = [{ fromH: -Infinity, m: step[0].m }];
  for (let i = 0; i + 1 < step.length; i++) {
    const a = step[i].drawnH, b = step[i + 1].drawnH, n = Math.max(1, Math.ceil((b - a) / INTERP_STEP_H)), h = (b - a) / n;
    for (let j = 0; j < n; j++) out.push({ fromH: a + j * h, m: step[i].m + (step[i + 1].m - step[i].m) * (j + 0.5) / n });
  }
  out.push({ fromH: step[step.length - 1].drawnH, m: 1 });
  return out;
}

// ── A one-pass copy of the app's piecewise kernel (predictConc1compSched / predictConc2compSched) and Burton objectives,
// for the interp arm's objective only: the pieces of the course (dose starts and ends, schedule changes, the times read)
// are built once per fit, so an objective evaluation is one walk instead of one walk per level over ~400 pieces.
function skeleton(doses, sched, times) {
  const ev = [];
  let start = Infinity;
  doses.forEach(d => { const r0 = d.mg / d.tinfH; ev.push({ t: d.timeH, dR: r0, dn: 1 }, { t: d.timeH + d.tinfH, dR: -r0, dn: -1 }); start = Math.min(start, d.timeH); });
  const tEnd = Math.max(...times);
  sched.forEach((s, i) => { if (i > 0 && s.fromH > start && s.fromH < tEnd) ev.push({ t: s.fromH, dR: 0, dn: 0 }); });
  times.forEach((t, k) => ev.push({ t, dR: 0, dn: 0, rec: k }));
  ev.sort((a, b) => a.t - b.t);
  const mAt = (t) => { let m = sched[0].m; for (let i = 1; i < sched.length && sched[i].fromH <= t; i++) m = sched[i].m; return m; };
  const pcs = [];
  let R = 0, n = 0, a = start;
  for (const e of ev) {
    if (e.t > tEnd) break;
    if (e.t > a) { pcs.push({ dt: e.t - a, R: n > 0 ? R : 0, m: mAt(a) }); a = e.t; }
    if (e.rec != null) pcs.push({ rec: e.rec });
    R += e.dR; n += e.dn;
  }
  return { pcs, n: times.length };
}
function runSkeleton(sk, k10, k12, k21, V, two) {
  const out = new Array(sk.n).fill(0);
  let a1 = 0, a2 = 0, C1 = 0;
  for (const p of sk.pcs) {
    if (p.rec != null) { out[p.rec] = Math.max(0, two ? a1 / V : C1); continue; }
    if (!two) { const k = k10 * p.m, e = Math.exp(-k * p.dt); C1 = C1 * e + (p.R / (k * V)) * (1 - e); continue; }
    const q = k10 * p.m;
    const s = q + k12 + k21, disc = Math.sqrt((q + k12 - k21) * (q + k12 - k21) + 4 * k12 * k21);
    const al = 0.5 * (s + disc), be = q * k21 / al;
    const e1 = Math.exp(-al * p.dt), e2 = Math.exp(-be * p.dt), den = be - al, g = (e1 - e2) / den;
    const x1 = p.R > 0 ? p.R / q : 0, x2 = x1 * k12 / k21, y1 = a1 - x1, y2 = a2 - x2;
    a1 = x1 + ((e1 * (be - q - k12) - e2 * (al - q - k12)) / den) * y1 + k21 * g * y2;
    a2 = x2 + k12 * g * y1 + ((e1 * (be - k21) - e2 * (al - k21)) / den) * y2;
  }
  return out;
}
// Burton objective on a skeleton of the levels' times (as burtonObjective / burtonObj3D / burtonObj3D_hughes).
function fastObjective(model, pk, sk, levels) {
  const M = MODEL[model], two = model !== 'buelga', [sp, sa] = M.sigma;
  return (...eta) => {
    const CL = pk.CL * Math.exp(eta[0]);
    let prior = eta[0] * eta[0] / M.omega[0] + eta[1] * eta[1] / M.omega[1], c;
    if (two) {
      const Vc = pk.Vc * Math.exp(eta[1]), Vp = pk.Vp * Math.exp(eta[2]);
      prior += eta[2] * eta[2] / M.omega[2];
      c = runSkeleton(sk, CL / Vc, pk.Q / Vc, pk.Q / Vp, Vc, true);
    } else { const V = pk.V * Math.exp(eta[1]); c = runSkeleton(sk, CL / V, 0, 0, V, false); }
    let lik = 0;
    levels.forEach((lv, k) => {
      const se2 = two ? (sp * c[k]) ** 2 + sa * sa : Math.pow(sp * Math.max(c[k], 0.5), 2) + sa * sa;
      lik += (c[k] - lv.conc) ** 2 / se2;
    });
    return prior + lik;
  };
}

// One MAP fit, as runBayesian makes it, at the population value of the most recent creatinine; predicts `times`.
function fit(model, p, doses, levels, arm, sched, times) {
  const M = MODEL[model], pk = M.pop(p.scr[p.scr.length - 1], p), two = model !== 'buelga';
  const iters = two ? 400 : 300;
  let fn;
  if (arm === 'interp' && sched) fn = fastObjective(model, pk, skeleton(doses, sched, levels.map(l => l.timeH)), levels);
  else if (!two) fn = (a, b) => E.burtonObjective(a, b, pk.CL, pk.V, doses, levels, sched);
  else if (model === 'goti') fn = (a, b, c) => E.burtonObj3D(a, b, c, pk.CL, pk.Vc, pk.Vp, doses, levels, sched);
  else fn = (a, b, c) => E.burtonObj3D_hughes(a, b, c, pk.CL, pk.Vc, pk.Vp, pk.Q, doses, levels, sched);
  const mf = two ? E.mapFit(fn, 3, M.omega[0], M.omega[1], iters, M.omega[2]) : E.mapFit(fn, 2, M.omega[0], M.omega[1], iters);
  const CL = pk.CL * Math.exp(mf.eta[0]);
  const at = two
    ? (() => { const Vc = pk.Vc * Math.exp(mf.eta[1]), Vp = pk.Vp * Math.exp(mf.eta[2]); return (t) => E.predictConc2compSched(doses, t, CL / Vc, pk.Q / Vc, pk.Q / Vp, Vc, sched); })()
    : (() => { const V = pk.V * Math.exp(mf.eta[1]); return (t) => E.predictConc1compSched(doses, t, CL / V, V, sched); })();
  return { CL, pred: times.map(at) };
}

// ── Start-up check: the interp arm's one-pass kernel and objective against the app's own functions ──
(function check() {
  let worst = 0;
  for (const model of ['buelga', 'goti', 'hughes']) {
    seed = 777;
    const p = patient(model); setForm(p);
    const M = MODEL[model], two = model !== 'buelga';
    const doses = Array.from({ length: 9 }, (_, k) => ({ mg: M.dose[0], tinfH: M.dose[1], timeH: 12 * k }));
    const step = stepSchedule(drawsOf(model, p));
    const sch = interpSchedule(step), times = LEVEL_H.concat([HOLD_B]), sk = skeleton(doses, sch, times);
    const pk = M.pop(p.scr[4], p), levels = LEVEL_H.map(h => ({ timeH: h, conc: 15 }));
    const obj = fastObjective(model, pk, skeleton(doses, sch, LEVEL_H), levels);
    for (const eta of [[0, 0, 0], [0.3, -0.2, 0.4], [-0.5, 0.25, -0.3]]) {
      const CL = pk.CL * Math.exp(eta[0]);
      let mine, app, oApp;
      const oMine = obj(...eta.slice(0, two ? 3 : 2));
      if (two) {
        const Vc = pk.Vc * Math.exp(eta[1]), Vp = pk.Vp * Math.exp(eta[2]);
        mine = runSkeleton(sk, CL / Vc, pk.Q / Vc, pk.Q / Vp, Vc, true);
        app = times.map(t => E.predictConc2compSched(doses, t, CL / Vc, pk.Q / Vc, pk.Q / Vp, Vc, sch));
        oApp = model === 'goti' ? E.burtonObj3D(eta[0], eta[1], eta[2], pk.CL, pk.Vc, pk.Vp, doses, levels, sch)
          : E.burtonObj3D_hughes(eta[0], eta[1], eta[2], pk.CL, pk.Vc, pk.Vp, pk.Q, doses, levels, sch);
      } else {
        const V = pk.V * Math.exp(eta[1]);
        mine = runSkeleton(sk, CL / V, 0, 0, V, false);
        app = times.map(t => E.predictConc1compSched(doses, t, CL / V, V, sch));
        oApp = E.burtonObjective(eta[0], eta[1], pk.CL, pk.V, doses, levels, sch);
      }
      mine.forEach((x, k) => { worst = Math.max(worst, Math.abs(x - app[k]) / app[k]); });
      worst = Math.max(worst, Math.abs(oMine - oApp) / oApp);
    }
  }
  console.log(`interp arm: one-pass kernel and objective against the app's own, worst relative difference ${worst.toExponential(1)}`);
  if (!(worst < 1e-9)) { console.error('interp arm check failed'); process.exit(2); }
})();

const med = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

const t0 = Date.now();
const R = {};   // R[truth][seed][model][arm] = { A, B, clMed, clP90, Abias, clBias }
for (const truth of TRUTHS) for (const sd of SEEDS) for (const model of MODELS) {
  const M = MODEL[model];
  seed = sd + MODELS.indexOf(model) * 7919;   // the same patients under every truth
  const S = {}; ARMS.forEach(a => { S[a] = { A: [], B: [], cl: [] }; });
  for (let i = 0; i < N; i++) {
    const p = patient(model);
    setForm(p);
    const eta = M.omega.map(w => Math.sqrt(w) * randn());
    const doses = Array.from({ length: 9 }, (_, k) => ({ mg: M.dose[0], tinfH: M.dose[1], timeH: 12 * k }));
    const tr = simulate(model, p, eta, doses, truth);
    const meas = tr.conc.map(c => { let y; do { y = c * (1 + M.sigma[0] * randn()) + M.sigma[1] * randn(); } while (!(y > 0.1)); return y; });
    const levels = LEVEL_H.map((h, k) => ({ timeH: h, conc: meas[k] }));
    const step = stepSchedule(drawsOf(model, p));
    const app = E.clScheduleFor(model, READ_H.map((h, k) => ({ scr: p.scr[k], timeH: h, label: null })), { tbw: p.tbw, ffm: p.ffm, dial: false });
    const sched = { step, interp: interpSchedule(step), app, newest: null };
    for (const arm of ARMS) {
      const part = fit(model, p, doses, levels.slice(0, 3), arm, sched[arm], [HOLD_A, HOLD_B]);
      const full = fit(model, p, doses, levels, arm, sched[arm], []);
      S[arm].A.push(part.pred[0] - tr.holdA);
      S[arm].B.push(part.pred[1] - tr.holdB);
      S[arm].cl.push(100 * (full.CL - tr.clNow) / tr.clNow);
    }
  }
  ((R[truth] = R[truth] || {})[sd] = R[truth][sd] || {})[model] = {};
  for (const arm of ARMS) {
    const s = S[arm];
    R[truth][sd][model][arm] = { A: med(s.A.map(Math.abs)), B: med(s.B.map(Math.abs)), clMed: med(s.cl.map(Math.abs)),
      clP90: pct(s.cl.map(Math.abs), 0.9), Abias: mean(s.A), clBias: mean(s.cl) };
  }
}

const f = (x, d) => x.toFixed(d).padStart(6);
const sg = (x, d) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`;
console.log(`\nClearance that follows serial creatinine — v${APP_VERSION}, n = ${N} per model, seeds ${SEEDS.join(' and ')}`);
console.log(`Median |error| against the noise-free truth: held-out A (${HOLD_A} h, just after the day-4 draw) and B (${HOLD_B} h, 12 h after the`);
console.log('day-3 draw), mg/L, from a fit of the first three levels; CL now (%, fit of all four): median |error| and 90th percentile.');
console.log('In brackets: mean signed error of A (mg/L) and of CL now (%).');
for (const truth of TRUTHS) {
  console.log(`\nTruth: ${truth === 'linear' ? 'clearance follows creatinine linearly between draws' : truth === 'step' ? 'clearance follows the step (the step arm is the true model)' : `clearance leads creatinine by ${LEAD_H} h (the linear creatinine curve shifted earlier)`}`);
  console.log(`${'model'.padEnd(7)} ${'arm'.padEnd(7)}` + SEEDS.map(s => ` | seed ${String(s).padEnd(9)}     A      B  CLmed  CLp90  (A bias, CL bias)`).join(''));
  for (const model of MODELS) for (const arm of ARMS) {
    console.log(`${model.padEnd(7)} ${arm.padEnd(7)}` + SEEDS.map(sd => { const x = R[truth][sd][model][arm];
      return ` |                ${f(x.A, 2)} ${f(x.B, 2)} ${f(x.clMed, 1)} ${f(x.clP90, 1)}  (${sg(x.Abias, 2)}, ${sg(x.clBias, 1)})`; }).join(''));
  }
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s`);
