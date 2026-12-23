'use strict';
// ════════════════════════════════════════════════════════════════════════
// MUTATION CHECK — "would the Node suites notice if this line were wrong?"
//
// The 2026-11-13 code review (docs/review/2026-11-13/code-report.md, I3, I4 and
// I5) broke the engine and the profile/state code one line at a time and found
// that many of those breakages passed every Node suite. This script keeps that
// list and re-runs it: for each mutant it applies ONE exact textual change to
// index.html IN MEMORY, runs the Node suites against the changed text, and
// reports whether any suite failed (killed) or all still passed (SURVIVED).
//
// index.html is never written. Each suite is started with this file as a
// `--require` preload; the preload patches fs.readFileSync so that reading the
// repository's index.html (and only that path) returns the mutated text. The
// mutant travels in an environment variable, so no scratch copy exists either.
//
// Each mutant is an exact find string that must occur exactly ONCE in
// index.html, and its replacement. A find string that is missing or ambiguous
// stops the whole run with an error before any suite starts: a refactor that
// moves the code must update the mutant here, never silently drop it.
//
// Before the mutants, the unmutated file is run through the same preload; if
// that baseline fails, every "killed" would be meaningless, so the run stops.
//
// Usage:
//   node docs/audit/mutation.cjs                 run every mutant
//   node docs/audit/mutation.cjs --only I4-01,I5-3
//   node docs/audit/mutation.cjs --list          print the mutants and exit
//   node docs/audit/mutation.cjs --jobs 4        mutants run in parallel (default 4);
//                                                each mutant's suites run in sequence
//   node docs/audit/mutation.cjs --timeout-ms N  per-suite time limit for the mutant runs (default
//                                                300000); the baseline always gets at least the default
// A suite that fails kills the mutant. A suite that runs out of time does NOT: the
// mutant is reported TIMEOUT, which is "not proven", never "killed".
// Exit 0 only when every selected mutant is killed; 1 when any SURVIVED or TIMEOUT;
// 2 on a setup error (no mutants selected, a find string missing or ambiguous, a
// failing baseline, a bad argument).
// Joins the release gate for clinical releases from v3.15.0 (D27).
// ════════════════════════════════════════════════════════════════════════
const fs = require('fs'), path = require('path'), cp = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const APP = path.join(ROOT, 'index.html');
const ENV_KEY = 'AINADARA_MUTANT';

// ─── Preload mode: loaded with `node --require <this file> <suite>` ─────────
if (require.main !== module) {
  const spec = process.env[ENV_KEY];
  if (spec) {
    const m = JSON.parse(spec);
    const target = path.resolve(m.file);
    const realRead = fs.readFileSync;
    let mutated = null;
    const mutate = () => {
      const text = realRead.call(fs, target, 'utf8');
      if (m.find === '' && m.replace === '') return text;                 // the baseline run
      const n = text.split(m.find).length - 1;
      if (n !== 1) throw new Error(`mutation ${m.id}: find string occurs ${n} times`);
      return text.replace(m.find, () => m.replace);
    };
    fs.readFileSync = function (p, opts) {
      let resolved = null;
      try { if (typeof p === 'string') resolved = path.resolve(p); else if (p instanceof URL) resolved = path.resolve(require('url').fileURLToPath(p)); }
      catch (e) { resolved = null; }
      if (resolved === target) {
        if (mutated === null) mutated = mutate();
        const enc = typeof opts === 'string' ? opts : (opts && opts.encoding);
        return enc ? mutated : Buffer.from(mutated, 'utf8');
      }
      return realRead.apply(this, arguments);
    };
  }
  return;
}

// ─── The mutants ───────────────────────────────────────────────────────────
// id: the code report's section and an ordinal. Where the report's mutation is
// described rather than quoted, the change below is the most direct reading of it.
const MUTANTS = [
  // I3 — Hughes variability constants (killed since Task 13's SUITE 45.1; kept as the evidence).
  { id: 'I3-1', what: 'OMEGA2_CL_HUGHES doubled (0.0602 to 0.1204)',
    find: 'const OMEGA2_CL_HUGHES = 0.0602;', replace: 'const OMEGA2_CL_HUGHES = 0.1204;' },
  { id: 'I3-2', what: 'OMEGA2_CL_HUGHES x10 (0.0602 to 0.602)',
    find: 'const OMEGA2_CL_HUGHES = 0.0602;', replace: 'const OMEGA2_CL_HUGHES = 0.602;' },
  { id: 'I3-3', what: 'OMEGA2_VP_HUGHES x0.1 (0.4974 to 0.0497); also I4 row 19',
    find: 'const OMEGA2_VP_HUGHES = 0.4974;', replace: 'const OMEGA2_VP_HUGHES = 0.0497;' },
  { id: 'I3-4', what: 'SIGMA_PROP_HUGHES 0.156 to 0.356; also I4 row 20',
    find: 'const SIGMA_PROP_HUGHES= 0.156;', replace: 'const SIGMA_PROP_HUGHES= 0.356;' },
  { id: 'I3-5', what: 'SIGMA_ADD_HUGHES 1.2 to 3.2',
    find: 'const SIGMA_ADD_HUGHES = 1.2;', replace: 'const SIGMA_ADD_HUGHES = 3.2;' },

  // I4 — engine mutations that survived every Node suite (table rows 1-18; rows 19-20 are I3-3, I3-4).
  { id: 'I4-01', what: 'calcCrCl ignores the manual CrCl override',
    find: '  if (crclOverride.on && crclOverride.value > 0) return crclOverride.value;\n  return calcCrClRaw(age, sex, scr, wtKg, policy);',
    replace: '  return calcCrClRaw(age, sex, scr, wtKg, policy);' },
  { id: 'I4-02', what: 'evalRegimen: the AUC24 > 700 hard reject removed',
    find: 'if (auc24 > AUC24_ABSOLUTE_MAX)  hardFail.push(', replace: 'if (false)  hardFail.push(' },
  { id: 'I4-03', what: 'evalRegimen: danger trough flag moved from >= 20 to > 22',
    find: "if (Ctrough >= TROUGH_HIGH_MGL) flags.push({ level:'danger',", replace: "if (Ctrough > 22) flags.push({ level:'danger'," },
  { id: 'I4-04', what: 'evalRegimen: sub-MIC trough flag removed',
    find: "if (Ctrough < mic) flags.push({ level:'info',", replace: "if (false) flags.push({ level:'info'," },
  { id: 'I4-05', what: 'predictConc1comp: during-infusion concentration computed as end-of-infusion',
    find: 'C += (R0 / (kel * vd)) * (1 - Math.exp(-kel * dt));', replace: 'C += (R0 / (kel * vd)) * (1 - Math.exp(-kel * d.tinfH));' },
  { id: 'I4-06', what: 'applyScrPolicy: Goti SCr floor age > 65 changed to >= 65',
    find: 'scr < GOTI_SCR_FLOOR && age > GOTI_SCR_FLOOR_AGE', replace: 'scr < GOTI_SCR_FLOOR && age >= GOTI_SCR_FLOOR_AGE' },
  { id: 'I4-07', what: 'calcIBW: unknown sex takes the male Devine base',
    find: 'IBW_DEVINE_BASE[sex] : IBW_DEVINE_BASE.F', replace: 'IBW_DEVINE_BASE[sex] : IBW_DEVINE_BASE.M' },
  { id: 'I4-08', what: 'regimenDecision: continue test < changed to <= at the margin',
    // v4.1.0 (D37): anchored on regimenDecision's next line; ciDecision has the same test (R12-5 mutates that one).
    find: "best - cur.dots < CONTINUE_MARGIN_DOTS) return keep('in-range');\n\n  let pool", replace: "best - cur.dots <= CONTINUE_MARGIN_DOTS) return keep('in-range');\n\n  let pool" },
  { id: 'I4-09', what: 'regimenDecision: "keep in-range candidates" filter removed',
    find: '  if (pool.some(c => c.inBand)) pool = pool.filter(c => c.inBand);\n', replace: '\n' },
  { id: 'I4-10', what: 'regimenDecision: danger troughs not set aside in the lattice',
    find: 'const safe = lattice.filter(c => !c.danger);', replace: 'const safe = lattice.filter(c => true);' },
  { id: 'I4-11', what: 'regimenDecision: unsafe current regimen kept when nothing is admissible',
    find: "if (!pool.length) return cur.unsafe ? nearest : keep('no-better');", replace: "if (!pool.length) return keep('no-better');" },
  { id: 'I4-12', what: 'currentRegimenOf: a single charted dose counts as a current regimen',
    find: 'if (!Array.isArray(doses) || doses.length < 2) return null;', replace: 'if (!Array.isArray(doses) || doses.length < 1) return null;' },
  { id: 'I4-13', what: 'regimenDecision: daily-dose tie-break removed from the change sort',
    find: '    || Math.abs(a.tdd - cur.tdd) - Math.abs(b.tdd - cur.tdd)\n', replace: '' },
  { id: 'I4-14', what: 'kdigoStage: the 0.3 mg/dL rise read over 7 days, not 48 h',
    find: 'const b48 = before(KDIGO_ABS_WINDOW_H)', replace: 'const b48 = before(KDIGO_FOLD_WINDOW_H)' },
  { id: 'I4-15', what: 'checkAKI: thresholds 1.5x / 0.3 changed to 2.0x / 0.5',
    find: 'if (stage >= 1 || scrAtLeast(rise, KDIGO_ABS_RISE_MGDL)) {', replace: 'if (stage >= 2 || rise >= 0.5) {' },   // re-anchored v4.7.0 (D44): the fold stage is kdigoFoldStage's
  { id: 'I4-16', what: 'computeGuidelineDose: dose cap 2500 changed to 4000 (retargeted to the named PREFERENCE, Task 21)',
    find: 'const GUIDELINE_DOSE_CAP_MG = 2500;', replace: 'const GUIDELINE_DOSE_CAP_MG = 4000;' },
  // D28 Task 25: pdLoadingDose reads the one cap rule (doseCapOf), so the mutant follows it there, same meaning.
  { id: 'I4-17', what: 'pdLoadingDose: a local maximum above 3,000 raises the Rec 11 cap',
    find: 'const mg = Math.min(HD_LOADING_MAX_MG, localMaxMg > 0 ? localMaxMg : Infinity);',
    replace: 'const mg = localMaxMg > 0 ? localMaxMg : HD_LOADING_MAX_MG;' },
  { id: 'I4-18', what: 'INPUT_LIMITS: SCr minimum 0.1 changed to 0.01',
    find: 'scr:    { min: 0.1,  max: 25,', replace: 'scr:    { min: 0.01,  max: 25,' },

  // I4 — survived phase2d, caught only by engine parity (which a clinical change does not run clean).
  { id: 'I4P-1', what: 'calcAdjBW: factor 0.4 changed to 0.5',
    find: 'return ibw + 0.4 * (tbw - ibw);', replace: 'return ibw + 0.5 * (tbw - ibw);' },
  { id: 'I4P-2', what: 'calcIBW: 2.3 kg/in changed to 2.5',
    find: 'return base + 2.3 * (hIn - 60);', replace: 'return base + 2.5 * (hIn - 60);' },
  { id: 'I4P-3', what: 'AUC24_ABSOLUTE_MAX 700 changed to 800',
    find: 'const AUC24_ABSOLUTE_MAX = 700;', replace: 'const AUC24_ABSOLUTE_MAX = 800;' },
  { id: 'I4P-4', what: 'TROUGH_WARN_MGL 15 changed to 18',
    find: 'const TROUGH_WARN_MGL      = 15;', replace: 'const TROUGH_WARN_MGL      = 18;' },
  { id: 'I4P-5', what: 'rankRegimenCandidates: the non-danger tie filter removed',
    find: 'const nonDanger = tied.filter(r => !(Number.isFinite(r.Ctrough) && r.Ctrough >= TROUGH_HIGH_MGL));',
    replace: 'const nonDanger = tied.filter(r => true);' },
  { id: 'I4P-6a', what: 'computeGuidelineDose: interval threshold CrCl > 90 moved to > 100',
    find: '[[90, 8], [50, 12]', replace: '[[100, 8], [50, 12]' },   // retargeted to GUIDELINE_INTERVAL_BY_CRCL (Task 21)
  { id: 'I4P-6b', what: 'computeGuidelineDose: interval threshold CrCl > 50 moved to > 60',
    find: '[50, 12], [30, 24]', replace: '[60, 12], [30, 24]' },
  { id: 'I4P-6c', what: 'computeGuidelineDose: interval threshold CrCl > 30 moved to > 40',
    find: '[30, 24], [15, 36]', replace: '[40, 24], [15, 36]' },
  { id: 'I4P-6d', what: 'computeGuidelineDose: interval threshold CrCl > 15 moved to > 20',
    find: '[15, 36]];', replace: '[20, 36]];' },

  // I5 — profile and state handling.
  { id: 'I5-1', what: 'loadProfileIntoForm without resetBayesian() (the previous patient\'s rows remain)',
    find: '  resetForm();\n  resetBayesian();\n', replace: '  resetForm();\n' },
  { id: 'I5-2', what: 'deleteProfile filter inverted (deletes every other profile)',
    find: 'persistProfiles(profiles.filter(p => p.id !== id));', replace: 'persistProfiles(profiles.filter(p => p.id === id));' },
  { id: 'I5-3', what: 'snapshotBayesForm: a stale fit saved as fit',
    find: 'fit: fitStale ? null : fit,', replace: 'fit: fit,' },
  { id: 'I5-4', what: 'setCrclOverride: the CrCl override range check removed',
    find: 'crclOverride.value = chk.ok ? chk.value : NaN;', replace: 'crclOverride.value = parseFloat(raw);' },
  { id: 'I5-5', what: 'bayesInputFingerprint reduced to doses.length (a changed amount or time is not stale)',
    find: 'doses: doses.map(d => [d.mg, d.tinfH, +d.timeH.toFixed(4)]),', replace: 'doses: doses.length,' },

  // Task 19 (D27, models review I2): the early-level band must move the decision, and only for the fits it is for.
  { id: 'T19-1', what: 'earlyLevelFractions: the < cut comparison inverted (steady-state levels read as early)',
    find: '.filter(f => isFinite(f) && f < cut);', replace: '.filter(f => isFinite(f) && f >= cut);' },
  { id: 'T19-2', what: 'aucUncertaintyRow: the early flag ignored (every fit reads the steady-state row)',
    find: "const design = early && n > 0 ? 'early' : 'steady';", replace: "const design = 'steady';" },
  { id: 'T19-3', what: 'aucUncertaintyRow: early with no levels (the n > 0 guard removed)',
    find: "const design = early && n > 0 ? 'early' : 'steady';", replace: "const design = early ? 'early' : 'steady';" },
  { id: 'T19-4', what: 'latestLevelEarly: any early level, not the most recent (R47 aggregation undone)',
    find: 'return earlyLevelFractions(ls.filter(l => l.timeH === tLast), doses, t12, model).length > 0;',
    replace: 'return earlyLevelFractions(ls, doses, t12, model).length > 0;' },
  { id: 'T19-5', what: 'regimenDecision ignores its row (always the steady-state row of the same level count)',
    find: 'function regimenDecision(CLind, Vind, targetAUC, goti2comp, micMgL, doses, row, opts) {\n  const o = opts || {};',
    replace: 'function regimenDecision(CLind, Vind, targetAUC, goti2comp, micMgL, doses, row, opts) {\n  row = row && aucUncertaintyRow(row.n, row.key, false);\n  const o = opts || {};' },

  // Task 21c (the user's ruling U5): a Goti fitted-only reading is a caution, not a Hold; each mutant names the test that kills it.
  { id: 'U5-a', what: 'fittedOnlyCaution always false (Goti fitted-only holds again) [45.53, 45.54]',
    find: "return !!(r && r.model === 'goti' && !r.dial);", replace: 'return false;' },
  { id: 'U5-b', what: 'Goti-HD swept into U5 (the !r.dial guard dropped) [45.53]',
    find: "return !!(r && r.model === 'goti' && !r.dial);", replace: "return !!(r && r.model === 'goti');" },
  // U5-c and U5-d retargeted in Task 21d (one mapping, holdBasisOf, since the fix round): same intent, new text. U5-c retargeted
  // again in the R2 final-fix wave (holdBasisOf rewritten for R59): 'both' is no longer its own basis.
  { id: 'U5-c', what: "holdBasisOf: 'both' (a measured level with the fitted) no longer its own Hold basis [45.53, 45.59]",
    find: "  if (f && m) return { basis: 'both', caution: null };   // R59\n", replace: '' },
  { id: 'U5-d', what: 'noSolutionHold: the refusal ignores the carried measured level [45.53]',
    find: 'const b = holdBasisOf(fitted, carried, fittedOnlyCaution(r), firstIntervalLevel(', replace: 'const b = holdBasisOf(fitted, -Infinity, fittedOnlyCaution(r), firstIntervalLevel(' },
  { id: 'U5-e', what: 'Copy summary drops the caution [45.53, 45.54]',
    find: 'if (holdCaution) parts.push(holdCaution);', replace: '' },
  { id: 'U5-f', what: 'the refusal verdict reads holdHeadHTML again (the caution vanishes from the rendered refusal) [45.54]',
    find: '${ciRec ? ciPauseHeadHTML(ciPlan, ciRec) : answerHeadHTML(nsHold)}', replace: '${ciRec ? ciPauseHeadHTML(ciPlan, ciRec) : holdHeadHTML(nsHold)}' },   // v4.1.0: the refusal's head under CI
  { id: 'U5-g', what: 'the Next line and panel ignore the caution [45.53]',
    find: "  } else if (f.caution) {\n    kind = 'caution';", replace: "  } else if (false) {\n    kind = 'caution';" },

  // Task 21d (the user's ruling U6a; R55): a measured basis from a level drawn after the first dose, before the second, is a caution.
  { id: 'U6-a', what: 'firstIntervalLevel always false (first-interval levels hold again) [45.55]',
    find: 'if (!mh || dial) return false;\n  const byTime', replace: 'return false;\n  const byTime' },
  { id: 'U6-b', what: 'Goti-HD swept into U6a (the r.dial guard dropped) [45.55]',
    find: 'if (!mh || dial) return false;\n  const byTime', replace: 'if (!mh) return false;\n  const byTime' },
  { id: 'U6-c', what: 'a second dose already given ignored (a level after it read as first-interval) [45.55]',
    find: 'const secondH = given.length >= 2 ? given[1].timeH : planned.length', replace: 'const secondH = planned.length' },
  { id: 'U6-d', what: "the second dose's time ignored (a level after it, or with none known, still a caution) [45.55]",
    find: 'return Number.isFinite(secondH) && mh.timeH < secondH - 1e-9;', replace: 'return true;' },
  // U6-e and U6-f retargeted in the R2 final-fix wave (holdBasisOf rewritten for ruling R59; same intent for U6-e). U6-f now
  // undoes R59's Goti half (R59 replaced R55's): Goti with the fitted and a first-interval level both at 20 reads a caution again.
  { id: 'U6-e', what: 'holdBasisOf: a first-interval level is a Hold basis again [45.55]',
    find: "if (m) return firstLevel ? { basis: null, caution: 'first-level' } : { basis: 'measured', caution: null };", replace: "if (m) return { basis: 'measured', caution: null };" },
  { id: 'U6-f', what: "R59's Goti half undone: Goti with the fitted plus a first-interval level both at 20 reads a caution again [45.55, 45.59]",
    find: "  if (f && m) return { basis: 'both', caution: null };   // R59", replace: "  if (f && m && !(gotiFitted && firstLevel)) return { basis: 'both', caution: null };" },
  { id: 'U6-g', what: "firstDosePlan: no second-dose time from the answered interval (U6a never applies without a planned row) [45.55]",
    find: 'plannedDoses, answeredTau, r.dial);', replace: 'plannedDoses, NaN, r.dial);' },
  { id: 'U6-h', what: 'the second dose judged on the plan\'s own (projected) interval, not the answered one [45.56]',
    find: 'const answeredTau = r.rec ? (r.rec.noSolution ? NaN : r.rec.tau) : rec.tau;', replace: 'const answeredTau = rec.tau;' },
  // U6-i (R57's fitted-basis clause) is gone with its code: under R59 a fitted-basis Hold never has a carried level at 20 when
  // held, so the clause could not arise; 45.57 now pins the same case as a Hold on both bases that names the level.

  // The R2 final-fix wave: ruling R59, the user's ruling U7, the caution's words by kind (I1), a refusal's caution holds its rows.
  { id: 'R59-a', what: 'R59 undone on every model: the fitted plus a first-interval level both at 20 read as a caution [45.55, 45.59]',
    find: "  if (f && m) return { basis: 'both', caution: null };   // R59", replace: "  if (f && m && !firstLevel) return { basis: 'both', caution: null };" },
  { id: 'U7-a', what: 'U7 undone: the FIRST_INTERVAL_CAUTION_H bound dropped (a late first-interval level is a caution again) [45.60]',
    find: '  if (mh.timeH - given[0].timeH > FIRST_INTERVAL_CAUTION_H + 1e-9) return false;   // U7\n', replace: '' },
  { id: 'I1-a', what: "the Next line and panel word every caution as U5's (the caution's kind ignored) [45.55, 45.61]",
    find: 'const w = holdCautionWords(f.caution, f.cautionRefusal);', replace: "const w = holdCautionWords('fitted', f.cautionRefusal);" },
  { id: 'M-a', what: "a refusal's caution draws its planned rows as given again [45.62]",
    find: 'plan.noSolution ? plan.hold || plan.holdCaution :', replace: 'plan.noSolution ? plan.hold :' },

  // "Tests that cannot fail on what they name" (code report): the mutations that showed it.
  { id: 'CF-1', what: 'fingerprint target and MIC made inert, names left in a comment',
    find: "target: g('b-auc-target'), mic: g('b-mic'),", replace: "target: '', mic: '', // g('b-auc-target') g('b-mic')" },
  { id: 'CF-2', what: 'an unquoted inline handler (onclick=x()) in the body',
    find: '<div id="b-results" style=', replace: '<div id="b-results" onclick=resetForm() style=' },

  // Release 3 (v3.16.0, D28), Task 23: one renal-replacement selector.
  { id: 'R3-23-1', what: 'bState.dial derived from peritoneal dialysis instead of haemodialysis [46.9]',
    find: "bState.dial = (kind === 'ihd');", replace: "bState.dial = (kind === 'pd');" },
  // Task 24 split the CRRT and hybrid refusals (ruling R75: hybrid reads its session rows); the course parse
  // still comes after both, so this mutant now runs the course parse ahead of them.
  { id: 'R3-23-2', what: 'the CRRT and hybrid refusal moved after parseBayesCourse [46.3]',
    find: "  if (rrt === 'crrt') { showBayesRrtRefusal(rrtNoticeHTML(rrt, 'auc')); return; }\n",
    replace: "  parseBayesCourse();\n  if (rrt === 'crrt') { showBayesRrtRefusal(rrtNoticeHTML(rrt, 'auc')); return; }\n" },
  { id: 'R3-23-3', what: "rrtOf drops the legacy demographics.dial branch [46.2]",
    find: "if ((core && core.hd) || (demographics && demographics.dial)) return 'ihd';", replace: "if (core && core.hd) return 'ihd';" },
  // Task 23 review fixes: Important 1 (Review Focus 1) and the controller's ruling R74.
  { id: 'R3-23-4', what: 'an AUC renal-replacement refusal survives a selector change [46.13]',
    find: '  if (kind !== prev) clearBayesRrtRefusal();\n', replace: '' },
  { id: 'R3-23-5', what: 'an AUC renal-replacement refusal survives a tile change [46.13]',
    find: '  if (m !== bayesTile()) clearBayesRrtRefusal();', replace: '' },
  { id: 'R3-23-6', what: 'R74 undone: a legacy profile with both a PD form and an HD flag loads (as PD) [46.14]',
    find: '  if (rrtLegacyConflict(s)) {\n', replace: '  if (false) {\n' },
  // Release 3 Task 24: typed session rows, hybrid sessions to 24 h, the sessions-per-week caution (D28).
  { id: 'R3-24-1', what: 'the sessions-per-week caution fires above four, not three [46.19, 46.20]',
    find: 'const HD_SESSIONS_PER_WEEK_CAUTION = 3;', replace: 'const HD_SESSIONS_PER_WEEK_CAUTION = 4;' },
  { id: 'R3-24-2', what: "the row-type check removed from the session parse parseBayesCourse calls [46.17]",
    find: '    if (type !== want || want !== rrt) {\n', replace: '    if (false) {\n' },   // R104 added the None clause
  { id: 'R3-24-3', what: 'hybrid sessions limited to 12 h [46.15, 46.16]',
    find: "hybridHours: { min: 0.5, max: 24,", replace: "hybridHours: { min: 0.5, max: 12," },
  { id: 'R3-24-4', what: 'sessionsPerWeekMax counts an eight-day window [46.19]',
    find: '    while (days[i] - days[j] >= 7) j++;', replace: '    while (days[i] - days[j] >= 8) j++;' },
  { id: 'R3-24-5', what: 'syncHdSection reads the dialysis flag again, showing sessions on plain Goti under haemodialysis [46.23]',
    find: "(rrt === 'ihd' && bayesTile() === 'gotihd') || rrt === 'hybrid' || hasRows", replace: "(bState && bState.model === 'goti' && bState.dial) || rrt === 'hybrid' || hasRows" },
  { id: 'R3-24-6', what: 'the hybrid refusal reads no session rows [46.24]',
    find: '    const hs = parseBayesSessions(rrt);\n', replace: '    const hs = { sessions: [] };\n' },
  { id: 'R3-24-7', what: 'a saved row without a type loads as the renal replacement in force, not haemodialysis [46.22]',
    find: "x.type == null ? 'ihd' : x.type", replace: "x.type == null ? hdSessionDefaultType() : x.type" },
  // Release 3 Task 25: the CRRT and hybrid guideline references and the local maximum (D28).
  { id: 'R3-25-1', what: 'CRRT maintenance from 10 mg/kg, not 7.5 (Rybak 2020 Rec 16) [46.25, 46.26]',
    find: 'const CRRT_MAINT_MG_PER_KG_MIN = 7.5;', replace: 'const CRRT_MAINT_MG_PER_KG_MIN = 10;' },
  { id: 'R3-25-2', what: 'the cap takes the larger of Rec 11 and the local maximum [46.28, 46.29]',
    find: 'const mg = Math.min(HD_LOADING_MAX_MG, localMaxMg > 0 ? localMaxMg : Infinity);', replace: 'const mg = Math.max(HD_LOADING_MAX_MG, localMaxMg > 0 ? localMaxMg : Infinity);' },
  { id: 'R3-25-3', what: 'the effluent check reversed (inside read as outside) [46.30]',
    find: 'const inside = perKg >= CRRT_EFFLUENT_MIN_ML_KG_H && perKg <= CRRT_EFFLUENT_MAX_ML_KG_H;', replace: 'const inside = !(perKg >= CRRT_EFFLUENT_MIN_ML_KG_H && perKg <= CRRT_EFFLUENT_MAX_ML_KG_H);' },
  { id: 'R3-25-4', what: 'the hybrid "no pre-session target" sentence removed [46.32]',
    find: '      <p class="rrt-ref-line">No pre-session target has been validated for hybrid therapy.</p>\n', replace: '' },
  { id: 'R3-25-5', what: 'the weight limits dropped: a 0 kg weight gives a table (Review Focus 5) [46.31]',
    find: '  if (!Number.isFinite(kg) || kg < INPUT_LIMITS.weight.min || kg > INPUT_LIMITS.weight.max) return null;', replace: '  if (!Number.isFinite(kg)) return null;' },
  { id: 'R3-25-6', what: 'the cap always named as the guideline\'s, never "your setting" (U10) [46.29]',
    find: "return { mg, by: mg < HD_LOADING_MAX_MG ? 'local' : 'guideline' };", replace: "return { mg, by: 'guideline' };" },
  { id: 'R3-25-7', what: 'the CRRT/hybrid Clear leaves vanco.rrt.local in storage [46.34]',
    find: '  try { localStorage.removeItem(RRT_LOCAL_KEY); }', replace: '  try { /* kept */ }' },
  { id: 'R3-25-8', what: 'the PD Clear leaves vanco.pd.local in storage [46.35]',
    find: "  try { localStorage.removeItem('vanco.pd.local'); }", replace: '  try { /* kept */ }' },
  { id: 'R3-25-9', what: 'a blank local maximum silently drops the stored one (R23 undone) [46.34]',
    // retargeted, Task 29 (R84: one reader, readLocalMaxDose / localMaxDoseSaid): the branch that keeps and says so, gone
    find: '  else { said = localMaxDoseSaid(x, r.why, stored); if (stored != null) mg = stored; }', replace: '  else { }' },
  { id: 'R3-25-10', what: 'the session section keeps its haemodialysis copy under hybrid (Task 24 review, must fix) [46.37]',
    find: 'function hdSessionCopy() { return HD_SESSION_COPY[hdSessionDefaultType()]; }', replace: 'function hdSessionCopy() { return HD_SESSION_COPY.ihd; }' },
  { id: 'R3-25-11', what: 'the Trough hybrid mode shows the creatinine and loading-dose blocks again (R73) [46.38]',
    find: '  .panel-left[data-mode="hybrid"] .not-pd { display: none; }\n', replace: '' },
  { id: 'R3-25-12', what: "the AUC reference reads the Trough column's weight [46.36]",
    find: "(document.getElementById(auc ? 'b-tbw' : 'tbw') || {}).value", replace: "(document.getElementById('tbw') || {}).value" },
  // Task 26: one level-interval solver, one goal pick, one peak equation, shared (D28).
  { id: 'R3-26-1', what: 'the goal pick breaks an exact tie to the larger step (the tie rule\'s - 1e-9 sign flipped) [46.41]',
    find: 'dist(r) < dist(b) - 1e-9', replace: 'dist(r) < dist(b) + 1e-9' },
  { id: 'R3-26-2', what: 'the interval solver\'s bisection bounds swapped [46.39, 46.40, 46.44]',
    find: 'let [lo, hi] = PD_K_SEARCH;', replace: 'let [hi, lo] = PD_K_SEARCH;' },
  { id: 'R3-26-3', what: 'the peak equation ignores its cap [46.42, 46.44]',
    find: 'return raw <= 0 ? 0 : Math.min(capMg,', replace: 'return raw <= 0 ? 0 : Math.max(capMg,' },
  // Task 27: a level-based CRRT answer (D28).
  { id: 'R3-27-1', what: 'the circuit-running check removed from the CRRT projection rule (Review Focus 3) [46.51, 46.53]',
    find: 'if (!crrtRunCovering(circuit, coverFrom, draw)) {', replace: 'if (false) {' },
  { id: 'R3-27-2', what: 'an effluent-changed interval is flagged but still used for the rate [46.50]',
    find: 'const excluded = flags.length > 0;', replace: "const excluded = flags.some(f => f !== 'effluent-changed');" },
  { id: 'R3-27-3', what: 'CRRT_NEXT_DRAW_DEFAULT_H 24 → 12 (the default draw time, a PREFERENCE) [46.47]',
    find: 'const CRRT_NEXT_DRAW_DEFAULT_H = 24;', replace: 'const CRRT_NEXT_DRAW_DEFAULT_H = 12;' },
  { id: 'R3-27-4', what: 'POST_DISTRIBUTION_MIN_H 1 → 0.5 h (Rybak 2020 Rec 2a, R105) [46.54]',
    find: 'const POST_DISTRIBUTION_MIN_H = 1;', replace: 'const POST_DISTRIBUTION_MIN_H = 0.5;' },
  { id: 'R3-27-5', what: 'a setting change since the last used interval does not end the CRRT projection [46.52]',
    find: ': crrtSettingChange(inp.effluent, inp.modality, ref, used[used.length - 1].toH - 1e-9, draw);', replace: ': null;' },
  { id: 'R3-27-6', what: 'a modality change inside an interval is not flagged [46.50]',
    find: "if (rows.some(s => s.modality !== set.modality)) flags.push('modality-changed');", replace: '' },
  { id: 'R3-27-7', what: 'the goal control writes every mode into the PD fields (P2: a goal held per mode) [46.59]',
    find: 'document.getElementById(`${mode}-goal-min`)', replace: "document.getElementById('pd-goal-min')" },
  // Task 27 review fixes (controller rulings R93, R91 revised, R94; review I4).
  { id: 'R3-27-8', what: 'overlapping or open-ended circuit runs are not refused (R93) [46.61]',
    find: 'if (prev.offH == null || cur.onH < prev.offH)', replace: 'if (false)' },
  { id: 'R3-27-9', what: 'the circuit must cover only from the starting level, not from the end of the last used interval (R91 revised) [46.62]',
    find: 'coverFrom = used[used.length - 1].toH;', replace: 'coverFrom = startLevel.timeH;' },
  { id: 'R3-27-10', what: 'a level dated after now is projected, not refused (R94) [46.63]',
    find: 'levels.filter(l => levelAfterNow(l.timeH, nowH))', replace: 'levels.filter(l => false)' },   // retargeted, Task 29 (R95a: one helper)
  { id: 'R3-27-11', what: 'used intervals at different settings are fitted together (the mixed guard forced false) [46.64]',
    find: 'const mixed = used.some(i => i.setting.mlPerH !== ref.mlPerH || i.setting.modality !== ref.modality);', replace: 'const mixed = false;' },
  // Task 28: a peak-equation haemodialysis reading from browser-only settings (D28; U11, R67, R96).
  { id: 'R3-28-1', what: 'the hold at the hold level becomes strictly above it (≥ → >) [46.68]',
    find: 'if (inp.pre >= s.holdPreMgL) return', replace: 'if (inp.pre > s.holdPreMgL) return' },
  { id: 'R3-28-2', what: 'the 2 h exclusion after the previous session removed (R67) [46.70]',
    find: 'if (inp.preAtH - prev < RRT_NO_SAMPLE_AFTER_SESSION_H)', replace: 'if (inp.preAtH < prev)' },
  { id: 'R3-28-3', what: 'the fraction applied as removed instead of remaining [46.66, 46.67]',
    find: 'const post = inp.pre * s.fractionRemaining,', replace: 'const post = inp.pre * (1 - s.fractionRemaining),' },
  { id: 'R3-28-4', what: 'a level drawn exactly at the session start is read (≥ → >) [46.70]',
    find: 'if (inp.preAtH >= inp.sessionStartH)', replace: 'if (inp.preAtH > inp.sessionStartH)' },
  { id: 'R3-28-5', what: 'a pre-dialysis level dated after now is read, not refused (R96) [46.75]',
    find: 'if (Number.isFinite(inp.nowH) && levelAfterNow(inp.preAtH, inp.nowH))', replace: 'if (false)' },
  { id: 'R3-28-6', what: 'a fraction of 1 or more is accepted as a setting [46.72]',
    find: "return key === 'fractionRemaining' ? v < 1 : true;", replace: 'return true;' },
  { id: 'R3-28-7', what: 'the local maximum is not applied to the reading (the cap is the lower of the two) [46.69]',
    find: 'const capMg = Math.min(DOSE_MAX_PER_DOSE_MG, localMax || Infinity);', replace: 'const capMg = DOSE_MAX_PER_DOSE_MG;' },
  { id: 'R3-28-8', what: 'the Goti-HD pointer is dropped from the reading screen [46.74]',
    find: 'if (rc) rc.innerHTML = troughHdNoticeHTML() + hdReadingHTML(reading);', replace: 'if (rc) rc.innerHTML = hdReadingHTML(reading);' },
  // Task 28 review I1: no dose is worded by its cause.
  { id: 'R3-28-9', what: 'the two no-dose sentences swapped (at or above the peak / rounds to no dose) [46.78, 46.79]',
    find: "${r.post >= st.targetPeak ? 'The post-session estimate is at or above your target peak.'", replace: "${r.post < st.targetPeak ? 'The post-session estimate is at or above your target peak.'" },
  // Task 29: citations, notes and the carried rulings R80, R84, R95 (D28).
  { id: 'R3-29-1', what: 'the local maximum accepts any positive number again: a g-for-mg "2" caps every cell at 2 mg (R84) [46.86, 46.87]',
    find: '  if (Number.isFinite(v) && v >= lo && v <= L.max) return { mg: v, why: \'\' };', replace: '  if (Number.isFinite(v) && v > 0) return { mg: v, why: \'\' };' },
  { id: 'R3-29-2', what: 'an out-of-range local maximum with nothing stored is refused silently (R84: the status line says so) [46.86, 46.87]',
    find: "  return x === '' ? '' : `Maximum single dose ${why}, so it is not saved.`;", replace: "  return '';" },
  { id: 'R3-29-3', what: 'a CRRT circuit run whose stop is at or before its start is not refused (R95b) [46.89]',
    find: 'const backwards = circuit.findIndex(r => r.offH != null && !(r.offH > r.onH));', replace: 'const backwards = -1;' },
  { id: 'R3-29-4', what: 'the future-level tolerance dropped to 0: a level typed to the minute is refused (R95a, D26) [44.10, 46.63, 46.75, 46.88]',
    find: 'const FUTURE_LEVEL_TOLERANCE_H = 0.016666666666666666;', replace: 'const FUTURE_LEVEL_TOLERANCE_H = 0;' },
  { id: 'R3-29-5', what: 'the future-level tolerance widened to an hour: a pre-dialysis level 30 min ahead is read (R95a, D26) [46.75, 46.88]',
    find: 'const FUTURE_LEVEL_TOLERANCE_H = 0.016666666666666666;', replace: 'const FUTURE_LEVEL_TOLERANCE_H = 1;' },
  { id: 'R3-29-6', what: 'AUC Precision fits a level dated after now (its copy no longer reads levelAfterNow) [44.10, 46.88]',
    find: 'const futureLevels = levels.filter(l => levelAfterNow(l.timeH, fitNowH));', replace: 'const futureLevels = levels.filter(l => false);' },
  { id: 'R3-29-7', what: 'the sessions-per-week caution grades Rec 14 C-III again for the sentence it cites (R80) [46.84]',
    find: "Rec 14's sentence cited\n// here, that pre-dialysis monitoring should drive subsequent dosing, is B-II (Rec 14's C-III is the 15–20 mg/L target).", replace: 'Rec 14 is C-III.' },
  { id: 'R3-29-9', what: 'the local maximum floor is INPUT_LIMITS.dose.min again, not one dispensing step: 150 mg is stored (R101) [46.90]',
    find: 'lo = Math.max(L.min, MATRIX_DOSE_STEP)', replace: 'lo = L.min' },
  { id: 'R3-29-8', what: 'the severe-renal note says CRRT is not modelled again, without the selector line [46.82, 41.15]',
    find: '<li>On renal replacement, set Renal replacement to the modality: this note is for a patient off dialysis.</li>', replace: '<li>If the patient is on intermittent haemodialysis, use <strong>Goti 2018 · HD</strong>. CRRT is not modelled here.</li>' },
  // The final review's fix wave (D28, controller rulings R103, R104, R106, R107).
  { id: 'R3-F-1', what: 'a CRRT interval under PD_MIN_INTERVAL_H is flagged too-short but still used for the rate (Task 27\'s "flag only", R103) [46.54, 46.92]',
    find: "if (l.timeH - a.timeH < PD_MIN_INTERVAL_H) flags.push('too-short');\n    const excluded = flags.length > 0;",
    replace: "const excluded = flags.length > 0;\n    if (l.timeH - a.timeH < PD_MIN_INTERVAL_H) flags.push('too-short');" },
  { id: 'R3-F-2', what: 'two CRRT levels at the same minute are not refused (R103) [46.92]',
    find: "if (levels[i].timeH - levels[i - 1].timeH < 1 / 60)\n      return refuse('Two levels at the same time'",
    replace: "if (false)\n      return refuse('Two levels at the same time'" },
  { id: 'R3-F-3', what: 'a haemodialysis-typed session row under Renal replacement None is read as before (R104) [46.93]',
    find: 'if (type !== want || want !== rrt) {', replace: 'if (type !== want) {' },
  { id: 'R3-F-4', what: 'the Trough placeholder keeps the None text (CrCl, an AUC₂₄ regimen) in every mode (R106) [46.95]',
    find: '  syncResultsPlaceholder(mode);\n', replace: "  syncResultsPlaceholder('initial');\n" },
  { id: 'R3-F-5', what: 'the CRRT "Draw a level" sentence loses the words for unexplained-high [46.96]',
    find: "  'unexplained-high': 'higher than the doses could make at the volume used", replace: "  'unexplained-hi': 'higher than the doses could make at the volume used" },
  { id: 'R3-F-6', what: 'the CRRT one-level "Draw a level" state drops the Rec 16 reference (R107) [46.97]',
    find: "(a.reason === 'no-interval' && !(a.intervals || []).length)", replace: '(false)' },   // v3.19.0: the line also takes U17's stale level
  { id: 'R3-F-7', what: 'the CRRT "Draw a level" sentence drops the too-short reason again (R103) [46.54]',
    find: 'const why = intervals.length ? [...new Set(intervals.flatMap(i => i.flags))]', replace: "const why = intervals.length ? [...new Set(intervals.flatMap(i => i.flags).filter(f => f !== 'too-short'))]" },

  // ── v3.16.1: missing-input and data-check refusal headings are ink, never the alarm hue ──
  { id: 'R3-P-1', what: 'the PD refusal heading takes the alarm hue again [46.99]',
    find: '<section class="tx-verdict pd-verdict" aria-labelledby="tx-regimen">\n      <h3 class="vx-regimen vx-regimen-refuse"',
    replace: '<section class="tx-verdict pd-verdict" aria-labelledby="tx-regimen">\n      <h3 class="vx-regimen vx-regimen-hold"' },
  { id: 'R3-P-2', what: 'the CRRT refusal heading takes the alarm hue again [46.99]',
    find: '<section class="tx-verdict crrt-verdict" aria-labelledby="tx-regimen">\n      <h3 class="vx-regimen vx-regimen-refuse"',
    replace: '<section class="tx-verdict crrt-verdict" aria-labelledby="tx-regimen">\n      <h3 class="vx-regimen vx-regimen-hold"' },
  { id: 'R3-P-3', what: 'the HD reading refusal heading takes the alarm hue again [46.99]',
    find: '<p class="vx-regimen vx-regimen-refuse">', replace: '<p class="vx-regimen vx-regimen-hold">' },
  { id: 'R3-P-4', what: 'the refusal heading class is coloured with the alarm hue [46.99]',
    find: '.vx-regimen-refuse { font-size: var(--fs-xl); color: var(--ink); }', replace: '.vx-regimen-refuse { font-size: var(--fs-xl); color: var(--alarm); }' },
  { id: 'R3-P-5', what: 'the Trough "No regimen recommended" refusal loses the alarm hue [46.99]',
    find: '<h3 class="vx-regimen vx-regimen-hold" id="tx-regimen">${escHtml(o.word)}</h3>', replace: '<h3 class="vx-regimen vx-regimen-refuse" id="tx-regimen">${escHtml(o.word)}</h3>' },

  // ── v3.17.0: Hughes 2024 as a comparator from BMI 39, never counted ──
  { id: 'R4-H-1', what: 'no Hughes comparator below BMI 40 [47.2, 47.3]',
    find: 'const hughesComparator = !hughesApplies && isFinite(bmi) && bmi >= HUGHES_COMPARATOR_MIN_BMI;', replace: 'const hughesComparator = false;' },
  { id: 'R4-H-2', what: 'the comparator is counted in the spread, range and n [47.2]',
    find: 'const peers = rows.filter(r => !r.comparator);', replace: 'const peers = rows;' },
  { id: 'R4-H-3', what: 'the comparator floor moves to 38 [47.1, 47.3]',
    find: 'const HUGHES_COMPARATOR_MIN_BMI = 39;', replace: 'const HUGHES_COMPARATOR_MIN_BMI = 38;' },
  { id: 'R4-H-4', what: 'the BMI 39-40 advice no longer says Hughes is shown as a comparator [47.5]',
    find: 'it is shown in Models as a comparator, not counted in the spread. `', replace: 'it is shown in Models. `' },
  { id: 'R4-H-5', what: 'the confidence sentence names the comparator\'s AUC [47.7]',
    find: 'const each = (ag.rows || []).filter(m => !m.comparator).map(', replace: 'const each = (ag.rows || []).map(' },

  // ── v3.17.0: the way back from a locked creatinine tab (the user's report) ──
  { id: 'R4-P-1', what: 'a press on a locked tab no longer offers the way back [47.8]',
    find: "currentRrt() !== 'none') { syncRrtModeButtons(mode); return false; }", replace: "currentRrt() !== 'none') { syncRrtModeButtons(); return false; }" },
  { id: 'R4-P-2', what: 'the action opens the tab without setting renal replacement to None [47.8]',
    find: "if (CREATININE_MODES.indexOf(arg) < 0) return; setRrt('none'); setCalcMode(arg);", replace: "if (CREATININE_MODES.indexOf(arg) < 0) return; setCalcMode(arg);" },
  { id: 'R4-P-3', what: 'the action is offered for a non-creatinine tab too [47.8]',
    find: 'if (CREATININE_MODES.indexOf(tried) < 0) return line;', replace: 'if (!tried) return line;' },

  // ── v3.18.0: the models before a level, display only ──
  { id: 'R5-1', what: 'confidence reads the before-a-level comparison [48.3]',
    find: 'const agAll  = nLev ? agRun : null;', replace: 'const agAll  = agRun;' },
  { id: 'R5-2', what: 'the daily dose is sized for the bottom of the target, not its middle [48.2]',
    find: 'const mid = (bandMin + bandMax) / 2, perDay', replace: 'const mid = bandMin, perDay' },
  { id: 'R5-3', what: 'the before-a-level dose range counts the comparator [48.2]',
    find: 'const counted = ag.rows.filter(m => !m.comparator);\n  const doses = counted', replace: 'const counted = ag.rows;\n  const doses = counted' },
  { id: 'R5-4', what: 'Crass 2018 credits the sex term to women [48.6]',
    find: "+ (sex === 'M' ? CRASS_THETA_SEX : 0)", replace: "+ (sex === 'F' ? CRASS_THETA_SEX : 0)" },
  { id: 'R5-5', what: 'Crass 2018 is shown after a level too [48.7]',
    find: 'if (!(levels && levels.length) && !ctx.dial && isFinite(bmi) && bmi >= CRASS_MIN_BMI', replace: 'if (!ctx.dial && isFinite(bmi) && bmi >= CRASS_MIN_BMI' },
  { id: 'R5-6', what: 'Crass 2018 is shown below CrCl 30, outside its population [48.8]',
    find: '>= CRASS_MIN_CRCL_ADJ) {', replace: '>= 0) {' },
  { id: 'R5-7', what: 'the Crass row is drawn with a simulated band it does not have [48.7]',
    find: 'crassOutsideNote(ctx, bmi), false, true);', replace: 'crassOutsideNote(ctx, bmi), false, false);' },
  { id: 'R5-8', what: 'the 0.5 L/h floor is ignored [48.8]',
    find: 'if (cl >= CRASS_MIN_CL_LH) push(', replace: 'if (cl > 0) push(' },
  { id: 'R5-9', what: 'the forest label column is fixed at 150 again and cuts long labels [48.10]',
    find: 'const L = Math.max(150, Math.ceil(6.6 * Math.max(...rows.map(r => labelOf(r.m).length))) + 10), R = 16', replace: 'const L = 150, R = 16' },
  { id: 'R5-10', what: 'the Crass note gives the old, wrong reason (no between-subject variance) [48.7]',
    find: 'neither the paper nor its supplement publishes the residual-error model a fit to a level needs', replace: 'its published model is nonparametric and gives no between-subject variance to fit a level with' },
  // v3.19.0 (D31): the user's dialysis rulings U16 (the 24 h pre-HD window) and U17 (the 72 h CRRT level age)
  { id: 'R6-1', what: 'the pre-HD window is 12 h again: a morning level before an afternoon session reads interdialytic [49.1-49.3]',
    find: 'const HD_PRE_LABEL_H = 24;', replace: 'const HD_PRE_LABEL_H = 12;' },
  { id: 'R6-2', what: 'the Trough haemodialysis reading reads a level of any age before the session [49.4]',
    find: 'if (inp.sessionStartH - inp.preAtH > HD_PRE_LABEL_H)', replace: 'if (false)' },
  { id: 'R6-3', what: 'the reading\'s age check uses >= (a level exactly 24 h before is refused) [49.4]',
    find: 'if (inp.sessionStartH - inp.preAtH > HD_PRE_LABEL_H)', replace: 'if (inp.sessionStartH - inp.preAtH >= HD_PRE_LABEL_H)' },
  { id: 'R6-4', what: 'CRRT projects from a starting level of any age [49.5]',
    find: 'if (nowH - startLevel.timeH > CRRT_LEVEL_MAX_AGE_H)', replace: 'if (false)' },
  { id: 'R6-5', what: 'a stale CRRT level no longer shows the Rec 16 reference [49.5]',
    find: "a.state === 'need-level' && (a.reason === 'stale' || (a.reason === 'no-interval' && !(a.intervals || []).length))", replace: "a.state === 'need-level' && a.reason === 'no-interval' && !(a.intervals || []).length" },
  { id: 'R6-6', what: 'the CRRT level age is 96 h [49.5]',
    find: 'const CRRT_LEVEL_MAX_AGE_H = 72;', replace: 'const CRRT_LEVEL_MAX_AGE_H = 96;' },
  // v3.20.0 (D32): the user's rulings U19 (AUC Precision's 2.5 g per-dose ceiling) and U20 (the course figure)
  { id: 'R7-1', what: 'AUC Precision\'s per-dose ceiling back at 2.5 g (U19, reversed by U23) [50.1, 61.1]',
    find: 'const AUC_DOSE_MAX_PER_DOSE_MG = 2000;', replace: 'const AUC_DOSE_MAX_PER_DOSE_MG = 2500;' },
  { id: 'R7-2', what: 'the matrix ignores the ceiling it is given (the Goti-HD reference reaches 2.5 g) [50.2]',
    find: 'const capMg = perDoseMax > 0 ? perDoseMax : AUC_DOSE_MAX_PER_DOSE_MG;', replace: 'const capMg = AUC_DOSE_MAX_PER_DOSE_MG;' },
  { id: 'R7-3', what: 'the charted-regimen check reads a 2.5 g ceiling: 2.25 g q24h is not "above the conventional ceiling" [50.4]',
    find: 'c.notRecommendable = doseCeilingBreaches(c.dose, c.tdd, AUC_DOSE_MAX_PER_DOSE_MG);', replace: 'c.notRecommendable = doseCeilingBreaches(c.dose, c.tdd, 2500);' },
  { id: 'R7-4', what: 'the first-regimen rule reads a 2.5 g ceiling: 2 g q24h is chosen over 1 g q12h again [61.4; the 76 M test]',
    find: 'const below2g = inBand.filter(r => r.dose < AUC_DOSE_MAX_PER_DOSE_MG);', replace: 'const below2g = inBand.filter(r => r.dose < 2500);' },
  { id: 'R7-5', what: 'the decision layer\'s tie-break yields at 2 g again (U22)',
    find: '|| (a.dose >= AUC_DOSE_MAX_PER_DOSE_MG) - (b.dose >= AUC_DOSE_MAX_PER_DOSE_MG)', replace: '|| (a.dose >= DOSE_MAX_PER_DOSE_MG) - (b.dose >= DOSE_MAX_PER_DOSE_MG)' },
  { id: 'R7-6', what: 'the course figure is the first interval of the course, not the last [50.7]',
    find: 'const t0 = proj.doses[proj.doses.length - 1].timeH, t1 = t0 + tau;', replace: 'const t0 = proj.doses[0].timeH, t1 = t0 + tau;' },
  { id: 'R7-7', what: 'the course figure is not scaled to 24 h at q12h [50.7]',
    find: 'auc24: fittedAUC(rr, t0, t1) * 24 / tau,', replace: 'auc24: fittedAUC(rr, t0, t1),' },
  { id: 'R7-8', what: 'the course figure ignores a hold with no time [50.8]',
    find: "  if (proj.refused) return { refused: true, n: Math.floor(n) };", replace: '' },
  // v3.21.0 (D33): the external review's changes
  { id: 'R8-1', what: 'the high-dose alert starts at 4.5 g a day [51.1]',
    find: 'const HIGH_DAILY_DOSE_ALERT_MG = 4000;', replace: 'const HIGH_DAILY_DOSE_ALERT_MG = 4500;' },
  { id: 'R8-2', what: 'the high-dose alert no longer says it rests on one level [51.1]',
    find: "if (!(p.nLev >= 2)) on.push(", replace: "if (false) on.push(" },
  { id: 'R8-3', what: 'a ticked outside-the-models box says nothing [51.2]',
    find: "if (scope.length) out.push({ tier: 'caution', word: 'Outside the models',", replace: "if (false) out.push({ tier: 'caution', word: 'Outside the models'," },
  { id: 'R8-4', what: 'the next-level timing asks for a peak after early levels [51.4]',
    find: 'if (!akiAwait && late.length && late.every(Boolean)) {', replace: 'if (!akiAwait && late.length && !late.every(Boolean)) {' },   // re-anchored v4.7.0 (D44)
  { id: 'R8-5', what: 'the next-level timing is given under a hold [51.4]',
    find: '!plan || plan.hold || !Number.isFinite(plan.firstH)', replace: '!plan || !Number.isFinite(plan.firstH)' },
  { id: 'R8-6', what: 'a case file keeps the real dates [51.5]',
    find: 'caseDayNumber(CASE_DATE_ANCHOR) - caseDayNumber(todayYmd))', replace: '0)' },
  { id: 'R8-7', what: 'an import accepts a damaged case [51.6]',
    find: "if (!validProfile(entry)) return no(", replace: "if (false) return no(" },
  { id: 'R8-8', what: 'an impossible date passes into a case [51.6]',
    find: 'if (!Number.isFinite(n)) throw new Error(', replace: 'if (false) throw new Error(' },
  { id: 'R8-9', what: 'a profile with an unknown outside-the-models key is read [51.2]',
    find: 's.scope.every(k => SCOPE_FLAGS.some(f => f.key === k))', replace: 'true' },
  // v3.22.0 (D34): two more reviews
  { id: 'R9-1', what: 'an MIC above 1 says nothing [52.1]',
    find: 'if (rec && !rec.noSolution && rec.auc24 > 0 && p.mic > 1 + 1e-9) {', replace: 'if (false) {' },
  { id: 'R9-2', what: 'the MIC alert fires at an MIC of 1 [52.1]',
    find: 'if (rec && !rec.noSolution && rec.auc24 > 0 && p.mic > 1 + 1e-9) {', replace: 'if (rec && !rec.noSolution && rec.auc24 > 0 && p.mic >= 1) {' },
  { id: 'R9-3', what: 'models across 600 are not said [52.2]',
    find: '(ci ? [CI_AUC24_MIN, CI_AUC24_MAX] : [AUC24_TARGET_MIN, AUC24_TARGET_MAX]).filter(', replace: '(ci ? [CI_AUC24_MIN, CI_AUC24_MAX] : [AUC24_TARGET_MIN]).filter(' },   // v4.1.0: the intermittent edges
  { id: 'R9-4', what: 'comparator models are counted in the threshold alert [52.2]',
    find: 'agAll.rows.filter(m => !m.comparator).map(', replace: 'agAll.rows.map(' },
  { id: 'R9-5', what: 'the announcement drops the alerts [52.3]',
    find: 'holdCautionText(plan), alertsSentence(alerts).trim()', replace: "holdCautionText(plan), ''" },   // v4.1.0: bayesAnnouncement's own (ciAnnouncement has one too)
  { id: 'R9-6', what: 'Trough-Based opens first again [52.5]',
    find: "if (document.querySelector('.app-shell') && document.getElementById('app-shell-bayesian')) switchModule('auc');", replace: "if (document.querySelector('.app-shell') && document.getElementById('app-shell-bayesian')) switchModule('trough');" },
  // v3.23.0 (D35): units on entry
  { id: 'R10-1', what: 'creatinine converts at 88 µmol/L per mg/dL, not KDIGO\'s 88.4 [53.1, 53.2]',
    find: 'const SCR_UMOL_PER_MGDL = 88.4;', replace: 'const SCR_UMOL_PER_MGDL = 88;' },
  { id: 'R10-2', what: 'the pound is rounded to 0.4536 kg [53.1, 53.2]',
    find: 'const KG_PER_LB      = 0.45359237;', replace: 'const KG_PER_LB      = 0.4536;' },
  { id: 'R10-3', what: 'a converted entry is stored to 2 places, not 4 [53.1, 53.2]',
    find: 'const UNIT_HOST_DP = 4;', replace: 'const UNIT_HOST_DP = 2;' },
  { id: 'R10-4', what: 'a converted entry is stored unrounded [53.2]',
    find: 'return String(+UNIT_MEASURES[measure].toCanon(n).toFixed(UNIT_HOST_DP));', replace: 'return String(UNIT_MEASURES[measure].toCanon(n));' },
  { id: 'R10-5', what: 'an entry in the canonical unit is rounded instead of stored as typed [53.2]',
    find: "  const s = String(text == null ? '' : text);\n  if (!unitIsAlt(measure)) return s;", replace: "  const s = String(text == null ? '' : text);\n  if (!unitIsAlt(measure)) return s.trim() === '' ? '' : String(+Number(s).toFixed(2));" },
  { id: 'R10-6', what: 'a write to a host from code no longer redraws its field [53.5]',
    find: 'try { renderUnitField(this, unitTyping === this); } catch (e) { /* display only: the host holds the value */ }', replace: '/* no redraw */' },
  { id: 'R10-7', what: 'a typed field is redrawn under the typist [53.5]',
    find: 'try { renderUnitField(this, unitTyping === this); }', replace: 'try { renderUnitField(this, false); }' },
  { id: 'R10-8', what: 'a unit switch reads the old unit\'s text as the new unit\'s (drift) [53.5]',
    find: '    clearUndo();\n    renderUnitFields();', replace: '    clearUndo();\n    refreshUnitFields();' },
  { id: 'R10-9', what: 'a unit switch leaves a pending Clear\'s Undo [53.5]',
    find: '    clearUndo();\n    renderUnitFields();', replace: '    renderUnitFields();' },
  { id: 'R10-10', what: 'an error about a unit host points at the hidden host [53.6]',
    find: '    const f = unitVisibleOf(el);\n    return { focus: f || null, mark: f || null };', replace: '    const f = el;\n    return { focus: f || null, mark: f || null };' },
  { id: 'R10-11', what: 'a refusal is worded in mg/dL whatever the field is typed in [53.3]',
    find: 'if (!m || !unitIsAlt(measure) || !lim || lim.unit !== m.canon) return null;', replace: 'return null;' },
  { id: 'R10-12', what: 'checkField does not pass the host\'s measure [53.3]',
    find: "return checkValue(el ? el.value : '', key, labelOverride, unitMeasureOf(el));", replace: "return checkValue(el ? el.value : '', key, labelOverride);" },
  { id: 'R10-13', what: 'a serial row\'s refusal is worded in mg/dL [53.3]',
    find: "const chk = checkValue(raw, 'scr', `${label} value`, 'scr');", replace: "const chk = checkValue(raw, 'scr', `${label} value`);" },
  { id: 'R10-14', what: 'a limit in the other unit is rounded to nearest, so 55.1 lb (24.99 kg) is offered [53.3]',
    find: 'return groupThousands(String((dir < 0 ? Math.ceil(y - 1e-6) : Math.floor(y + 1e-6)) / f));', replace: 'return groupThousands(String(Math.round(y) / f));' },
  { id: 'R10-15', what: 'a creatinine shown in µmol/L is still printed in mg/dL [53.4]',
    find: 'if (scrIsUmol()) return groupThousands(String(Math.round(x * SCR_UMOL_PER_MGDL)));', replace: 'if (false) return groupThousands(String(Math.round(x * SCR_UMOL_PER_MGDL)));' },
  { id: 'R10-16', what: 'KDIGO\'s threshold under µmol/L is a rounded 27, not its own 26.5 [53.4]',
    find: 'return scrIsUmol() ? `${scrUmol1(mgdl)} ${UNIT_MEASURES.scr.altUnit}` : `${mgdl} ${UNIT_MEASURES.scr.canon}`;', replace: 'return scrIsUmol() ? `${scrShown(mgdl)} ${UNIT_MEASURES.scr.altUnit}` : `${mgdl} ${UNIT_MEASURES.scr.canon}`;' },
  { id: 'R10-17', what: 'the default is µmol/L, not today\'s mg/dL [53.7]',
    find: "const UNIT_PREF_DEFAULT = { scr: 'mgdl', body: 'metric' };", replace: "const UNIT_PREF_DEFAULT = { scr: 'umol', body: 'metric' };" },
  { id: 'R10-18', what: 'a stored unit the switch does not offer is read [53.7]',
    find: 'if (o && UNIT_PREF_VALUES[k].indexOf(o[k]) >= 0) out[k] = o[k];', replace: 'if (o && o[k]) out[k] = o[k];' },
  // v4.0.0 (D36, R124): clearance interpolated between serial creatinine draws (Buelga, Hughes)
  { id: "R11-1", what: "the line between draws becomes a step [54.2, 54.5]",
    find: "m: draws[i].m + (draws[i + 1].m - draws[i].m) * (j + 0.5) / n", replace: "m: draws[i].m" },
  { id: "R11-2", what: "each sub-step at its start, not its midpoint [54.2]",
    find: "(draws[i + 1].m - draws[i].m) * (j + 0.5) / n", replace: "(draws[i + 1].m - draws[i].m) * j / n" },
  { id: "R11-3", what: "the most recent draw does not hold forward [54.2]",
    find: "  segs.push({ fromH: draws[draws.length - 1].drawnH, m: draws[draws.length - 1].m });\n", replace: "\n" },
  { id: "R11-4", what: "the first draw is not held back [54.2, 54.5]",
    find: "const segs = [{ fromH: -Infinity, m: draws[0].m }];", replace: "const segs = [{ fromH: -Infinity, m: 1 }];" },
  { id: "R11-5", what: "the multiplier is inverted [54.5]",
    find: "m: q.p.cl / ref, scr:", replace: "m: ref / q.p.cl, scr:" },
  { id: "R11-6", what: "Goti gets a schedule [54.4, 54.5]",
    find: "const CL_SCHED_MODELS = ['buelga', 'hughes'];", replace: "const CL_SCHED_MODELS = ['buelga', 'hughes', 'goti'];" },
  { id: "R11-7", what: "Hughes gets none [54.5, 54.7]",
    find: "const CL_SCHED_MODELS = ['buelga', 'hughes'];", replace: "const CL_SCHED_MODELS = ['buelga'];" },
  { id: "R11-8", what: "dialysis keeps a schedule [54.5]",
    find: "if (ctx.dial || (crclOverride.on && crclOverride.value > 0)) return null;", replace: "if (crclOverride.on && crclOverride.value > 0) return null;" },
  { id: "R11-9", what: "the manual CrCl override keeps a schedule [54.5, 54.10]",
    find: "if (ctx.dial || (crclOverride.on && crclOverride.value > 0)) return null;", replace: "if (ctx.dial) return null;" },
  { id: "R11-10", what: "readings that give one clearance still make a schedule [54.4, 54.5]",
    find: "if (draws.length < 2 || draws.every(d => Math.abs(d.m - 1) <= 1e-9)) return null;", replace: "if (draws.length < 2) return null;" },
  { id: "R11-11", what: "the walk never leaves the first segment [54.1]",
    find: "    while (s < sched.length && sched[s].fromH <= a) m = sched[s++].m;\n    for (; j", replace: "    while (s < sched.length && sched[s].fromH <= a) s++;\n    for (; j" },
  { id: "R11-12", what: "two compartments ignore the multiplier [54.1]",
    find: "    const q = k10 * m;\n", replace: "    const q = k10;\n" },
  { id: "R11-13", what: "one compartment ignores the multiplier [54.1]",
    find: "const k = kel * m, e = Math.exp(-k * dt);", replace: "const k = kel, e = Math.exp(-k * dt);" },
  { id: "R11-14", what: "the Buelga fit runs without its schedule [54.7]",
    find: "burtonObjective(aCL, aV, CL_pop, V_pop, doses, filteredLevels, clSched),", replace: "burtonObjective(aCL, aV, CL_pop, V_pop, doses, filteredLevels, null)," },
  { id: "R11-15", what: "the fitted curve reader ignores the schedule [54.6, 54.7]",
    find: "predictConc1compSched(r.doses, tH, r.CL_ind / r.V_ind, r.V_ind, fitSchedOf(r));", replace: "predictConc1compSched(r.doses, tH, r.CL_ind / r.V_ind, r.V_ind, null);" },
  { id: "R11-16", what: "the Models Buelga row borrows Hughes's schedule [54.7, 54.8]",
    find: "doses,levels,sch.buelga)", replace: "doses,levels,sch.hughes)" },
  { id: "R11-17", what: "the chart drops the schedule it is handed [54.8]",
    find: "const sched = opts.clSched || opts.hdSched || null;", replace: "const sched = null;" },
  { id: "R11-18", what: "the measured Hold level is carried at clearance now across a schedule [54.9]",
    find: "if (sched) return { conc: lv.conc, timeH: lv.timeH, slope,", replace: "if (false) return { conc: lv.conc, timeH: lv.timeH, slope," },
  { id: "R11-19", what: "the carried slope reads clearance now on every segment [54.9]",
    find: "if (hi > lo) sum += rateAt(sched[i].m) * (hi - lo);", replace: "if (hi > lo) sum += rateAt(1) * (hi - lo);" },
  { id: "R11-20", what: "Copy summary drops the line [54.10]",
    find: "the reading the dose is sized at\n  if (stepLine) parts.push(stepLine);", replace: "the reading the dose is sized at\n  /* dropped */" },   // v4.1.0: resultSummary's (ciSummary has one too)
  { id: "R11-21", what: "Goti's Show the math line is gone [54.10]",
    find: "if (clSchedGotiNoted(r)) return", replace: "if (false) return" },
  { id: "R11-22", what: "the AKI caution still says one clearance under a schedule [54.10]",
    find: "word: 'Renal function changed across the fit', html: r.clSched ? `", replace: "word: 'Renal function changed across the fit', html: false ? `" },
  { id: "R11-23", what: "a reading at the same minute does not replace the earlier one [54.5]",
    find: "if (draws.length && draws[draws.length - 1].drawnH === d.drawnH) draws[draws.length - 1] = d; else draws.push(d);", replace: "draws.push(d);" },
  { id: "R11-24", what: "the sub-step is 0.5 h [54.2, 54.5]",
    find: "const CL_SCHED_SUBSTEP_H = 0.25;", replace: "const CL_SCHED_SUBSTEP_H = 0.5;" },
  { id: "R11-25", what: "the multipliers are relative to the earliest reading [54.5]",
    find: "const ref = per[per.length - 1].p.cl;", replace: "const ref = per[0].p.cl;" },
  { id: "R11-26", what: "the level-implied clearance ignores the schedule [54.8]",
    find: "conc = CL => predictConc1compSched(r.doses, level.timeH, CL / V, V, fitSchedOf(r));", replace: "conc = CL => predictConc1compSched(r.doses, level.timeH, CL / V, V, null);" },
  { id: "R11-27", what: "the fit reads the schedule of bState.model, which a page with no model pressed lacks [54.7]",
    find: "const clSched = agCtx.clScheds[fitModelKey] || null;", replace: "const clSched = agCtx.clScheds[bState.model] || null;" },
  // v4.1.0 (D37): continuous infusion in AUC Precision (rates on Rybak 2020's 20–25 mg/L band)
  { id: "R12-1", what: "the CI band's floor moves [55.1, 55.13]",
    find: "const CI_CSS_MIN_MGL = 20;", replace: "const CI_CSS_MIN_MGL = 18;" },
  { id: "R12-2", what: "the CI band's top moves [55.1]",
    find: "const CI_CSS_MAX_MGL = 25;", replace: "const CI_CSS_MAX_MGL = 26;" },
  { id: "R12-3", what: "the per-dose ceiling is applied to a bag [55.4]",
    find: "const hardFail = doseCeilingBreaches(0, tdd, Infinity);   // the daily ceiling only", replace: "const hardFail = doseCeilingBreaches(tdd, tdd, AUC_DOSE_MAX_PER_DOSE_MG);" },
  { id: "R12-4", what: "AUC24 700 is not a ceiling under CI [55.3, 55.4]",
    find: "  if (auc24 > AUC24_ABSOLUTE_MAX) hardFail.push(`AUC24 ${auc24.toFixed(0)} exceeds the absolute ceiling ${AUC24_ABSOLUTE_MAX}`);\n  return { ci: true,", replace: "  return { ci: true," },
  { id: "R12-5", what: "an in-range rate is kept whatever the margin [55.3]",
    find: "if (cur.inBand && !cur.unsafe && best - cur.dots < CONTINUE_MARGIN_DOTS) return keep('in-range');\n  const twin = (x) =>", replace: "if (cur.inBand && !cur.unsafe) return keep('in-range');\n  const twin = (x) =>" },
  { id: "R12-6", what: "the smallest change no longer orders the change [55.3]",
    find: "Math.abs(a.tdd - cur.tdd) - Math.abs(b.tdd - cur.tdd) || byAim(a, b)", replace: "byAim(a, b)" },
  { id: "R12-7", what: "a change need not have the most dots [55.3]",
    find: "const pick = pool.filter(x => x.dots === top).sort((a, b) => Math.abs(a.tdd - cur.tdd)", replace: "const pick = pool.slice().sort((a, b) => Math.abs(a.tdd - cur.tdd)" },
  { id: "R12-8", what: "ruling 3 does not protect an in-range rate [55.3]",
    find: "if (o.protectInRange && cur.inBand && !cur.unsafe) {\n    const k = keep('low-confidence');\n    k.lowConfidenceAlt = brief(pick);\n    return k;\n  }\n  pick.action = 'change'; pick.current = cur;", replace: "if (false && cur.inBand && !cur.unsafe) {\n    const k = keep('low-confidence');\n    k.lowConfidenceAlt = brief(pick);\n    return k;\n  }\n  pick.action = 'change'; pick.current = cur;" },
  { id: "R12-9", what: "a rate above AUC24 700 is not unsafe [55.3, 55.8]",
    find: "cur.unsafe = cur.unsafeReasons.length > 0;", replace: "cur.unsafe = false;" },
  { id: "R12-10", what: "the exposure tie-break drops the half-step grace [55.3]",
    find: "off(x.auc24) < off(cur.auc24) - roundingGraceAUC(24, CLind)", replace: "off(x.auc24) < off(cur.auc24)" },
  { id: "R12-11", what: "the aim is AUC24 450, below the band [55.3]",
    find: "const aimAUC = CI_CSS_AIM_MGL * 24;", replace: "const aimAUC = CI_CSS_AIM_MGL * 20;" },
  { id: "R12-12", what: "detection reaches across a one-hour gap [55.2]",
    find: "s[i].timeH - (s[i - 1].timeH + s[i - 1].tinfH) <= CI_CONTIGUOUS_H + 1e-9", replace: "s[i].timeH - (s[i - 1].timeH + s[i - 1].tinfH) <= 1 + 1e-9" },
  { id: "R12-13", what: "a 4 h infusion counts as an infusion period [55.2]",
    find: "const long = (d) => !!d && d.tinfH >= CI_MIN_INFUSION_H - 1e-9;", replace: "const long = (d) => !!d && d.tinfH >= 4;" },
  { id: "R12-14", what: "planned bags alone are a current infusion [55.2]",
    find: "given: rows.some(d => d.timeH <= now + 1e-9)", replace: "given: true" },
  { id: "R12-15", what: "the switch never defaults to Continuous [55.2, 55.5]",
    find: "return choice === 'ci' || choice === 'ii' ? choice : (det && det.given ? 'ci' : 'ii');", replace: "return choice === 'ci' || choice === 'ii' ? choice : 'ii';" },
  { id: "R12-16", what: "the pause threshold is 700 over 12 h [55.8]",
    find: "function ciPauseThresholdMgL() { return AUC24_ABSOLUTE_MAX / 24; }", replace: "function ciPauseThresholdMgL() { return AUC24_ABSOLUTE_MAX / 12; }" },
  { id: "R12-17", what: "the pause lasts until 20 mg/L, not the band's top [55.8]",
    find: "if (predictFittedAt(stopped, t) <= CI_CSS_MAX_MGL) { resumeH = t; break; }", replace: "if (predictFittedAt(stopped, t) <= CI_CSS_MIN_MGL) { resumeH = t; break; }" },
  { id: "R12-18", what: "the pause is timed with the infusion still running [55.8]",
    find: "const stopped = Object.assign({}, r, { doses: ciDosesStoppedAt(r.doses, nowH) });", replace: "const stopped = r;" },
  { id: "R12-19", what: "steady state is three half-lives, not 90% [55.6, 55.7, 55.8]",
    find: "function ciSteadyHours(t12) { return t12 > 0 ? t12 * Math.log(1 / (1 - CI_SS_FRACTION)) / LN2 : NaN; }", replace: "function ciSteadyHours(t12) { return t12 > 0 ? t12 * 3 : NaN; }" },
  { id: "R12-20", what: "a continued rate counts steady state from now [55.6]",
    find: ": rec.action === 'continue' && Number.isFinite(rec.rateFromH) ? rec.rateFromH : nowH;", replace: ": nowH;" },
  { id: "R12-21", what: "Copy summary drops the pause [55.8]",
    find: "  const pause = ciPauseSentence(plan, rec);\n  if (pause) parts.push(pause);", replace: "  const pause = ciPauseSentence(plan, rec);" },
  { id: "R12-22", what: "Continuous is fitted on haemodialysis [55.10]",
    find: "if (ciMode === 'ci' && (rrt === 'ihd' || bState.dial)) { showBayesRrtRefusal(ciDialysisRefusalHTML(ciDet)); return; }", replace: "" },
  { id: "R12-23", what: "Rec 7's upper limit read as 40 mg/kg/day [55.9]",
    find: "const CI_MAINT_MAX_MG_KG = 60;", replace: "const CI_MAINT_MAX_MG_KG = 40;" },
  { id: "R12-24", what: "the dedicated-line note is gone [55.6]",
    find: "    notes.push({ tier: 'info', word: 'A dedicated line', html: escHtml(CI_LINE_NOTE) });\n", replace: "" },
  { id: "R12-25", what: "an infusion's duration is overwritten when its amount is typed [55.12]",
    find: "  if (parseFloat(tinfEl.value) >= CI_MIN_INFUSION_H) return;\n", replace: "" },
  { id: "R12-26", what: "\"+ Add infusion\" starts at the last row's start [55.12]",
    find: "const d = new Date(last.ms + tinf * 3600000);", replace: "const d = new Date(last.ms);" },
  { id: "R12-27", what: "the Regimens list does not mark the recommended rate [55.6]",
    find: "isRec ? ' · recommended' : ''", replace: "''" },
  { id: "R12-28", what: "the Buelga fit path decides without the CI context [55.5, 55.6]",
    find: "target: targetAUC, bag: null, mic, ci: ciCtx,", replace: "target: targetAUC, bag: null, mic, ci: null," },
  // v4.2.0 (D38): a starting regimen with no dose given (SUITE 56).
  { id: "R13-1", what: "a level with no dose is run, not refused [56.6]",
    find: "if (!doses.length && levels.length) {", replace: "if (false) {" },
  { id: "R13-2", what: "the point in each range is 0.6, not the middle [56.2, 56.3, 56.11]",
    find: "const START_LOAD_RANGE_POINT = 0.5;", replace: "const START_LOAD_RANGE_POINT = 0.6;" },
  { id: "R13-3", what: "ICU outranks a continuous infusion: Rec 10's range under CI [56.2, 56.5]",
    find: "const kind = p.ci ? 'ci' : p.icu ? 'icu' : bmi >= START_LOAD_OBESE_MIN_BMI ? 'obese' : null;", replace: "const kind = p.icu ? 'icu' : p.ci ? 'ci' : bmi >= START_LOAD_OBESE_MIN_BMI ? 'obese' : null;" },
  { id: "R13-4", what: "BMI 30 exactly is not obese [56.2]",
    find: "p.icu ? 'icu' : bmi >= START_LOAD_OBESE_MIN_BMI ? 'obese' : null;", replace: "p.icu ? 'icu' : bmi > START_LOAD_OBESE_MIN_BMI ? 'obese' : null;" },
  { id: "R13-5", what: "the 3,000 mg cap is gone [56.2, 56.9]",
    find: "rounded = roundDose250(raw), mg = Math.min(HD_LOADING_MAX_MG, rounded);", replace: "rounded = roundDose250(raw), mg = rounded;" },
  { id: "R13-6", what: "the loading dose rounds up, not to the nearest 250 mg [56.2]",
    find: "rounded = roundDose250(raw), mg", replace: "rounded = Math.ceil(raw / MATRIX_DOSE_STEP) * MATRIX_DOSE_STEP, mg" },
  { id: "R13-7", what: "the loading dose is infused as the uncapped amount [56.2]",
    find: "capped: rounded > HD_LOADING_MAX_MG, tinfH: autoTinf(mg) };", replace: "capped: rounded > HD_LOADING_MAX_MG, tinfH: autoTinf(raw) };" },
  { id: "R13-8", what: "the infusion starts with the loading dose, not when it ends [56.5, 56.10]",
    find: "const fromH = load ? startH + load.tinfH : startH;", replace: "const fromH = startH;" },
  { id: "R13-9", what: "a chosen first-dose time may be before now [56.3]",
    find: "const chosen = Number.isFinite(atH), startH = chosen ? Math.max(atH, nowH) : nowH;", replace: "const chosen = Number.isFinite(atH), startH = chosen ? atH : nowH;" },
  { id: "R13-10", what: "a start on haemodialysis: Goti-HD carries a start beside its Rec 13 table [56.7]",
    find: "const start = zeroStart && !bState.dial && !isOnDial ?", replace: "const start = zeroStart ?" },
  { id: "R13-11", what: "a start's Models panel is empty: no dose, no comparison [56.1]",
    find: "if (!doses || (!doses.length && (levels || []).length) || !(dailyDose > 0)) return null;", replace: "if (!doses || !doses.length || !(dailyDose > 0)) return null;" },
  { id: "R13-12", what: "a start's confidence line says nothing of no dose [56.8]",
    find: "if (!n) return { level:'Population estimate', rank:-1, reasons:[ isStartResult(r)", replace: "if (!n) return { level:'Population estimate', rank:-1, reasons:[ false" },
  { id: "R13-13", what: "a CI start counts steady state from now, not from the loading dose's end [56.5]",
    find: ": plan && plan.start ? plan.firstH : rec.action === 'continue'", replace: ": rec.action === 'continue'" },
  { id: "R13-14", what: "a CI start says no loading dose is offered with drug on board [56.5]",
    find: "${isStartResult(r) ? 'No dose has been given, so the loading dose is above.' : 'No loading dose is offered with drug on board.'}", replace: "No loading dose is offered with drug on board." },
  { id: "R13-15", what: "Copy summary and the announcement do not say it is a start [56.5, 56.9]",
    find: "  if (!isStartResult(r)) return lead;\n  const load = r.start.load;\n  return `${START_HEAD}", replace: "  return lead;\n  const load = r.start.load;\n  return `${START_HEAD}" },
  { id: "R13-16", what: "the screen shows no start or loading dose above the regimen [56.3]",
    find: "${startHeadHTML(r, false)}${regimenActionHTML(rec, targetAUC, 'head')}", replace: "${regimenActionHTML(rec, targetAUC, 'head')}" },
  { id: "R13-17", what: "print shows no start or loading dose [56.9]",
    find: "    h += startHeadHTML(r, false);                        // v4.2.0 (D38)", replace: "    h += '';                        // v4.2.0 (D38)" },
  { id: "R13-18", what: "the first-dose field edits the maintenance start, not the loading dose [56.3]",
    find: "const dt = new Date((plan.start ? plan.start.atH : plan.firstH) * 3600000)", replace: "const dt = new Date(plan.firstH * 3600000)" },
  { id: "R13-19", what: "the curve draws the prior and the fit under a start [56.10]",
    find: "  const paintLines = () => {\n    if (!opts.start) {", replace: "  const paintLines = () => {\n    if (true) {" },
  { id: "R13-20", what: "a start's plan is not drawn [56.10]",
    find: "    if (startR) projDoses = startPlannedDoses(", replace: "    if (false) projDoses = startPlannedDoses(" },
  { id: "R13-21", what: "a CI start draws one day of the rate [56.10]",
    find: "for (let i = 0; i < 2; i++) out.push({ mg: rec.tdd, tinfH: 24, timeH: plan.firstH + 24 * i });", replace: "for (let i = 0; i < 1; i++) out.push({ mg: rec.tdd, tinfH: 24, timeH: plan.firstH + 24 * i });" },
  { id: "R13-22", what: "the first 24 h's AUC leaves out the loading dose [56.3]",
    find: "  if (load && rec.dose > 0) {\n    const tinfH = rec.tinfH || autoTinf(rec.dose);", replace: "  if (false) {\n    const tinfH = rec.tinfH || autoTinf(rec.dose);" },
  { id: "R13-23", what: "k82 leaves a CI start's Next line on the old time [56.5]",
    find: "    if (ctx && ctx.r === r) ctx.fixed = ciNextText(r, r.rec, plan, r.fitNowH);\n", replace: "" },
  { id: "R13-24", what: "Rec 10's range cited as Rec 12 [56.3]",
    find: "rec: 'summary Rec 10 (Table 2 item 12), B-II', who", replace: "rec: 'summary Rec 12 (Table 2 item 13), B-II', who" },
  { id: "R13-25", what: "the placeholder asks for a dose again [56.11]",
    find: "With no dose entered yet, Run gives a starting regimen, with a loading dose where the guideline recommends one.", replace: "Enter at least one dose given." },
  { id: "R13-26", what: "a start with no loading dose is due an interval after now [56.4]",
    find: ": { timeH: r.startAtH - rec.tau };", replace: ": { timeH: r.startAtH };" },
  { id: "R13-27", what: "Rec 12's range read as 20 to 30 mg/kg [56.2]",
    find: "const START_LOAD_OBESE_MAX_MG_KG = 25;", replace: "const START_LOAD_OBESE_MAX_MG_KG = 30;" },
  { id: "R13-28", what: "the guideline comparison says a start is fitted [56.8]",
    find: "${start ? 'Weight-based, where the starting regimen above", replace: "${false ? 'Weight-based, where the starting regimen above" },
  { id: "R13-29", what: "ticking ICU does not stale a start's answer [56.12]",
    find: "      ...(doses.length ? {} : { icu: !!(document.getElementById('b-icu') || {}).checked }),\n", replace: "" },  // v4.3.0 (D39): the input forms — the four-method row, the folds' gists, their refresh, the auto-open, the start after a hold.
  { id: "R14-1", what: "the PD mode tab returns [57.1]",
    find: "      <button class=\"calc-mode-btn\" id=\"mode-btn-randomlevel\" data-onclick=\"k8\" aria-pressed=\"false\">Random level</button>\n", replace: "      <button class=\"calc-mode-btn\" id=\"mode-btn-randomlevel\" data-onclick=\"k8\" aria-pressed=\"false\">Random level</button>\n      <button class=\"calc-mode-btn\" id=\"mode-btn-pd\" data-onclick=\"k84\" aria-pressed=\"false\">Peritoneal dialysis</button>\n" },
  { id: "R14-2", what: "cystatin C is left out of its fold's gist [57.4, 57.8]",
    find: "  if (foldText(v.cysc)) parts.push(`Cystatin C ${foldText(v.cysc)} mg/L`);\n", replace: "" },
  { id: "R14-3", what: "the CrCl weight basis is named even on Auto [57.4]",
    find: "if (foldText(v.dosingWt) && v.dosingWt !== 'auto') parts.push", replace: "if (foldText(v.dosingWt)) parts.push" },
  { id: "R14-4", what: "an override not applied reads as applied [57.4]",
    find: "parts.push(v.overrideApplied ? `CrCl override", replace: "parts.push(true ? `CrCl override" },
  { id: "R14-5", what: "the baseline SCr is left out of the gist [57.4]",
    find: "  if (foldText(v.baseline)) parts.push(`Baseline SCr ${foldText(v.baseline)}${hi && hi !== foldText(v.baseline) ? `–${hi}` : ''} ${foldText(v.baselineUnit)}`.trim());\n", replace: "" },   // re-anchored v4.7.0 (D44)
  { id: "R14-6", what: "Known AKI is left out of the gist [57.4, 57.8]",
    find: "  if (v.aki) parts.push('Known AKI');\n", replace: "" },
  { id: "R14-7", what: "a set creatinine option is drawn as unset [57.4, 57.8]",
    find: "return parts.length ? { text: parts.join(' · '), set: true } : { text: 'none set', set: false };", replace: "return parts.length ? { text: parts.join(' · '), set: false } : { text: 'none set', set: false };" },
  { id: "R14-8", what: "a changed volume model still reads as the defaults [57.5]",
    find: "const dflt = v.cl === TROUGH_MODEL_DEFAULT && v.vd === TROUGH_MODEL_DEFAULT;", replace: "const dflt = v.cl === TROUGH_MODEL_DEFAULT;" },
  { id: "R14-9", what: "the PK model default drifts from the markup [57.3]",
    find: "const TROUGH_MODEL_DEFAULT = 'vancopk';", replace: "const TROUGH_MODEL_DEFAULT = 'matzke';" },
  { id: "R14-10", what: "a MIC other than 1 is not marked set [57.6]",
    find: "set: mic !== MIC_DEFAULT_TEXT || flags.length > 0 };", replace: "set: flags.length > 0 };" },
  { id: "R14-11", what: "the scope flags ticked are not named [57.6]",
    find: "${flags.length ? flags.join(', ') : 'no scope flags'}", replace: "${'no scope flags'}" },
  { id: "R14-12", what: "amputation segments are not named [57.7]",
    find: "return chosen.length ? { text: chosen.join(' · '), set: true } : { text: 'none', set: false };", replace: "return { text: 'none', set: false };" },
  { id: "R14-13", what: "serial SCr rows read as none entered [57.7]",
    find: "  if (!n) return base ? { text: base, set: true } : { text: 'none entered', set: false };\n", replace: "  if (n >= 0) return base ? { text: base, set: true } : { text: 'none entered', set: false };\n" },   // re-anchored v4.7.0 (D44)
  { id: "R14-14", what: "an override of the current regimen is not named [57.7, 57.8]",
    find: "  if (o === 'auto') return { text: 'current regimen detected from the doses', set: false };", replace: "  if (o) return { text: 'current regimen detected from the doses', set: false };" },
  { id: "R14-15", what: "the profiles' gist counts nothing [57.7, 57.8]",
    find: "  const n = v && v.count > 0 ? v.count : 0;", replace: "  const n = 0;" },
  { id: "R14-16", what: "renderProfileList no longer writes the profiles' gists [57.8]",
    find: "  syncProfileFolds(profiles.length);   // the folded section's gist counts them (D39)\n", replace: "" },
  { id: "R14-17", what: "syncFormFolds writes no gist [57.8]",
    find: "    try { writeFoldGist(f.id, FOLD_GISTS[f.gist](foldValues(f.id))); }", replace: "    try { }" },
  { id: "R14-18", what: "the gist's full-ink mark is never set [57.8]",
    find: "  if (out.classList) out.classList.toggle('is-set', !!g.set);", replace: "  if (out.classList) out.classList.toggle('is-set', false);" },
  { id: "R14-19", what: "typing no longer refreshes the gists [57.9]",
    // Re-anchored in v4.5.0 (D42): the same branch now also marks the suggested tile; only the gists' refresh is removed.
    find: "      if (type !== 'focusout') { try { syncFormFolds(); } catch", replace: "      if (type !== 'focusout') { try { } catch" },
  { id: "R14-20", what: "a profile load leaves the gists stale [57.9]",
    find: "  syncFormFolds();   // the loaded patient in every folded gist (D39); a case import loads through here\n", replace: "" },
  { id: "R14-21", what: "Clear leaves the gists stale [57.9]",
    find: "  syncFormFolds();   // the cleared form's gists (D39)\n", replace: "" },
  { id: "R14-22", what: "a copy across leaves the gists stale [57.9]",
    find: "  clearFormErrors('profile');\n  syncFormFolds();   // a copied value in a folded gist (D39)\n", replace: "  clearFormErrors('profile');\n" },
  { id: "R14-23", what: "a unit switch leaves the gists stale [57.9]",
    find: "  syncFormFolds();   // a gist's creatinine in the unit now shown (D39)\n", replace: "" },
  { id: "R14-24", what: "a refusal no longer opens the fold around its field [57.10]",
    find: "  out.opened = [out.focus].concat(out.marks).reduce((acc, el) => acc.concat(openFoldsAround(el)), []);", replace: "  out.opened = [];" },
  { id: "R14-25", what: "only the innermost fold opens [57.10]",
    find: "    d = up && typeof up.closest === 'function' ? up.closest('details') : null;", replace: "    d = null;" },
  { id: "R14-26", what: "the error link focuses a field in a fold closed since [57.10]",
    find: "  openFoldsAround(el);   // closed again since the refusal (D39): open before focusing\n", replace: "" },
  { id: "R14-27", what: "after a hold the start is announced \"Then Starting regimen\" again [57.11]",
    find: "`${first} Then ${thenJoined(what)}`", replace: "`${first} Then ${what}`" },
  { id: "R14-28", what: "a fold opens by default [57.2]",
    find: "<details class=\"form-fold\" id=\"b-fold-target\">", replace: "<details class=\"form-fold\" id=\"b-fold-target\" open>" },
  { id: "R14-29", what: "an input is added to a fold without a gist entry [57.2]",
    find: "{ id: 'b-fold-course',   gist: 'courseFoldGist',   inputs: ['b-regimen-override', 'b-regimen-custom'], other: [] },", replace: "{ id: 'b-fold-course',   gist: 'courseFoldGist',   inputs: ['b-regimen-override'], other: [] }," },
  { id: "R14-30", what: "a default changes under the fold [57.3]",
    find: "<input type=\"number\" id=\"b-mic\" value=\"1\" min=\"0.5\" max=\"2\" step=\"0.5\">", replace: "<input type=\"number\" id=\"b-mic\" value=\"2\" min=\"0.5\" max=\"2\" step=\"0.5\">" },
  { id: "R14-31", what: "the model tiles stack in one column on a phone again [57.12]",
    find: "  /* Two by two at every width since v4.3.0 (D39)", replace: "  @media (max-width: 420px) { .model-grid { grid-template-columns: 1fr; } }\n  /* Two by two at every width since v4.3.0 (D39)" },
  // ── v4.3.1: the deferred fixes (SUITE 58) ──
  { id: "R15-1", what: "the band's key stays on beside an empty chart [58.3]",
    find: "if (bandKey) bandKey.style.display = allDoses.length ? '' : 'none';", replace: "if (bandKey) bandKey.style.display = '';" },
  { id: "R15-2", what: "the band's key shows at first render for a severe-renal start [58.3]",
    find: "id=\"b-band-legend\"${start && r.lowCrClHold ? ' style=\"display:none\"' : ''}", replace: "id=\"b-band-legend\"" },
  { id: "R15-3", what: "the methods bar can wrap three and one again (a third of the bar as the least track) [58.4]",
    find: "minmax(clamp(25%, (560px - 100%) * 999, 50%), 1fr)", replace: "minmax(clamp(25%, (560px - 100%) * 999, 33%), 1fr)" },
  { id: "R15-4", what: "the grid rule reaches the two-button scenario bar again [58.4]",
    find: ".calc-mode-bar[aria-label=\"Calculation mode\"] { display: grid;", replace: ".calc-mode-bar { display: grid;" },
  { id: "R15-5", what: "a start forms without a height (readBayesPatient no longer needs one) [58.1]",
    find: "if (!(age > 0) || !(scr > 0) || !(tbw > 0) || !(ht > 0)) return null;", replace: "if (!(age > 0) || !(scr > 0) || !(tbw > 0)) return null;" },
  { id: "R15-6", what: "the version falls back to 4.3.0 [58.5]",
    find: "const APP_VERSION = '4.9.0';", replace: "const APP_VERSION = '4.3.0';" },
  // ── v4.4.0: Fit vs measured, clinical reading first (SUITE 59) ──
  { id: "R16-1", what: "the closed line says the miss the wrong way round [59.1, 59.5]",
    find: "${many ? 'A level' : 'Level'} ${fd.worst.resid > 0 ? 'higher' : 'lower'} than predicted", replace: "${many ? 'A level' : 'Level'} ${fd.worst.resid > 0 ? 'lower' : 'higher'} than predicted" },
  { id: "R16-2", what: "the interpretation says \"probably\" instead of \"may\" [59.3]",
    find: "out.push(`This may indicate that the patient\\'s vancomycin clearance is", replace: "out.push(`This probably means that the patient\\'s vancomycin clearance is" },
  { id: "R16-3", what: "the Advanced PK explanation opens by default [59.2]",
    find: "<details class=\"ev-adv\">", replace: "<details class=\"ev-adv\" open>" },
  { id: "R16-4", what: "the action list stops quoting the Next line [59.4, 59.6]",
    find: "if (step) items.push(`${escHtml(step)} <span class=\"vx-muted\">(the Next line at the top)</span>`);", replace: "" },
  { id: "R16-5", what: "k82's chosen time no longer moves the action list [59.7]",
    find: "if (fa && ctx.fd) fa.innerHTML = fitActionHTML(ctx.fd, ctx.conf, step, fitActionAsks(ctx, plan));", replace: "" },
  { id: "R16-6", what: "\"exposure remains uncertain\" under High confidence [59.5]",
    find: "if (conf && conf.rank >= 1 && why.length) out.push(", replace: "if (why.length) out.push(" },
  { id: "R16-7", what: "\"re-run the fit\" whether or not the Next line asks for a level [59.6]",
    find: "if (step && asks) items.push(", replace: "if (step) items.push(" },
  { id: "R16-8", what: "on dialysis the clearance is said to come from renal function [59.5]",
    find: "const basis = dial ? 'than the model predicts for this patient' : 'than predicted from the entered renal function';", replace: "const basis = 'than predicted from the entered renal function';" },
  { id: "R16-9", what: "the version falls back to 4.3.1 [59.9, 60.14]",
    find: "const APP_VERSION = '4.9.0';", replace: "const APP_VERSION = '4.3.1';" },
  // v4.5.0 (D42): the suggested model follows the MHHS flow chart; the quiet pre-level line on Buelga.
  { id: "R17-1", what: "vasopressors no longer route [60.1, 60.9]", find: "  } else if (rt.vaso) {", replace: "  } else if (false && rt.vaso) {" },
  { id: "R17-2", what: "pregnancy no longer routes [60.1]", find: "  } else if (rt.pregnant) {", replace: "  } else if (false && rt.pregnant) {" },
  { id: "R17-3", what: "SCr above 6 no longer goes to one-time doses [60.1, 60.3]", find: "scr > MHHS_LEVELS_ONLY_SCR_MGDL + 1e-9)", replace: "scr > MHHS_LEVELS_ONLY_SCR_MGDL + 100)" },
  { id: "R17-4", what: "the levels-only threshold moves to 7 [60.1]", find: "const MHHS_LEVELS_ONLY_SCR_MGDL = 6;", replace: "const MHHS_LEVELS_ONLY_SCR_MGDL = 7;" },
  { id: "R17-5", what: "unstable renal function no longer routes [60.1, 60.9]", find: "  } else if (renal.unstable || aki.on) {", replace: "  } else if ((false && renal.unstable) || aki.on) {" },   // re-anchored v4.7.0 (D44)
  { id: "R17-6", what: "the absolute rise becomes 0.6 mg/dL [60.2]", find: "const MHHS_UNSTABLE_RISE_MGDL = 0.5;", replace: "const MHHS_UNSTABLE_RISE_MGDL = 0.6;" },
  { id: "R17-7", what: "the fractional rise becomes 60% [60.2]", find: "const MHHS_UNSTABLE_RISE_FRACTION = 0.5;", replace: "const MHHS_UNSTABLE_RISE_FRACTION = 0.6;" },
  { id: "R17-8", what: "the baseline is the first reading, not the lowest [60.2]", find: "const newest = newestVal, baseline = Math.min(...earlier);", replace: "const newest = newestVal, baseline = earlier[0];" },   // re-anchored v4.7.0 (D44)
  { id: "R17-9", what: "SCr exactly 3 stays on the 1-compartment model [60.1]", find: "scr >= MHHS_ONE_COMP_MAX_SCR_MGDL - 1e-9", replace: "scr > MHHS_ONE_COMP_MAX_SCR_MGDL + 1e-9" },
  { id: "R17-10", what: "vasopressors outrank haemodialysis [60.1]", find: "  if (onHD) {\n    // First, ahead", replace: "  if (onHD && !rt.vaso) {\n    // First, ahead" },
  { id: "R17-11", what: "a fall counts as a rise [60.2]", find: "const rise = newest - baseline,", replace: "const rise = Math.abs(newest - baseline)," },
  { id: "R17-12", what: "the banner drops the class-3 caution under one-time doses [60.3]", find: "  if (rec.recommended === 'gotihd') {\n    // the suggestion", replace: "  if (rec.recommended === 'gotihd' || !rec.recommended) {\n    // the suggestion" },
  { id: "R17-13", what: "the mismatch line drops the class-3 caution under one-time doses [60.3]", find: "  if (!rec || rec.recommended === 'gotihd' || model === 'gotihd') return null;", replace: "  if (!rec || !rec.recommended || rec.recommended === 'gotihd' || model === 'gotihd') return null;" },
  { id: "R17-27", what: "the quiet line shows under the severe-renal hold [60.12]", find: "!isHD && !r.lowCrClHold && agPrior ?", replace: "!isHD && agPrior ?" },
  { id: "R17-14", what: "ICU routes to Goti again [60.3]", find: "  } else if (rt.vaso) {", replace: "  } else if (rt.vaso || isICU) {" },
  { id: "R17-15", what: "the quiet line shows on every model [60.11]", find: "if (!ag || !ag.rows || activeModel !== 'buelga' || !rec", replace: "if (!ag || !ag.rows || !rec" },
  { id: "R17-16", what: "a continuous infusion is read as an hourly dose [60.13]", find: "rec.ci ? (rec.rateMgH > 0 ? rec.rateMgH * 24 : null)", replace: "rec.ci ? (rec.rateMgH > 0 ? rec.rateMgH : null)" },
  { id: "R17-17", what: "a comparator Goti row is used [60.12]", find: "r.key === k && !r.comparator && r.CL > 0", replace: "r.key === k && r.CL > 0" },
  { id: "R17-18", what: "the line reads the fitted comparison [60.12]", find: "const preModels = !isHD && !r.lowCrClHold && agPrior ? preLevelModelsText(agPrior,", replace: "const preModels = !isHD && !r.lowCrClHold && agRun ? preLevelModelsText(agRun," },
  { id: "R17-19", what: "the Copy summary drops the line [60.13]", find: "+ alertsSentence(alertList) + (preModels ? ' ' + preModels : '');", replace: "+ alertsSentence(alertList);" },
  { id: "R17-20", what: "the vasopressor box leaves the fingerprint [60.8]", find: "      vaso: !!(document.getElementById('b-vaso') || {}).checked,   // v4.5.0", replace: "      // v4.5.0" },
  { id: "R17-21", what: "the vasopressor box is not restored [60.8]", find: "vasoCb.checked = !!s.demographics.vaso;", replace: "vasoCb.checked = false;" },
  { id: "R17-22", what: "the route ignores the newest serial creatinine [60.7]", find: "scr: newest != null ? newest : (", replace: "scr: (" },
  { id: "R17-23", what: "the pregnancy box is not the one read [60.7]", find: "pregnant: !!(document.getElementById('b-scope-pregnancy')", replace: "pregnant: !!(document.getElementById('b-scope-ecmo')" },
  { id: "R17-24", what: "the tile mark no longer follows every input [60.9]", find: "\n        try { markSuggestedModel(); } catch (e) { /* display only: the suggested tile follows every input (D42) */ } }", replace: " }" },
  { id: "R17-25", what: "runBayesian forgets the route [60.7, 40.9]", find: "sessions.length > 0, readModelRoute());", replace: "sessions.length > 0);" },
  { id: "R17-26", what: "the version goes back to 4.4.0 [60.14]", find: "const APP_VERSION = '4.9.0';", replace: "const APP_VERSION = '4.4.0';" },
  // v4.6.0 (D43): a 2 g dose only when nothing smaller works (the user's ruling U23).
  { id: "R18-1", what: "the first regimen no longer prefers an in-band dose below 2 g [61.2, 61.4]", find: "const pool = below2g.length && (bestTieSafe(below2g) || !bestTieSafe(inBand)) ? below2g", replace: "const pool = false ? below2g" },
  { id: "R18-2", what: "a change no longer prefers a dose below 2 g [43.4, 43.19, 61.5]", find: "  if (pool.some(c => c.dose < AUC_DOSE_MAX_PER_DOSE_MG)) pool = pool.filter(c => c.dose < AUC_DOSE_MAX_PER_DOSE_MG);\n", replace: "" },
  { id: "R18-3", what: "the first-regimen rule leaves the band: all admissible regimens below 2 g compete [61.3]", find: "const below2g = inBand.filter(r => r.dose < AUC_DOSE_MAX_PER_DOSE_MG);", replace: "const below2g = admissible.filter(r => r.dose < AUC_DOSE_MAX_PER_DOSE_MG);" },
  { id: "R18-4", what: "a change prefers below 2 g before the margin, so it can lose the change that earns its place [61.5]", find: "  if (!cur.unsafe) pool = pool.filter(c => c.dots >= cur.dots + (cur.inBand ? CONTINUE_MARGIN_DOTS : 1));\n  // U23 (D43): among the changes that already earn their place, a 2 g dose only when none below it remains.\n  if (pool.some(c => c.dose < AUC_DOSE_MAX_PER_DOSE_MG)) pool = pool.filter(c => c.dose < AUC_DOSE_MAX_PER_DOSE_MG);", replace: "  if (pool.some(c => c.dose < AUC_DOSE_MAX_PER_DOSE_MG)) pool = pool.filter(c => c.dose < AUC_DOSE_MAX_PER_DOSE_MG);\n  if (!cur.unsafe) pool = pool.filter(c => c.dots >= cur.dots + (cur.inBand ? CONTINUE_MARGIN_DOTS : 1));" },
  { id: "R18-6", what: "the 2 g filter ignores the trough-20 floor: 1 g q24h at trough 21 beats 2 g q48h at 17.8 (the final review's C1) [61.7]", find: "below2g.length && (bestTieSafe(below2g) || !bestTieSafe(inBand)) ? below2g", replace: "below2g.length ? below2g" },
  { id: "R18-7", what: "the floor's check reads any trough, not the best exposure's [61.7]", find: "return p.some(r => err(r) - m < 1e-9 && !(Number.isFinite(r.Ctrough) && r.Ctrough >= TROUGH_HIGH_MGL));", replace: "return p.some(r => !(Number.isFinite(r.Ctrough) && r.Ctrough >= TROUGH_HIGH_MGL));" },
  { id: "R18-5", what: "the version stays 4.5.0 [61.6]", find: "const APP_VERSION = '4.9.0';", replace: "const APP_VERSION = '4.5.0';" },  // v4.7.0 (D44): baseline creatinine, KDIGO AKI staging and an early level (the user's design, U26).
  { id: "R19-1", what: "stage 2 against a baseline is lost (2.0x reads stage 1) [62.1]", find: "foldAtLeast(fold, KDIGO_FOLD[1]) ? 2 : foldAtLeast(fold, KDIGO_FOLD[0]) ? 1 : 0;", replace: "foldAtLeast(fold, KDIGO_FOLD[2]) ? 2 : foldAtLeast(fold, KDIGO_FOLD[0]) ? 1 : 0;" },
  { id: "R19-2", what: "4.0 mg/dL is stage 3 without an AKI [62.1]", find: "if (st >= 1 && scrAtLeast(scr, KDIGO_STAGE3_SCR_MGDL)) st = 3;", replace: "if (scrAtLeast(scr, KDIGO_STAGE3_SCR_MGDL)) st = 3;" },
  { id: "R19-3", what: "a range flags at its lower end, not its upper (the user, 2026-12-21) [62.2, 62.5]", find: "return { on: stage >= 1, stage, stageMax,", replace: "return { on: stageMax >= 1, stage, stageMax," },
  { id: "R19-4", what: "the serial stage no longer counts [62.2]", find: "const stage = Math.max(serialStage, baselineStage.hi), stageMax = Math.max(serialStage, baselineStage.lo);", replace: "const stage = baselineStage.hi, stageMax = baselineStage.lo;" },
  { id: "R19-5", what: "the newest creatinine is the main field even with serial readings [62.2]", find: "const newest = rs.length ? rs[rs.length - 1].scr : (Number.isFinite(scrNow)", replace: "const newest = (Number.isFinite(scrNow)" },
  { id: "R19-6", what: "the entered baseline does not feed the MHHS rise [62.3]", find: ".concat(base != null ? [base] : []);", replace: ".concat([]);" },
  { id: "R19-7", what: "the MHHS rise reads the baseline's lower end [62.3]", find: "const base = entered && entered.hi > 0 ? entered.hi : null;", replace: "const base = entered && entered.hi > 0 ? entered.lo : null;" },
  { id: "R19-8", what: "an AKI no longer routes to Goti [62.4]", find: "} else if (renal.unstable || aki.on) {", replace: "} else if (renal.unstable) {" },
  { id: "R19-9", what: "the answer carries no AKI caution [62.5, 62.12]", find: "  if (p.aki && p.aki.on) out.push({ tier: 'caution', word: 'AKI',", replace: "  if (false) out.push({ tier: 'caution', word: 'AKI'," },
  { id: "R19-10", what: "the lag reads the wrong way [62.5]", find: "return a && a.direction === 'falling'", replace: "return a && a.direction === 'rising'" },
  { id: "R19-11", what: "the early level is asked for with a level already in, whenever drawn [62.6]", find: "} else if (f.aki && f.aki.on && (f.akiAwait !== undefined ? f.akiAwait : n === 0)) {", replace: "} else if (f.aki && f.aki.on) {" },
  { id: "R19-12", what: "the early level's dose is swapped (3rd on q24h, 2nd on q12h) [62.6, 62.7]", find: "? AKI_EARLY_LEVEL_DOSE_LONG_TAU : AKI_EARLY_LEVEL_DOSE_SHORT_TAU;", replace: "? AKI_EARLY_LEVEL_DOSE_SHORT_TAU : AKI_EARLY_LEVEL_DOSE_LONG_TAU;" },
  { id: "R19-13", what: "the early level's timing ignores the AKI [62.7]", find: "const k = akiAwait ? akiEarlyLevelDose(rec.tau) : 2;", replace: "const k = 2;" },
  { id: "R19-14", what: "a reversed range is not ordered [62.9]", find: "return { lo: Math.min(lo, h), hi: Math.max(lo, h) };", replace: "return { lo, hi: h };" },
  { id: "R19-15", what: "the fold gist drops the range's upper end [62.8]", find: "const base = lo ? `baseline ${lo}${hi && hi !== lo ? `–${hi}` : ''}", replace: "const base = lo ? `baseline ${lo}${false ? `–${hi}` : ''}" },
  { id: "R19-16", what: "runBayesian never assesses an AKI [62.12]", find: "r.aki = !isHD && bayesRrt() === 'none' ? akiAssessment(", replace: "r.aki = false ? akiAssessment(" },
  { id: "R19-17", what: "the Next line is not told of the AKI [62.12]", find: "aki: r && r.aki ? r.aki : null,   // v4.7.0 (D44)", replace: "aki: null," },
  { id: "R19-18", what: "the Trough banner names no stage 2 or 3 [53.4, 62.10]", find: "(KDIGO Stage ${stage}${stageMax > stage ? `–${stageMax}` : ''})`", replace: "(KDIGO Stage 1)`" },
  { id: "R19-19", what: "the version stays 4.6.0 [62.11]", find: "const APP_VERSION = '4.9.0';", replace: "const APP_VERSION = '4.6.0';" },
  { id: "R19-20", what: "a resolved AKI earlier in the history flags now (the history's highest stage) [62.15]", find: "const serialStage = rs.length >= 2 ? kdigoStageAt(rs, rs[rs.length - 1]) : 0;", replace: "const serialStage = rs.length >= 2 ? kdigoStage(rs) : 0;" },
  { id: "R19-21", what: "a dip of assay noise reads as falling [62.16]", find: "direction: newest != null && !scrAtLeast(peak - newest, KDIGO_ABS_RISE_MGDL) ? 'rising' : 'falling' };", replace: "direction: newest != null && newest >= peak - 1e-9 ? 'rising' : 'falling' };" },
  { id: "R19-22", what: "an exact fold typed in µmol/L loses a stage (no host-rounding tolerance) [62.17]", find: "const SCR_HOST_ROUND_REL = 1e-3;", replace: "const SCR_HOST_ROUND_REL = 1e-9;" },
  { id: "R19-23", what: "a level from before the AKI answers the early level [62.18]", find: "return !(r.levels || []).some(l => a.scrTimeH == null || l.timeH >= a.scrTimeH);", replace: "return !(r.levels || []).length;" },
  { id: "R19-24", what: "the early level's time turns into a peak after earlier late levels [62.18]", find: "if (!akiAwait && late.length && late.every(Boolean)) {", replace: "if (late.length && late.every(Boolean)) {" },
  { id: "R19-25", what: "a typed baseline gains an upper end it was not entered with [62.13]", find: "    if (BASELINE_PAIR.indexOf(f.key) >= 0 && !pairEmpty) continue;\n", replace: "" },
  { id: "R19-26", what: "the baseline is not shared [62.13]", find: "  { key:'scrBaselineHi', trough:'scr-baseline-hi', bayes:'b-scr-baseline-hi', label:'baseline SCr, upper end' },\n", replace: "" },
  { id: "R19-27", what: "the Trough banner flags a range at its lower end [62.14]", find: "const baseline = range ? range.hi : 0;", replace: "const baseline = range ? range.lo : 0;" },
  { id: "R19-28", what: "typing the main creatinine leaves the AKI badge stale [62.19]", find: "  try { updateScrTrendDisplay(); } catch (e) { /* the AKI badge reads the main creatinine too (D44, final review 7) */ }\n", replace: "" },
  { id: "R19-29", what: "the Trough fold gist drops the range's upper end [62.14]", find: "${hi && hi !== foldText(v.baseline) ? `–${hi}` : ''} ${foldText(v.baselineUnit)}", replace: "${''} ${foldText(v.baselineUnit)}" },
  { id: "R19-30", what: "the Trough banner's early level reads the wrong dose (U26 from its constants) [62.20]", find: "${ORD[AKI_EARLY_LEVEL_DOSE_SHORT_TAU]} on shorter intervals.", replace: "${ORD[AKI_EARLY_LEVEL_DOSE_LONG_TAU]} on shorter intervals." },
  // ── v4.8.0 (D45): a session between the newest level and the dose ──
  { id: "R20-1", what: "a session ending exactly at the newest level counts as after it [63.4]", find: "x.endH > lv.timeH + 1e-9 && x.endH <= tH + 1e-9", replace: "x.endH >= lv.timeH - 1e-9 && x.endH <= tH + 1e-9" },
  { id: "R20-2", what: "a session not yet over by the read time counts [63.4]", find: "x.endH > lv.timeH + 1e-9 && x.endH <= tH + 1e-9", replace: "x.endH > lv.timeH + 1e-9 && x.startH <= tH + 1e-9" },
  { id: "R20-3", what: "the oldest level decides, not the newest [63.4]", find: "(!a || l.timeH > a.timeH ? l : a)", replace: "(!a || l.timeH < a.timeH ? l : a)" },
  { id: "R20-4", what: "the earliest qualifying session is named, not the latest [63.4]", find: ".sort((a, b) => a.endH - b.endH).pop();", replace: ".sort((a, b) => b.endH - a.endH).pop();" },
  { id: "R20-5", what: "the assumed session the one-time dose follows is ignored [37.29]", find: "const unseen = hdSessionAfterLevel(r, doseAtH, assumedAfter);", replace: "const unseen = hdSessionAfterLevel(r, doseAtH, null);" },
  { id: "R20-6", what: "the scheduled answer reads across the session [63.2]", find: "  const unseen = hdSessionAfterLevel(r, doseAtH);\n  if (unseen) return", replace: "  const unseen = null;\n  if (unseen) return" },
  { id: "R20-7", what: "a one-time answer across the session is sized as before [63.1]", find: ": preAbove ? { kind: 'hold', reason: 'pre-above' } : { kind: 'unsized', reason: 'unseen' };", replace: ": preAbove ? { kind: 'hold', reason: 'pre-above' } : { kind: 'hold', reason: 'in' };" },
  { id: "R20-8", what: "the above-20 rule loses to the not-sized answer [63.5]", find: ": preAbove ? { kind: 'hold', reason: 'pre-above' } : { kind: 'unsized', reason: 'unseen' };", replace: ": { kind: 'unsized', reason: 'unseen' };" },
  { id: "R20-9", what: "a planned dose is replaced, not read [63.10, 37.18]", find: "const kind = plannedInWindow.length ? { kind: 'planned', reason: '' }", replace: "const kind = false ? { kind: 'planned', reason: '' }" },
  { id: "R20-10", what: "the Pre-HD read-out reads across the session [63.8]", find: "const nextPre = next && !nextPreUnseen ? predictFittedAt(r, next.startH) : null;", replace: "const nextPre = next ? predictFittedAt(r, next.startH) : null;" },
  { id: "R20-11", what: "a post-HD level waits less than the fit's redistribution window [63.1]", find: "waitH: g ? Math.ceil(hdRedistributionWindowH(g.k10, g.k12, g.k21)) : 0,", replace: "waitH: g ? Math.floor(hdRedistributionWindowH(g.k10, g.k12, g.k21)) : 0," },
  { id: "R20-12", what: "the curve figure is read at the session start, not its end [63.1]", find: "curveEnd: predictFittedAt(r, unseen.endH)", replace: "curveEnd: predictFittedAt(r, unseen.startH)" },
  { id: "R20-13", what: "the Rec 13 reference shows the low dialyser as the high one [63.6]", find: "${fmtDose(rec.ref13.low.md[0])} with a low-permeability one", replace: "${fmtDose(rec.ref13.high.md[0])} with a low-permeability one" },
  { id: "R20-14", what: "the repeats lose their caveat where D46 is not engaged [63.9]", find: ": 'The sessions between remove no drug in the model; measured pre-HD levels will run lower (D45).'}</p>`", replace: ": ''}</p>`" },
  { id: "R20-15", what: "a one-time not-sized answer renders the old hold [63.6]", find: "  if (rec.kind === 'unsized') return missed + hdUnsizedHTML(rec) + giveRowSet + basis;\n", replace: "" },
  { id: "R20-16", what: "the version stays 4.7.0 [63.11]", find: "const APP_VERSION = '4.9.0';", replace: "const APP_VERSION = '4.7.0';" },
  // ── v4.9.0 (D46): the session-aware HD model ──
  { id: "R21-1", what: "the dialyser clearance is not Hui's 3.86 [64.1]", find: "const CLHD_SESSION_LH = 3.86;", replace: "const CLHD_SESSION_LH = 4.16;" },
  { id: "R21-2", what: "the session clearance is not added to the fit's own [64.3]", find: "const m = (CL + c) / CL, segs", replace: "const m = c / CL, segs" },
  { id: "R21-3", what: "the session window runs one session too long [64.2]", find: "for (const w of merged) segs.push({ fromH: w.s, m }, { fromH: w.e, m: 1 });", replace: "for (const w of merged) segs.push({ fromH: w.s, m });" },
  { id: "R21-4", what: "overlapping sessions apply the clearance twice [64.2]", find: "if (w.s <= last.e) last.e = Math.max(last.e, w.e); else merged.push(w); }", replace: "merged.push(w); }" },
  { id: "R21-5", what: "a zero-length session still removes drug [64.2]", find: "x.endH > x.startH)\n    .map(x => ({ s: x.startH, e: x.endH }))", replace: "x.endH >= x.startH)\n    .map(x => ({ s: x.startH, e: x.endH }))" },
  { id: "R21-6", what: "a creatinine schedule loses to the session schedule [54.8, 64.5]", find: "const useSched = sched || hdSessionSched(hdSessions, CL);", replace: "const useSched = hdSessionSched(hdSessions, CL) || sched;" },
  { id: "R21-7", what: "the schedule is built once at the population clearance, not per candidate [64.7]", find: "const useSched = sched || hdSessionSched(hdSessions, CL);", replace: "const useSched = sched || hdSessionSched(hdSessions, TVCL);" },
  { id: "R21-8", what: "the fitted curve ignores the session schedule [64.8]", find: "  return g ? predictConc2compSched(r.doses, tH, g.k10, g.k12, g.k21, g.Vc, fitSchedOf(r))", replace: "  return g ? predictConc2compSched(r.doses, tH, g.k10, g.k12, g.k21, g.Vc, r.clSched || null)" },
  { id: "R21-9", what: "fitSchedOf forgets the session schedule [64.8]", find: "function fitSchedOf(r) { return (r && (r.clSched || r.hdSched)) || null; }", replace: "function fitSchedOf(r) { return (r && r.clSched) || null; }" },
  { id: "R21-10", what: "an assumed session counts as one the model accounted for [64.10]", find: "if (!hit.assumed && r.hdSched) return null;", replace: "if (r.hdSched) return null;" },
  { id: "R21-11", what: "a logged session is still refused although the fit carried its clearance [64.9]", find: "if (!hit.assumed && r.hdSched) return null;", replace: "if (false) return null;" },
  { id: "R21-12", what: "the result's schedule is built at the population clearance [64.9]", find: "hdSched: hdSessionSched(hdFitSessions, CL_ind), hdSessionAware: !!hdFitSessions,", replace: "hdSched: hdSessionSched(hdFitSessions, CL_pop), hdSessionAware: !!hdFitSessions," },
  { id: "R21-13", what: "sessions enter the fit off dialysis too [64.6]", find: "const hdFitSessions = bState.dial && (sessions || []).length ? sessions : null;", replace: "const hdFitSessions = (sessions || []).length ? sessions : null;" },
  { id: "R21-14", what: "the modified model is presented as Goti 2018 [64.1]", find: "return sessionAware ? 'Goti 2018 + session clearance (modified)' : 'Goti 2018';", replace: "return 'Goti 2018';" },
  { id: "R21-15", what: "the one-time answer hides which model sized it [64.9]", find: "  const basis = `<p class=\"vx-hd-basis vx-muted\">${rec.sessionAware\n      ? 'On a <strong>modified</strong> Goti-HD fit \\u2014 Goti 2018\\u2019s parameters with Hui 2019\\u2019s dialyser clearance (3.86 L/h) running through each logged session, so the model removes drug during each logged session (not Goti 2018, and not clinically validated)'\n      : 'On the averaged Goti-HD fit (Goti 2018, the dialysis model DoseMeRx also offers)'}; one-time: no schedule logged. Sized to the middle of ${range} mg/L (Rybak 2020 Rec 14).${asOf}</p>`;", replace: "  const basis = `<p class=\"vx-hd-basis vx-muted\">${false\n      ? 'On a <strong>modified</strong> Goti-HD fit \\u2014 Goti 2018\\u2019s parameters with Hui 2019\\u2019s dialyser clearance (3.86 L/h) running through each logged session, so the model removes drug during each logged session (not Goti 2018, and not clinically validated)'\n      : 'On the averaged Goti-HD fit (Goti 2018, the dialysis model DoseMeRx also offers)'}; one-time: no schedule logged. Sized to the middle of ${range} mg/L (Rybak 2020 Rec 14).${asOf}</p>`;" },
  { id: "R21-16", what: "the version stays 4.8.0 [64.11]", find: "const APP_VERSION = '4.9.0';", replace: "const APP_VERSION = '4.8.0';" },
  { id: "R21-17", what: "the repeats still say the sessions between remove nothing [64.12]", find: "        ? 'Each session between removes drug in the model (Hui 2019, 3.86 L/h), so these are predictions of a modified model, not of Goti 2018 \\u2014 confirm them with a measured pre-HD level (D46).'", replace: "        ? 'The sessions between remove no drug in the model.'" },
  { id: "R21-18", what: "an unlogged session is blamed on the model, not on the log [64.13]", find: "        ? 'That session is not one of the logged ones, so the model removes nothing across it (it only applies the session clearance to sessions you have entered)'", replace: "        ? 'Goti-HD removes no drug during a session'" },
  { id: "R21-19", what: "the refusal does not say to log the session [64.13]", find: "${rec.sessionAware ? ' Enter that session under Haemodialysis sessions and the dose is sized again.' : ''}", replace: "${''}" },
];

const SUITES = ['phase2d_validation.cjs', 'phase3_simulation.cjs', 'phase4_regimen_validation.cjs'];
const DEFAULT_SUITE_TIMEOUT_MS = 300000;

// ─── Runner ────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const o = { only: null, list: false, jobs: 4, timeoutMs: DEFAULT_SUITE_TIMEOUT_MS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') o.list = true;
    else if (a === '--only') o.only = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--jobs') o.jobs = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (a === '--timeout-ms') {
      o.timeoutMs = parseInt(argv[++i], 10);
      if (!(o.timeoutMs > 0)) { console.error('mutation: --timeout-ms needs a positive number of milliseconds'); process.exit(2); }
    }
    else { console.error(`mutation: unknown argument ${a}`); process.exit(2); }
  }
  return o;
}

function runSuite(suite, mutant, timeoutMs) {
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env, { [ENV_KEY]: JSON.stringify({ id: mutant.id, file: APP, find: mutant.find, replace: mutant.replace }) });
    const child = cp.spawn(process.execPath, ['--require', __filename, path.join(ROOT, suite)], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      // The first failing test line, for the record (phase2d "✗  name", phase3/4 their own markers).
      const failLine = (out.split('\n').find(l => /^\s*(✗|FAIL\b|❌)/.test(l)) || '').trim().slice(0, 140);
      resolve({ suite, code, timedOut, failLine, out });
    });
  });
}

// A failing suite kills the mutant. A suite that ran out of time proves nothing (it may have
// hung on the mutation, or the machine may be slow), so the mutant is TIMEOUT and the run fails.
async function runMutant(m, timeoutMs) {
  for (const s of SUITES) {
    const r = await runSuite(s, m, timeoutMs);
    if (r.timedOut) return { outcome: 'TIMEOUT', by: s, how: `no result within ${timeoutMs} ms` };
    if (r.code !== 0) return { outcome: 'killed', by: s, how: r.failLine || `exit ${r.code}` };
  }
  return { outcome: 'SURVIVED' };
}

async function pool(items, jobs, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; results[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, worker));
  return results;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const ids = new Set();
  for (const m of MUTANTS) { if (ids.has(m.id)) { console.error(`mutation: duplicate id ${m.id}`); process.exit(2); } ids.add(m.id); }
  let list = MUTANTS;
  if (o.only) {
    if (!o.only.length) { console.error('mutation: --only selected no mutants. Name at least one id (see --list).'); process.exit(2); }
    const unknown = o.only.filter(id => !ids.has(id));
    if (unknown.length) { console.error(`mutation: unknown mutant id(s): ${unknown.join(', ')}`); process.exit(2); }
    list = MUTANTS.filter(m => o.only.includes(m.id));
  }
  if (!list.length) { console.error('mutation: no mutants selected; an empty run proves nothing.'); return 2; }
  if (o.list) { list.forEach(m => console.log(`${m.id.padEnd(7)} ${m.what}`)); return 0; }

  // Every find string must occur exactly once, and change something, before anything runs.
  const text = fs.readFileSync(APP, 'utf8');
  const bad = [];
  for (const m of list) {
    const n = text.split(m.find).length - 1;
    if (!m.find) bad.push(`${m.id}: empty find string`);
    else if (n !== 1) bad.push(`${m.id}: find string occurs ${n} times in index.html (must be exactly 1): ${JSON.stringify(m.find.slice(0, 100))}`);
    else if (m.find === m.replace) bad.push(`${m.id}: replacement is identical to the find string`);
  }
  if (bad.length) {
    console.error('mutation: the mutant list no longer matches index.html. Update the mutants; never drop one silently.');
    bad.forEach(b => console.error('  ' + b));
    return 2;
  }

  // Baseline: the unmutated file through the same preload must pass every suite.
  const base = await pool(SUITES, SUITES.length, (s) => runSuite(s, { id: 'baseline', find: '', replace: '' }, Math.max(o.timeoutMs, DEFAULT_SUITE_TIMEOUT_MS)));
  const baseFail = base.filter(r => r.timedOut || r.code !== 0);
  if (baseFail.length) {
    console.error('mutation: the unmutated baseline fails, so no mutant result would mean anything:');
    baseFail.forEach(r => console.error(`  ${r.suite}: ${r.timedOut ? 'timeout' : 'exit ' + r.code} ${r.failLine}`));
    return 2;
  }
  console.log(`baseline: ${SUITES.join(', ')} pass unmutated. ${list.length} mutants, ${o.jobs} at a time.`);

  const t0 = Date.now();
  const res = await pool(list, o.jobs, (m) => runMutant(m, o.timeoutMs));
  const n = { killed: 0, SURVIVED: 0, TIMEOUT: 0 };
  list.forEach((m, i) => {
    const r = res[i];
    n[r.outcome]++;
    if (r.outcome === 'killed') console.log(`killed    ${m.id.padEnd(7)} ${m.what}  [${r.by}: ${r.how}]`);
    else if (r.outcome === 'TIMEOUT') console.log(`TIMEOUT   ${m.id.padEnd(7)} ${m.what}  [${r.by}: ${r.how}; not proven killed]`);
    else console.log(`SURVIVED  ${m.id.padEnd(7)} ${m.what}`);
  });
  console.log(`\n${n.killed} of ${list.length} killed, ${n.SURVIVED} survived, ${n.TIMEOUT} timed out (${((Date.now() - t0) / 1000).toFixed(0)} s).`);
  return (n.killed === list.length) ? 0 : 1;
}

main().then(code => process.exit(code), (e) => { console.error(e && e.stack || e); process.exit(2); });
