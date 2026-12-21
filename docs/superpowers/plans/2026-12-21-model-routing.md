# The suggested model follows the institutional flow chart (v4.5.0, D42): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The tile marked "suggested for this patient" follows the MHHS flow chart (p. 5). Before a level, a Buelga answer
carries one quiet line naming Goti's (and Crass's) AUC₂₄ for the same regimen.

**Architecture:** `getModelRecommendation` keeps its five positional arguments and gains a sixth, `route`, holding the
new inputs. A new pure helper, `renalInstability`, reads the dated serial creatinine. The quiet line is one pure function
over `agPrior`'s rows. Its result is placed in the confidence block, the Copy summary and print.

**Tech stack:** single-file `index.html` (vanilla JS); Node `vm` suites; Playwright browser flows.

**Spec:** `docs/superpowers/specs/2026-12-21-model-routing-design.md`

## Global Constraints

- Not clinically validated. No dose, default model or engine result changes. The suggestion marks a tile and never
  calls `setBModel`.
- The visible reason names the protocol as "MHHS protocol". The precedent is U19 (`AUC_DOSE_MAX_PER_DOSE_MG`).
- Every threshold is sourced, in its own comment:
  - `MHHS_UNSTABLE_RISE_MGDL = 0.5` and `MHHS_UNSTABLE_RISE_FRACTION = 0.5`: "a 0.5 mg/dL or 50% increase from baseline".
  - `MHHS_ONE_COMP_MAX_SCR_MGDL = 3`: step 2 "SCr < 3", footnote "SCr > 3 → 2-compartment".
  - `MHHS_LEVELS_ONLY_SCR_MGDL = 6`: step 5.
  - Comments cite "MHHS 2024 vancomycin protocol, flow chart p. 5" and nothing more. No protocol text is quoted beyond
    those definitions.
- No patient data in the repo:
  - the case fixture has no dates, relative hours only, and is called "a case-derived fixture";
  - the real case stays in `../reports/model-selection-2026-12-21/`.
- No inline handlers. The new box uses `data-onchange="k98"`, the ICU box's handler.
- The version goes to 4.5.0: `APP_VERSION`, the header and the print header (SUITE 36).
- `EXPECTED_TOTAL`, the mutant count and the browser count are re-pinned to the counts actually run.
- Gates run one at a time and never together: phase2d, phase3, phase4, mutation, then the browser flows.

## Review Focus

1. **The suggestion moves after the tile is marked.** A serial creatinine row, or the pregnancy box inside a closed
   fold, changes after the tile was marked; the mark must move with it. Test 60.9 owns this.
2. **SCr typed in µmol/L.** The thresholds must read the mg/dL host, not the field shown. Test 60.4 owns this, at
   265.2 µmol/L = 3.0 mg/dL.
3. **Rule 5's "no model".** `recommended: null` must not throw in `markSuggestedModel`, `modelMismatchText`,
   `modelSuggestedName`, `renderModelBanner` or the Models gist. Test 60.3 owns this.
4. **A restored case file.** Saving and restoring brings the vasopressor box back. An older file without the field
   restores it unticked. Test 60.8 owns this.
5. **The quiet line on a continuous infusion.** It reads the daily amount from the rate (`rateMgH × 24`), never from
   `rec.dose`. Test 60.6 owns this.

---

### Task 1: The routing and the instability helper

**Files:** modify `index.html` (constants beside `HUGHES_MIN_BMI`; `getModelRecommendation` ~16306;
`modelMismatchText` / `modelSuggestedName` ~16418–16455; `renderModelBanner` ~16372). Test: `phase2d_validation.cjs`,
new SUITE 60.

**Interfaces:**

- **Produces `renalInstability(readings)`.**
  - Input: `readings` is `[{ scr, timeH }]` in mg/dL, as `readSerialScr()` returns.
  - Returns `{ n, detectable, unstable, newest, baseline, rise, fraction }`.
  - `baseline` is the lowest reading before the newest.
  - With fewer than two readings, `detectable` and `unstable` are false and the numbers are null.
- **Produces `getModelRecommendation(nLevels, isICU, tbw, htCm, onHD, route)`.**
  - `route`, all optional: `{ vaso, pregnant, scr, scrReadings }`. `scr` is the effective SCr in mg/dL.
  - It returns everything it returns today, plus:
    - `rule`, one of `'hd' | 'vaso' | 'pregnancy' | 'levels-only' | 'unstable' | 'scr3' | 'hughes' | 'one-comp'`;
    - `renal`, the `renalInstability` result.
  - Under `'levels-only'`, `recommended` is `null`.
  - `isICU` is accepted and ignored for routing. Callers keep passing it.

- [ ] **Step 1: Write the failing SUITE 60 tests (60.1–60.5).**
  - **60.1, the table in order.** At BMI 25 unless stated:
    - HD → `gotihd`, even with `vaso`;
    - `vaso` → `goti`;
    - `pregnant` → `goti`;
    - SCr readings 1.0 → 7.0 → `recommended === null`, `rule === 'levels-only'`;
    - 1.0 → 1.5 → `goti`, `unstable`;
    - `scr: 3.0` stable → `goti`, `scr3`;
    - `scr: 2.99` → `buelga`;
    - BMI 40.0 → `hughes`;
    - BMI 39.9 → `buelga`;
    - the defaults → `buelga`, `one-comp`.
  - **60.2, the instability boundaries.**
    - A rise of 0.49 is stable. A rise of 0.5 is unstable: 0.8 → 1.3 is a 62% rise; 2.0 → 2.5 is 25%, which tests
      the absolute rule.
    - 1.0 → 1.5 is unstable by both. 0.4 → 0.6 is +0.2 and 50%, unstable by fraction alone.
    - A fall (2.0 → 1.0) is stable. One reading gives `detectable: false`.
    - The baseline is the lowest earlier reading: 1.2, 0.9, 1.4 is unstable (+0.5 from 0.9), though only +0.2 from
      the first reading.
  - **60.3, the removed rules and "no model".**
    - `getModelRecommendation(2, true, 119.3, 188, false, {scr: 0.8})` gives `buelga`: two levels, ICU and BMI 33.8
      all route to Buelga.
    - The BMI 30–39.9 `advisory` still says "No vancomycin population model is validated" and "NOT recommended", and
      no longer names Goti.
    - For a `levels-only` recommendation: `modelMismatchText` returns null; `modelSuggestedName` returns null;
      `renderModelBanner(rec,'buelga')` returns a string with "one-time doses by levels" and no "switching to".
  - **60.4, the wording names the protocol.**
    - `reason` starts "MHHS protocol:" for every rule except `hd`.
    - The `one-comp` reason says the 1-compartment model is for stable renal function with SCr under 3 mg/dL.
    - Under µmol/L, `scr` is still read in mg/dL: 3.0 mg/dL → `scr3`.
  - **60.5, the instability reason when it cannot be read.** With fewer than two serial readings, the `one-comp`
    reason says "renal function read as stable: no serial creatinine to show a rise".

- [ ] **Step 2: Run them. Each must fail.**
  - Run: `node phase2d_validation.cjs 2>&1 | grep -E "60\.|passed|failed" | tail -20`
  - Expected: 60.1–60.5 FAIL. Old tests still pass.

- [ ] **Step 3: Implement.**
  - Add the four constants, then `renalInstability`, then the rule order of the design's table.
  - Rule 5 (`levels-only`) tests the newest reading against `MHHS_LEVELS_ONLY_SCR_MGDL`. Its reason reads "MHHS
    protocol: unstable renal function with SCr above 6 mg/dL → one-time doses by levels; no model is suggested".
  - Each reason ends with the patient's own figure: the BMI, the SCr, or the rise.
  - The advisory loses the Goti clause. `oneLevelGotiNote` is unchanged.
  - `modelMismatchText`, `modelSuggestedName` and `renderModelBanner` return early on a null `recommended`. The banner
    then shows the reason line only.

- [ ] **Step 4: Update the tests that pinned the old rules.** Each is the same claim against the new rule; none is
  weakened.
  - SUITE 15: BMI 30–39.9 expects `buelga`, and its banner says Hughes is not recommended.
  - 42.5's "two levels suggest Goti" comment: two levels now suggest Buelga, and there is still no mismatch.
  - 47.5: `r39.recommended === 'buelga'`.
  - Check every other `getModelRecommendation` caller found by grep (lines 1059, 5375–5391, 8338, 11510) and record
    each change in the ledger.

- [ ] **Step 5: Run it.**
  - Run: `node phase2d_validation.cjs > $WS/p2d.txt 2>&1; echo exit=$?; tail -3 $WS/p2d.txt`
  - Expected: exit 0 once `EXPECTED_TOTAL` is re-pinned.

- [ ] **Step 6: Commit.** Message: `v4.5.0 (D42) Task 1: the suggested model follows the MHHS flow chart`.

### Task 2: The inputs: the vasopressor box, ICU relabelled, live marking, save and restore

**Files:** modify `index.html`:

- markup ~4258–4271: the ICU row, and the new row after it;
- the Buelga tile ~4247;
- `markSuggestedModel` ~16458;
- `runBayesian` ~16661/16682;
- the delegated dispatcher ~4767;
- `bayesInputFingerprint` ~20086;
- the case-file and session save/restore at 19930, 20158, 20509;
- the Clear reset beside `b-icu`.

Test: SUITE 60.

**Interfaces:**

- Consumes the Task 1 signature.
- Produces `readModelRoute()`, which returns `{ vaso, pregnant, scr, scrReadings }` from the form.
  - `scr` is the newest serial reading, else `#b-scr`'s host.
  - It is the one reader for `markSuggestedModel` and `runBayesian`.

- [ ] **Step 1: Write the failing tests 60.6, 60.7 and 60.8.** Name them for what they pin.
  - **60.6, the markup.**
    - The `#b-vaso` checkbox exists, labelled "On vasopressors", with `data-onchange="k98"`.
    - The ICU label no longer contains "favors 2-comp".
    - The Buelga tile's sub reads "1-comp · haematology cohort", and its `title` names "haematological malignancy"
      and "faster".
  - **60.7, the readers.**
    - `markSuggestedModel` and `runBayesian` both call `readModelRoute()`.
    - `runBayesian` passes it as the sixth argument.
    - `startLoadingDose` still receives `icu: isICU` unchanged.
  - **60.8, the stored state.**
    - The fingerprint carries `vaso`.
    - The case file and session demographics write `vaso` and restore it.
    - A demographics object without `vaso` restores it unticked.
    - Clear unticks it.

- [ ] **Step 2: Run them. Each must fail.** Same command as Task 1.

- [ ] **Step 3: Implement.**
  - The new row copies the ICU row's markup and classes. Its hint: "(MHHS protocol routes to the 2-compartment
    model)".
  - The dispatcher calls `markSuggestedModel()` beside `syncFormFolds()`, so a serial creatinine row or a pregnancy
    box marks the tile at once.

- [ ] **Step 4: Write 60.9, the live marking, run it red, then make it pass.**
  - In the vm env, set a 1.0 then 1.6 serial SCr and run the dispatcher's input path. Assert the Goti tile has
    `is-suggested`.
  - Untick it and remove the row. Assert the Buelga tile has it.

- [ ] **Step 5: Run phase2d, phase3 and phase4.** Expected: all exit 0.

- [ ] **Step 6: Commit.** Message: `v4.5.0 (D42) Task 2: vasopressor box; ICU sets only the loading dose`.

### Task 3: The quiet line before a level on Buelga

**Files:** modify `index.html`:

- the new function near `priorComparisonHTML`;
- the confidence block ~18680;
- the summary at 18708 and 13041 (k82's re-summary);
- the announcement;
- the print's AUC Precision recommendation section.

Test: SUITE 60.

**Interfaces:**

- Consumes `agPrior.rows`: `{ key, label, CL, comparator, noBand }`.
- Produces `preLevelModelsText(ag, activeModel, rec)`.
  - It returns a string, or null.
  - It returns null unless every one of these holds:
    - `activeModel === 'buelga'`;
    - `ag` exists and the call is the no-level one (`agPrior`);
    - `rec` has a regimen;
    - a non-comparator `goti` row with `CL > 0` exists.
  - The daily amount is `rec.ci ? rec.rateMgH * 24 : rec.dose * 24 / rec.tau`.
  - AUC₂₄ = daily ÷ row CL, rounded to a whole number.
- The text, verbatim: `Before a level, the other models put this regimen at AUC₂₄ ${g} on Goti 2018 (2-comp)`, then
  `, ${c} on Crass 2018` when a `crass` row exists, then `.`.

- [ ] **Step 1: Write the failing tests 60.10–60.13.**
  - **60.10, the case-derived fixture.**
    - In hours only: 53 y M, 119.3 kg, 188 cm, SCr 0.8.
    - Loading dose 3000 mg over 3 h at 0; 1250 mg at 8.85 and 15.88 over 1.5 h; level 22.3 at 23.65.
    - Through the shipped functions:
      - the suggestion is `buelga`, `one-comp`;
      - Buelga 1500 q8h gives AUC 474 and trough 14.9; 1250 q8h gives 395 and 12.4, each to ±1 / ±0.1;
      - the predicted levels at 23.65 h are 13.7 (Buelga) and 20.2 (Goti), to ±0.2;
      - `preLevelModelsText` on a 1500 q8h rec reads "AUC₂₄ 852 on Goti 2018 (2-comp), 698 on Crass 2018", to ±2.
  - **60.11, the contrasting fictional patients.**
    - A lean 30 y M, 70 kg, 175 cm, SCr 0.6 (an augmented-clearance shape): `buelga`, and the line shows Goti, no
      Crass.
    - Stable CKD, SCr 3.5: `goti`, `scr3`, and no line, because Goti is suggested and in use.
    - AKI 0.9 → 1.6: `goti`, `unstable`.
    - Pregnancy: `goti`.
    - BMI 45: `hughes`, and no line on Hughes.
  - **60.12, where it is shown.**
    - The answer HTML carries `.vx-premodels` only for no-level Buelga. It is absent with a level, on Goti, and on
      Goti-HD.
    - It is a `vx-muted` span, not a `.note` and not an alert.
    - `answerAlerts`' output is unchanged.
  - **60.13, where else it is said.**
    - The Copy summary and the print text contain the sentence.
    - A CI rec uses the rate: 62.5 mg/h gives 1500 mg/day.

- [ ] **Step 2: Run them. Each must fail.**

- [ ] **Step 3: Implement.**
  - The span sits in `confBlock` after the model label.
  - `bState.summaryArgs` carries the text, so k82's re-summary keeps it.
  - `resultSummary`'s callers append it after the alerts sentence. Print renders it under its confidence line.

- [ ] **Step 4: Run phase2d.** Expected: exit 0.

- [ ] **Step 5: Commit.** Message: `v4.5.0 (D42) Task 3: quiet pre-level comparison on Buelga`.

### Task 4: Mutants, browser checks, parity, version, docs and release prep

**Files:**

- `docs/audit/mutation.cjs` (mutants R17-1…);
- `docs/audit/browser-flows.cjs` (a v4.5.0 block);
- `index.html` (version);
- `README.md`, `CLAUDE.md`, `docs/v3-decisions.md` (D42);
- `docs/audit/engine-parity.cjs`, if its getModelRecommendation cases need the sixth argument.

**Interfaces:** consumes everything above.

- [ ] **Step 1: Write the mutants.** One for each:
  - each rule's condition;
  - the 0.5 rise;
  - the 50% fraction;
  - `>=` 3;
  - the 6;
  - the HD-first order;
  - the null early return;
  - the quiet line's Buelga-only gate;
  - the CI daily amount;
  - `vaso` in the fingerprint;
  - the restore.

  Run: `node docs/audit/mutation.cjs > $WS/mut.txt 2>&1; echo exit=$?; tail -5 $WS/mut.txt`. Expected: exit 0, every
  mutant killed.

- [ ] **Step 2: Write the browser checks.** By real clicks under the CSP (`serve-csp.py`):
  - BMI 33.8 marks Buelga;
  - ticking On vasopressors moves the mark to Goti, and the result is unchanged until Run;
  - a serial SCr rise moves it to Goti;
  - Run with no level on Buelga shows the quiet line, and it is not in the alerts;
  - at 375 px there is no sideways scroll;
  - screenshots.

  The existing v4.2.0 ICU checks keep passing: the ICU loading dose is unchanged.

  Run, with nothing else running: `PLAYWRIGHT=/Users/olaiya/Projects-Local/Pharmacy/node_modules/playwright BASE=http://127.0.0.1:8777/ node docs/audit/browser-flows.cjs > $WS/bf.txt 2>&1; echo exit=$?; tail -5 $WS/bf.txt`.
  Expected: exit 0, 0 console problems.

- [ ] **Step 3: Run engine parity.**
  - Run: `node docs/audit/engine-parity.cjs --ref 6c0b3d3`.
  - Expected: differences only in `getModelRecommendation` cases. Each is listed in D42.

- [ ] **Step 4: Bump the version to 4.5.0.**
  - `APP_VERSION`, the header and the print header.
  - SUITE 36's pin accepts a successor. Pin 60.14 to 4.5.0.

- [ ] **Step 5: Write the docs.**
  - **D42** in `docs/v3-decisions.md`:
    - the routing table;
    - rulings R-a … R-g, plus the implementation rulings from the ledger;
    - the parity differences;
    - the evidence, with no patient identifiers.
  - **README:** the history row and the status line.
  - **CLAUDE.md:**
    - a v4.5.0 paragraph;
    - the counts in the Testing table;
    - the Architecture note that the suggestion follows the MHHS flow chart.

- [ ] **Step 6: Run the full gate in sequence.**
  - syntax, then phase2d (also under `TZ=Pacific/Auckland`), phase3, phase4, mutation, then the browser flows;
  - each exit code captured.

- [ ] **Step 7: Commit, then push a branch.**
  - Commit on the branch and push to `origin`.
  - Merge to `main` only after the user's word. The hub PR (the CSP hash, wiki, screenshots) follows the D41
    release's pattern, and the user runs the hub merge.
