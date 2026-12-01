'use strict';
// ════════════════════════════════════════════════════════════════════════
// Shared constant extractor for the validation harness.  (audit finding P3)
//
// THE PROBLEM THIS SOLVES
// The three validation suites run the shipped engine inside a Node `vm`, which
// is right — they test index.html rather than a copy. But `const` and `let`
// declared inside a vm context are NOT exposed as sandbox properties, so each
// suite used to re-declare the model constants by hand:
//
//     const OMEGA2_CL_BUELGA = 0.122;   // <- a copy, in three files
//
// Change the constant in index.html and every suite keeps testing the old
// value, green, forever. That is exactly what happened: the Buelga prior was
// replaced with the verified published model and all three suites would have
// carried on asserting against the retired numbers.
//
// THE FIX
// Parse the literals straight out of the source text and throw if one is
// missing. A renamed or deleted constant now fails loudly instead of silently
// testing a ghost.
// ════════════════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');

const APP_PATH = path.join(__dirname, 'index.html');

function readAppSource() {
  return fs.readFileSync(APP_PATH, 'utf8');
}

// Pull `const NAME = <number>;` out of the source. Throws if absent.
// Anchored to the start of a line and case-sensitive (review 2026-11-13): an
// unanchored, case-insensitive match could read a commented-out or indented
// copy, or a differently-cased name, instead of the live top-level declaration.
function num(src, name) {
  const m = src.match(new RegExp('^const\\s+' + name + '\\s*=\\s*(-?[0-9.]+(?:e-?[0-9]+)?)\\s*;', 'm'));
  if (!m) {
    throw new Error(
      `harness_constants: could not find \`const ${name} = <number>\` in index.html.\n` +
      `  The constant was renamed, removed, or changed shape.\n` +
      `  Fix the harness to match the app — do NOT hardcode the old value back.`
    );
  }
  return parseFloat(m[1]);
}

// Pull NAME out of a multi-name declaration, e.g. `const CRCL_MODEL_FLOOR = 5, CRCL_MODEL_CAP = 150;`.
function numInDecl(src, name) {
  const m = src.match(new RegExp('const\\s+[^;=]*=[^;]*?,\\s*' + name + '\\s*=\\s*(-?[0-9.]+)\\s*[,;]'))
         || src.match(new RegExp('const\\s+' + name + '\\s*=\\s*(-?[0-9.]+)\\s*[,;]'));
  if (!m) throw new Error(`harness_constants: could not find \`${name} = <number>\` in a const declaration in index.html.`);
  return parseFloat(m[1]);
}

// Pull one field out of an object literal, e.g. IBW_TARGET_BMI = { M: 22.0, F: 21.5 }
function objField(src, objName, field) {
  const obj = src.match(new RegExp('const\\s+' + objName + '\\s*=\\s*\\{([^}]*)\\}'));
  if (!obj) throw new Error(`harness_constants: could not find \`const ${objName} = { ... }\` in index.html.`);
  const m = obj[1].match(new RegExp('\\b' + field + '\\s*:\\s*(-?[0-9.]+)'));
  if (!m) throw new Error(`harness_constants: \`${objName}\` has no numeric field \`${field}\`.`);
  return parseFloat(m[1]);
}

function extract() {
  const src = readAppSource();
  return {
    // Goti 2018 — verified against Ther Drug Monit 2018 Table 2 + Methods
    Q_GOTI:            num(src, 'Q_GOTI'),
    OMEGA2_CL_GOTI:    num(src, 'OMEGA2_CL_GOTI'),
    OMEGA2_VC_GOTI:    num(src, 'OMEGA2_VC_GOTI'),
    OMEGA2_VP_GOTI:    num(src, 'OMEGA2_VP_GOTI'),
    SIGMA_PROP_GOTI:   num(src, 'SIGMA_PROP_GOTI'),
    SIGMA_ADD_GOTI:    num(src, 'SIGMA_ADD_GOTI'),
    GOTI_SCR_FLOOR:    num(src, 'GOTI_SCR_FLOOR'),
    GOTI_SCR_FLOOR_AGE:num(src, 'GOTI_SCR_FLOOR_AGE'),

    // Buelga 2005 — verified against AAC 2005;49:4934-41 general model
    BUELGA_CL_SLOPE:   num(src, 'BUELGA_CL_SLOPE'),
    BUELGA_V_PER_KG:   num(src, 'BUELGA_V_PER_KG'),
    OMEGA2_CL_BUELGA:  num(src, 'OMEGA2_CL_BUELGA'),
    OMEGA2_V_BUELGA:   num(src, 'OMEGA2_V_BUELGA'),
    SIGMA_PROP_BUELGA: num(src, 'SIGMA_PROP_BUELGA'),
    SIGMA_ADD_BUELGA:  num(src, 'SIGMA_ADD_BUELGA'),

    // Hughes 2024
    HUGHES_TVCL:       num(src, 'HUGHES_TVCL'),
    HUGHES_TVVC:       num(src, 'HUGHES_TVVC'),
    HUGHES_TVQ:        num(src, 'HUGHES_TVQ'),
    HUGHES_TVVP:       num(src, 'HUGHES_TVVP'),
    HUGHES_CRCL_EXP:   num(src, 'HUGHES_CRCL_EXP'),
    OMEGA2_CL_HUGHES:  num(src, 'OMEGA2_CL_HUGHES'),
    OMEGA2_VC_HUGHES:  num(src, 'OMEGA2_VC_HUGHES'),
    OMEGA2_VP_HUGHES:  num(src, 'OMEGA2_VP_HUGHES'),
    SIGMA_PROP_HUGHES: num(src, 'SIGMA_PROP_HUGHES'),
    SIGMA_ADD_HUGHES:  num(src, 'SIGMA_ADD_HUGHES'),
    // Hughes 2024 Table 1 (p. 578): the population the model was built in (D27)
    HUGHES_MIN_BMI:      num(src, 'HUGHES_MIN_BMI'),
    HUGHES_COMPARATOR_MIN_BMI: num(src, 'HUGHES_COMPARATOR_MIN_BMI'),   // v3.17.0: PREFERENCE (rule 8)
    // v3.18.0: Crass 2018 (J Antimicrob Chemother 73:3081), the before-a-level comparison
    CRASS_THETA_CON: num(src, 'CRASS_THETA_CON'),
    CRASS_THETA_AGE: num(src, 'CRASS_THETA_AGE'),
    CRASS_THETA_SCR: num(src, 'CRASS_THETA_SCR'),
    CRASS_THETA_SEX: num(src, 'CRASS_THETA_SEX'),
    CRASS_THETA_WT: num(src, 'CRASS_THETA_WT'),
    CRASS_WT_EXP: num(src, 'CRASS_WT_EXP'),
    CRASS_MIN_CL_LH: num(src, 'CRASS_MIN_CL_LH'),
    CRASS_MIN_BMI: num(src, 'CRASS_MIN_BMI'),
    CRASS_MAX_BMI: num(src, 'CRASS_MAX_BMI'),
    CRASS_MIN_AGE_Y: num(src, 'CRASS_MIN_AGE_Y'),
    CRASS_MAX_AGE_Y: num(src, 'CRASS_MAX_AGE_Y'),
    CRASS_MIN_WT_KG: num(src, 'CRASS_MIN_WT_KG'),
    CRASS_MAX_WT_KG: num(src, 'CRASS_MAX_WT_KG'),
    CRASS_MIN_HT_CM: num(src, 'CRASS_MIN_HT_CM'),
    CRASS_MAX_HT_CM: num(src, 'CRASS_MAX_HT_CM'),
    CRASS_MIN_SCR: num(src, 'CRASS_MIN_SCR'),
    CRASS_MAX_SCR: num(src, 'CRASS_MAX_SCR'),
    CRASS_MIN_CRCL_ADJ: num(src, 'CRASS_MIN_CRCL_ADJ'),
    HUGHES_MAX_BMI:      num(src, 'HUGHES_MAX_BMI'),
    // v4.1.0 (D37): continuous infusion. Rybak 2020 summary Rec 7 (Table 2 item 10), B-II; the rest PREFERENCE (rule 8)
    CI_CSS_MIN_MGL:      num(src, 'CI_CSS_MIN_MGL'),
    CI_CSS_MAX_MGL:      num(src, 'CI_CSS_MAX_MGL'),
    CI_MAINT_MIN_MG_KG:  num(src, 'CI_MAINT_MIN_MG_KG'),
    CI_MAINT_MAX_MG_KG:  num(src, 'CI_MAINT_MAX_MG_KG'),
    CI_CSS_AIM_MGL:      num(src, 'CI_CSS_AIM_MGL'),
    CI_MIN_INFUSION_H:   num(src, 'CI_MIN_INFUSION_H'),
    CI_CONTIGUOUS_H:     num(src, 'CI_CONTIGUOUS_H'),
    CI_SS_FRACTION:      num(src, 'CI_SS_FRACTION'),
    // v4.2.0 (D38): a start's loading dose. Rybak 2020 summary Rec 10 (Table 2 item 12), Rec 12 (item 13), Rec 7 (item
    // 10), all B-II; obesity BMI >= 30 (Dosing in Obesity text); the point in each range and the doses drawn PREFERENCE (rule 8)
    START_LOAD_ICU_MIN_MG_KG:   num(src, 'START_LOAD_ICU_MIN_MG_KG'),
    START_LOAD_ICU_MAX_MG_KG:   num(src, 'START_LOAD_ICU_MAX_MG_KG'),
    START_LOAD_OBESE_MIN_MG_KG: num(src, 'START_LOAD_OBESE_MIN_MG_KG'),
    START_LOAD_OBESE_MAX_MG_KG: num(src, 'START_LOAD_OBESE_MAX_MG_KG'),
    START_LOAD_OBESE_MIN_BMI:   num(src, 'START_LOAD_OBESE_MIN_BMI'),
    START_LOAD_CI_MIN_MG_KG:    num(src, 'START_LOAD_CI_MIN_MG_KG'),
    START_LOAD_CI_MAX_MG_KG:    num(src, 'START_LOAD_CI_MAX_MG_KG'),
    START_LOAD_RANGE_POINT:     num(src, 'START_LOAD_RANGE_POINT'),
    START_PLANNED_DOSES_DRAWN:  num(src, 'START_PLANNED_DOSES_DRAWN'),
    HUGHES_MIN_WT_KG:    num(src, 'HUGHES_MIN_WT_KG'),
    HUGHES_MAX_WT_KG:    num(src, 'HUGHES_MAX_WT_KG'),
    HUGHES_MIN_HT_CM:    num(src, 'HUGHES_MIN_HT_CM'),
    HUGHES_MAX_HT_CM:    num(src, 'HUGHES_MAX_HT_CM'),
    HUGHES_MIN_AGE_Y:    num(src, 'HUGHES_MIN_AGE_Y'),
    HUGHES_MAX_AGE_Y:    num(src, 'HUGHES_MAX_AGE_Y'),
    HUGHES_MIN_SCR:      num(src, 'HUGHES_MIN_SCR'),
    HUGHES_MAX_SCR:      num(src, 'HUGHES_MAX_SCR'),
    HUGHES_MIN_CRCL_FFM: num(src, 'HUGHES_MIN_CRCL_FFM'),
    HUGHES_MAX_CRCL_FFM: num(src, 'HUGHES_MAX_CRCL_FFM'),

    // Body size / units
    CM_PER_IN:         num(src, 'CM_PER_IN'),
    ML_MIN_TO_L_H:     num(src, 'ML_MIN_TO_L_H'),
    IBW_DEVINE_MIN_CM: num(src, 'IBW_DEVINE_MIN_CM'),
    IBW_DEVINE_BASE_M: objField(src, 'IBW_DEVINE_BASE', 'M'),
    IBW_DEVINE_BASE_F: objField(src, 'IBW_DEVINE_BASE', 'F'),
    // IBW_TARGET_BMI is DERIVED in the app (base / (152.4/100)^2) rather than
    // written as a literal, so it is derived identically here instead of being
    // parsed. Deriving it the same way is the point: if the app ever switches to
    // hand-picked targets, these stop matching calcIBW at the seam and the
    // continuity test in phase2d fails — which is the behaviour we want.
    get IBW_TARGET_BMI_M() {
      return this.IBW_DEVINE_BASE_M / Math.pow(this.IBW_DEVINE_MIN_CM / 100, 2);
    },
    get IBW_TARGET_BMI_F() {
      return this.IBW_DEVINE_BASE_F / Math.pow(this.IBW_DEVINE_MIN_CM / 100, 2);
    },

    // v2.2 — structural constants. Same rule: parsed, never copied.
    AMP_SEGMENT_PCT:        objLiteral(src, 'AMP_SEGMENT_PCT'),
    AMPUTATION_LEVELS:      arrayLiteral(src, 'AMPUTATION_LEVELS'),
    MODEL_AGREEMENT_BANDS:  arrayLiteral(src, 'MODEL_AGREEMENT_BANDS'),

    // v3 — exposure matrix and fit bands
    FIT_BANDS:              arrayLiteral(src, 'FIT_BANDS'),
    MATRIX_INTERVALS:       arrayLiteral(src, 'MATRIX_INTERVALS'),
    MATRIX_ROWS:            num(src, 'MATRIX_ROWS'),
    MATRIX_DOSE_STEP:       num(src, 'MATRIX_DOSE_STEP'),
    MATRIX_DOSE_MIN:        num(src, 'MATRIX_DOSE_MIN'),
    AUC24_TARGET_MIN:       num(src, 'AUC24_TARGET_MIN'),
    AUC24_TARGET_MAX:       num(src, 'AUC24_TARGET_MAX'),
    AUC24_ABSOLUTE_MAX:     num(src, 'AUC24_ABSOLUTE_MAX'),
    DOSE_MAX_PER_DOSE_MG:   num(src, 'DOSE_MAX_PER_DOSE_MG'),
    HD_PREDIALYSIS_MIN:     num(src, 'HD_PREDIALYSIS_MIN'),
    HD_PREDIALYSIS_MAX:     num(src, 'HD_PREDIALYSIS_MAX'),
    DOSE_MAX_TDD_MG:        num(src, 'DOSE_MAX_TDD_MG'),
    AMPUTATION_MAX_PCT:     num(src, 'AMPUTATION_MAX_PCT'),

    // v3.10.0 — the CrCl weight spread (D21)
    ARC_THRESHOLD:          num(src, 'ARC_THRESHOLD'),
    CRCL_MODEL_CAP:         numInDecl(src, 'CRCL_MODEL_CAP'),
    CRCL_MODEL_FLOOR:       numInDecl(src, 'CRCL_MODEL_FLOOR'),

    // v3.12.0 — IV vancomycin on peritoneal dialysis (D23)
    PD_LOAD_MG_PER_KG:      num(src, 'PD_LOAD_MG_PER_KG'),
    PD_EARLY_LEVEL_H:       num(src, 'PD_EARLY_LEVEL_H'),
    PD_MIN_INTERVAL_H:      num(src, 'PD_MIN_INTERVAL_H'),   // D28 (R103): CRRT excludes a shorter interval too
    PD_APD_T12_ON_H:        num(src, 'PD_APD_T12_ON_H'),
    PD_APD_T12_OFF_H:       num(src, 'PD_APD_T12_OFF_H'),
    PD_CAPD_T12_MIN_H:      num(src, 'PD_CAPD_T12_MIN_H'),
    PD_CAPD_T12_MAX_H:      num(src, 'PD_CAPD_T12_MAX_H'),
    PD_K_FLOOR:             num(src, 'PD_K_FLOOR'),   // D28: the interval solver's lower bound, numerical not clinical
    MATZKE_VD_GROUP3:       num(src, 'MATZKE_VD_GROUP3'),

    // v3.14.0 — continue the current regimen (D25)
    CONTINUE_MARGIN_DOTS:   num(src, 'CONTINUE_MARGIN_DOTS'),
    TROUGH_HIGH_MGL:        num(src, 'TROUGH_HIGH_MGL'),
    // v3.15.0 (Task 14) — the warning-tier trough (Rybak 2020: AKI risk rises from 15)
    TROUGH_WARN_MGL:        num(src, 'TROUGH_WARN_MGL'),
    // v3.15.0 (Task 14) — the one entry-limits table (UI plausibility limits, not clinical constants)
    INPUT_LIMITS:           objLiteral(src, 'INPUT_LIMITS'),
    TROUGH_TIMING_WINDOW_H: num(src, 'TROUGH_TIMING_WINDOW_H'),
    HD_LOADING_MAX_MG:      num(src, 'HD_LOADING_MAX_MG'),
    VERY_LOW_CRCL_THRESHOLD: num(src, 'VERY_LOW_CRCL_THRESHOLD'),
    // v3.14.0 (D26, final review I2) — the hold search horizon, a PREFERENCE (rule 8)
    HOLD_SEARCH_MAX_H:      num(src, 'HOLD_SEARCH_MAX_H'),
    // v3.15.0 (D27, the user's ruling U7) — the first-interval caution window, a PREFERENCE (rule 8)
    FIRST_INTERVAL_CAUTION_H: num(src, 'FIRST_INTERVAL_CAUTION_H'),
    // v3.14.0 (D26) — nextLevelValue reads the fit's confidence state
    CONFIDENCE_SIGMA:       objLiteral(src, 'CONFIDENCE_SIGMA'),
    // v3.16.0 (D28) — the renal-replacement kinds the one selector offers
    RRT_KINDS:              arrayLiteral(src, 'RRT_KINDS'),
    // v3.16.0 (D28, Task 24) — more sessions than this in seven days is a caution (Rybak 2020 Rec 13, 14)
    HD_SESSIONS_PER_WEEK_CAUTION: num(src, 'HD_SESSIONS_PER_WEEK_CAUTION'),
    // v3.16.0 (D28, Task 25) — the CRRT (Rybak 2020 Rec 16, B-II) and hybrid (Rec 15, B-III) references
    CRRT_LOAD_MG_PER_KG_MIN:   num(src, 'CRRT_LOAD_MG_PER_KG_MIN'),
    CRRT_LOAD_MG_PER_KG_MAX:   num(src, 'CRRT_LOAD_MG_PER_KG_MAX'),
    CRRT_MAINT_MG_PER_KG_MIN:  num(src, 'CRRT_MAINT_MG_PER_KG_MIN'),
    CRRT_MAINT_MG_PER_KG_MAX:  num(src, 'CRRT_MAINT_MG_PER_KG_MAX'),
    CRRT_MAINT_INTERVAL_H:     num(src, 'CRRT_MAINT_INTERVAL_H'),
    CRRT_EFFLUENT_MIN_ML_KG_H: num(src, 'CRRT_EFFLUENT_MIN_ML_KG_H'),
    CRRT_EFFLUENT_MAX_ML_KG_H: num(src, 'CRRT_EFFLUENT_MAX_ML_KG_H'),
    CRRT_FIRST_LEVEL_WITHIN_H: num(src, 'CRRT_FIRST_LEVEL_WITHIN_H'),
    HYBRID_LOAD_MG_PER_KG_MIN: num(src, 'HYBRID_LOAD_MG_PER_KG_MIN'),
    HYBRID_LOAD_MG_PER_KG_MAX: num(src, 'HYBRID_LOAD_MG_PER_KG_MAX'),
    HYBRID_MAINT_MG_PER_KG:    num(src, 'HYBRID_MAINT_MG_PER_KG'),
    RRT_NO_SAMPLE_AFTER_SESSION_H: num(src, 'RRT_NO_SAMPLE_AFTER_SESSION_H'),
    // v3.16.0 (D28, Task 27) — the level-based CRRT answer: the post-distribution boundary (Rybak 2020 Rec 2a, A-II; R105)
    // and the default next-draw time, a PREFERENCE (rule 8, controller ruling R65)
    POST_DISTRIBUTION_MIN_H:   num(src, 'POST_DISTRIBUTION_MIN_H'),
    CRRT_NEXT_DRAW_DEFAULT_H:  num(src, 'CRRT_NEXT_DRAW_DEFAULT_H'),
    // v3.19.0 (D31) — PREFERENCES (rule 8), the user's rulings: the pre-HD window (U16, 24 h, was 12) and the oldest
    // CRRT starting level projected from (U17, 72 h)
    HD_PRE_LABEL_H:            num(src, 'HD_PRE_LABEL_H'),
    CRRT_LEVEL_MAX_AGE_H:      num(src, 'CRRT_LEVEL_MAX_AGE_H'),
    // v3.20.0 (D32) — the user's ruling U19: AUC Precision's per-dose ceiling (the MHHS 2,500 mg maximum)
    AUC_DOSE_MAX_PER_DOSE_MG:  num(src, 'AUC_DOSE_MAX_PER_DOSE_MG'),
    // v3.21.0 (D33) — the answer's high-daily-dose alert (Rybak 2020 Rec 12; Lodise 2008), display only
    HIGH_DAILY_DOSE_ALERT_MG:  num(src, 'HIGH_DAILY_DOSE_ALERT_MG'),
    // v3.23.0 (D35) — units on entry: creatinine µmol/L per mg/dL (KDIGO 2012), the international pound (exact, 1959;
    // the inch is CM_PER_IN above), and the places a converted entry is stored to, a PREFERENCE (rule 8)
    SCR_UMOL_PER_MGDL:         num(src, 'SCR_UMOL_PER_MGDL'),
    KG_PER_LB:                 num(src, 'KG_PER_LB'),
    UNIT_HOST_DP:              num(src, 'UNIT_HOST_DP'),
    // v3.16.0 (D28, Task 29, ruling R95a) — the one future-level tolerance (one minute, D26), read by AUC Precision,
    // CRRT and the haemodialysis reading through levelAfterNow
    FUTURE_LEVEL_TOLERANCE_H:  num(src, 'FUTURE_LEVEL_TOLERANCE_H'),
  };
}

// Parse `const NAME = { ... };` / `const NAME = [ ... ];` by balancing brackets,
// then evaluate the literal in isolation. Only ever applied to literals in our
// own source, and it throws rather than guessing if the shape changes.
function balancedLiteral(src, name, open, close) {
  const start = src.search(new RegExp('const\\s+' + name + '\\s*=\\s*\\' + open));
  if (start < 0) {
    throw new Error(
      `harness_constants: could not find \`const ${name} = ${open}...${close}\` in index.html.\n` +
      `  The constant was renamed, removed, or changed shape.\n` +
      `  Fix the harness to match the app — do NOT hardcode the old value back.`
    );
  }
  const from = src.indexOf(open, start);
  let depth = 0, end = -1;
  for (let i = from; i < src.length; i++) {
    if (src[i] === open) depth++;
    else if (src[i] === close) { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) throw new Error(`harness_constants: unbalanced ${open}${close} for ${name}`);
  const body = src.slice(from, end + 1)
                  .replace(/\/\/[^\n]*/g, '')            // strip line comments
                  .replace(/Infinity/g, '1e999');        // survives the Function round-trip
  // eslint-disable-next-line no-new-func
  return Function('"use strict"; return (' + body + ');')();
}
function objLiteral(src, name)   { return balancedLiteral(src, name, '{', '}'); }
function arrayLiteral(src, name) { return balancedLiteral(src, name, '[', ']'); }

module.exports = { extract, readAppSource, APP_PATH };
