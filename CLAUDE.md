# Vancomycin TDM Calculator — project instructions

Single-file, AUC-guided vancomycin TDM calculator per the 2020 ASHP/IDSA/PIDS/SIDP
consensus guideline. Built for a clinical pharmacist; used at a pharmacy workstation (office or
central pharmacy), desktop first — not at the bedside.

**Advisory only — not a prescription. Clinical correctness outranks everything else here.**

> Rewritten 2026-09-05. The previous version described a five-tab UI with element IDs
> (`#section-initial`, `#b-ht`, `#model-select`) that have never existed in this file, and
> quoted a line count and test count that were both wrong. If you are holding an older copy,
> discard it.

## What this is

`index.html` — the entire application. Vanilla JS, no framework, no build step, **no
JavaScript dependencies**. The only external reference is a Google Fonts stylesheet.
~22,740 lines / ~1.45 MB (2026-12-21, v4.7.0).

`index.html` is both the canonical source **and** what GitHub Pages serves. They cannot
diverge. After any change, confirm the deployed blob still matches:

```bash
git hash-object index.html
```

## Architecture

| Range (approx) | Contents |
|---|---|
| 1–2,833 | CSS — `:root` tokens, components, the results grammar ("RESULTS — the course timeline"), responsive, `@media print` |
| 2,834–4,269 | Markup — print report, header, module tabs, the two module panels |
| 4,270–end | One inline `<script>` — the whole engine and UI |

**Two modules** (tabs, switched by `switchModule()`):

1. **Trough-Based** — deterministic. Four creatinine-based sub-modes via `setCalcMode()`: `initial`,
   `level` (steady-state trough), `twolevels` (Sawchuk–Zaske), `randomlevel`; and one per renal
   replacement (D28), set by the selector: `pd` (IV vancomycin on peritoneal dialysis, D23), `crrt`
   (level-based), `ihd` (a peak-equation reading from your settings) and `hybrid` (the guideline
   reference only).
2. **AUC Precision** — MAP Bayesian, `runBayesian()`. Four priors: Buelga 2005 (1-comp),
   Goti 2018 (2-comp), Goti-HD, Hughes 2024 (FFM-scaled, class-3 obesity); Crass 2018 (obese adults) is compared before a level only.

> **Continue Course was removed in v2.2.** It re-dosed against a saved profile's
> *stored* fit without re-fitting — the one thing AUC Precision could not do, and a
> liability rather than a feature: it used yesterday's parameters and displayed none
> of the fit diagnostics, model agreement or level-anchored fallback. Loading a
> profile into AUC Precision does everything it did, and re-fits. `SUITE 18` fails if
> any of its identifiers return. Note the clinical `action:'continue'` (continue the
> current regimen) is unrelated and must not be swept up with it.

**One temporal model (v3).** Every instant a clinician enters is a full date and time
(since v3.13.0 a date and a 24-hour time, composed by `dtPairValue` into the hidden
`YYYY-MM-DDTHH:MM` input that keeps the old id), and exactly one helper — `elapsedHours()` — turns two of them into an
interval. Two-Level and steady-state-trough mode used to take clock-only `HH:MM` and wrap
with `if (d < 0) d += 24*60`, which folds every interval into `[0,24)`. Real two-level
sampling routinely spans midnight. Two failure modes, both reproduced in
`docs/audit/probe-v3-case-34m.cjs`: a level that wraps *below* the first one makes
`solveTwoLevelsPK` refuse (loud, and what was reported), while **two levels that both land
on a later day wrap by the same 24 h — kel survives, the peak back-extrapolation does not,
and Vd comes out 5-30x wrong with no warning at all**. `SUITE 19` fails the build if a
clock-only input, a `+= 24*60`, or a second elapsed-time helper reappears.

**The recommendation cannot choose an interval, and no longer pretends to (v3).**
`bayesDoseOptimizer` ranks on `|auc24 - target|`. At steady state `auc24 = TDD / CL`, so it
is a pure function of the daily dose; the per-tau dose is solved to hit the same target at
every interval, and without the 250 mg rounding every candidate would score *exactly* the
target — a four-way tie. All of the metric's discriminating power is rounding error, and it
is lopsided: the achievable-AUC lattice is `250*(24/tau)/CL`, six times finer at Q48H than
at Q8H. On the reported case target 450 gives 1750 mg Q48H and target 475 gives 500 mg
Q12H. `exposureMatrix()` replaces the pretence with the whole admissible space — dose x
interval, banded against `AUC24_TARGET_MIN/MAX`, every cell clickable into the Tinkerer.
It needs **no preference weights**, which is why it was chosen over a composite score.
Since v3.14.0 (D25) the regimen being given is judged first (`regimenDecision`); the target box
decides only a first regimen, inside a strict 400–600 band.

Cross-cutting: KDIGO AKI staging from serial creatinine, ARC and very-low-CrCl advisories,
cystatin C discordance check, print report, and **saved profiles that work in both
modules** — a profile carries a `core` (`PATIENT_CORE_FIELDS`) mapping the fields both
modules mean the same thing by, so saving from either and loading fills both. Older
profiles without a `core` fall back to their Bayesian demographics.

**Haemodialysis (D15):** IHD sessions can be logged in AUC Precision. They label each level
(during, early post-HD, pre-HD, interdialytic), band the chart and give a pre-HD reading. They
**never enter the fit**: Goti-HD averages dialysis. No session-clearance model is shipped; an
exact event engine is parked off `main`. Never correct a level for rebound or back-calculate it.

**HD dosing (D16):** for Goti-HD the verdict is a post-HD dose sized at the following session's
pre-HD level (15–20 mg/L, Rybak 2020 Rec 14). It may also be a hold, or a request for sessions.
**D45 (v4.8.0):** Goti-HD removes no drug during a session (DIAL lowers CL ×0.7 for the whole course), so
with a session between the newest level and the dose (`hdSessionAfterLevel`) the verdict is `unsized`:
no dose, no fitted pre-HD, no table; size from the pre-HD level by protocol or draw a post-HD level.
**D46 (v4.9.0):** with sessions logged, a dialysis fit now removes drug during each session — Hui 2019's
dialyser clearance `CLHD_SESSION_LH` 3.86 L/h added to the fit's own clearance through D36's piecewise kernel
(`hdSessionSched` builds the multiplier window, `fitSchedOf` hands it to every prediction, `r.hdSched` carries
it). This is a **modified** model (`hdModelLabel`), never "Goti 2018". A **logged** session before the dose is
sized again; an **assumed** one is still `unsized`. With no sessions logged, nothing changes. D46 reverses D15
for this one objective. Permeability is not a setting and the overlap with Goti's DIAL covariate is unquantified.
Before any level it is the Rec 13 empiric table. Also: a recurring-schedule generator, an
intradialytic-dose caution, and a Trough-module refusal for HD patients.

**One-time HD dose (D17):** with fewer than two upcoming sessions the answer is a one-time dose
sized at an assumed 24/48/72 h gap (default 48, `bState.hdGapH`, `k78`), with a missed post-HD
dose flagged. A measured pre-HD level above 20 with no dose since means no dose now and a recheck,
for the dose after the session it preceded only; the scheduled answer shows it as a caution.
**v3.8.0 (D19):**
- The assumed next HD counts from the last session's **start**, start to start; it counts from
  the dose only with no session logged, or when every gap has passed.
- A give-at time (`k79`, `bState.hdGiveAtH`) moves the dose, never the next HD.
- On Goti-HD a SCr drawn after a session is replaced by that session's pre-dialysis reading,
  using the pre-HD label, and only if it is higher (`hdPreDialysisScr`). The result says so; no
  value is ever altered.
- An assumed session imminent at the dose time means the dose follows it.

**First dose (D20, v3.9.0):** the regular recommendation's first dose can be timed:
- `firstDosePlan` / `firstDoseHTML`, `k82`, `bState.firstDoseAtH`;
- default when the new regimen is due (from the last entered dose, given or planned), now if that has
  passed, a chosen time never before now; under a hold (D26) the default is the resume time;
- "(was due …)" is the current regimen's due time, printed only when the first dose is now because it
  has passed; a different current interval is named ("current q24h dose was due …") (D26, R1, R16);
- timing and readouts only: the dose never changes;
- the first-day AUC₂₄ is shown, because the changeover is not steady state;
- `k82` patches only the readout and the curve; a full re-render made typed dates impossible.
Both HD answers pick the in-range 250 mg step closest to 17.5 mg/L (`hdPickDose`).

**CrCl weight spread (D21, v3.10.0):** before the first level, for an obese patient (TBW > 120%
IBW) on Buelga or non-HD Goti, a note lists the regimen's AUC₂₄ on IBW, AdjBW (used) and TBW,
each through the model's own SCr rule, cap and clearance (`crclWeightSpread`). SCr stays as
measured: rounded-SCr rows were declined (rule 4). Caution only when a weight leaves 400–600.
Hidden with a manual CrCl at the fit (read from `agCtx`, never live), after a level, under the
severe-renal hold, or with HD sessions logged. Presentation only: the dose never changes. When a
renal advisory fires (augmented, low creatinine), it carries the spread: one note, not two (`pushRenal`).

**The answer first (D22, v3.11.0):** the verdict reads regimen → AUC₂₄ → trough → confidence → Next →
first dose, so confidence and Next sit on the first screen at 1280 × 800.
- **First dose on one line:** time, the times after it, the level by then, and "change" (`k83`),
  which opens the date and time. The first-day AUC shows only outside 400–600 (`firstDayAucHTML`).
  Print keeps the whole block.
- **AUC/MIC** only when MIC ≠ 1.
- **Goti-HD:** Regimens is closed and follows Haemodialysis; no guideline line, no projection row.
  The model advice is told the patient is on dialysis (`getModelRecommendation(…, onHD)`) and names
  Goti-HD; it never suggests Buelga or Hughes there.
- **Said once:** the chart summary is the canvas's label only (`#b-summary` hidden, kept for Copy
  summary). No "Population estimate only" note; its narrowing sentence is in Show the math.
- **Empty evidence sections** become one line (`emptySectionsHTML`).
- **"now"** is on the axis within `PROFILE_REACH_H` (72 h) of the curve's end; one clock per redraw
  for the curve and the strip.
Presentation only: engine parity 0 differences.

**Peritoneal dialysis, IV (D23, v3.12.0):** a level-based Trough mode, not a model.
- **What it measures:** the decline from this patient's own levels, per interval (`pdIntervals`), shown
  as a range with flags: early < 24 h after a dose, on-cycler, held-night, before-stop, prior-drug,
  unexplained.
- **What it says:** what to give, whether today, and when to draw next (`pdAnswer`).
- **How a redose is sized:** by the next draw's expected level within the user's goal (presets 10–15 /
  15–20, or custom; no goal, no answer). The target-peak reading, V × ΔC, shows only when set locally.
- **Load:** 20 mg/kg, institutional; cap Rec 11 3,000 mg. First level: the AM labs nearest 48 h.
- **Published APD/CAPD half-lives** (Manley 2001, Lam 2020) are context and never enter a row.
- **Local settings** (maximum dose, target peak, AM labs) live in the browser only
  (`vanco.pd.local`), with a Clear control (`k107`, D28). Since D28 a maximum must lie in 250–4,000 mg
  (one dispensing step to `INPUT_LIMITS.dose`, R84/R101); outside it nothing is stored and the status line
  says why. A value stored by v3.15.0 outside that range is still read (R102).
- **AUC Precision** refuses a PD patient (Renal replacement: Peritoneal dialysis; `#b-pd` until D28) and links here.
- Workplace protocols and real patients never enter this repo.

**The workstation (D24, v3.13.0):** presentation only (engine parity 0).
- **Layout:** from 1001 px the input column is its own scroller under the header, the run button pinned
  at its foot (`.panel-actions`); a run moves the window only when the answer's top is off screen.
- **Print** is a text action in each answer (`k0`); the floating button is gone.
- **Enter** does the local job: a field in a `[data-enter-scope]` presses its `[data-enter-default]`
  (Explore's Preview, Try another regimen's Predict, the profile Save); anything else in a result or the
  profiles does nothing.
- **Regimens** opens closed, its gist naming the band count and the recommendation. A picked cell is
  pressed, says "trying", opens Explore and is announced. The guideline comparison is in Show the math.
- **The model** stays the clinician's choice. The suggested tile is marked once weight and height are
  known (`markSuggestedModel`); a population mismatch is one line in the confidence slot
  (`modelMismatchText`).
- **Notes** over `NOTE_CLAMP_CHARS` (300, a preference) show three lines and "Read the rest: <word>".
- **The input column:** mode, patient, creatinine, course, target, then profiles. PD hides amputation,
  creatinine and loading-dose blocks (`.not-pd`); since D28 the Renal replacement selector sits in the patient
  section and stays in view in every mode (the CRRT, haemodialysis and hybrid modes hide the same blocks, R73). "Clear all fields" is a
  text action with Undo (`clearWithUndo`), which snapshots its own module's column and re-derives the
  CrCl override, weight basis and amputation from the restored fields; a profile load ends the Undo.
  Clearing unticks the CrCl override. No native `confirm()` remains. Alarm notes are never clamped.
- **PD (the user's ruling):** the next draw is the AM labs, said plainly, with no cycler-end caution;
  `drawOnCycler` is still computed, and a level drawn on the cycler keeps its flag in "The decline".

**Continue the current regimen (D25, v3.14.0):** a clinical change; the engine moves.
- **The case:** an in-range 1250 mg q12h (AUC₂₄ 546, 14 of 20 in range) was told to change to 1750 mg
  q24h (382, 7 of 20) because the target box read 400.
- **`evalRegimen`** judges one regimen (exposure, trough, rejects, flags) for the optimizer and the
  decision alike.
- **`rankRegimenCandidates`:** band membership is strictly 400–600. The rounding grace keeps the flags
  quiet and never selects.
- **`regimenDecision`** (all three fit paths) reads the current regimen (`currentRegimenOf`: an
  `established` schedule or the override, never a `possible_transition`; since D26 it also needs one
  given dose of the detected maintenance amount, R17, D-b). It continues when that
  regimen is in range, safe (trough < 20, no hard reject) and no admissible regimen puts
  `CONTINUE_MARGIN_DOTS` (2 of 20, a preference) more plausible AUCs in range.
- **Otherwise it changes,** across the whole lattice: danger troughs set aside, in-range kept, more
  dots than now (the full margin when leaving an in-range regimen) unless the current one is unsafe.
  Then the fewest interval steps, the smallest daily-dose change, the target box, the ceiling and
  `INTERVAL_PREFERENCE`.
- **Never worse:** a change never has fewer in-range dots than the current regimen except for safety,
  and then it says so.
- **The answer line:** `regimenActionHTML` says "Continue the current regimen" or "Change from X" above
  the regimen, and why below it, on screen, in print and aloud.
- **Confidence gates one thing (D26, ruling 3, replacing D25's "not gating"):** at Low or Very low an
  in-range, safe current regimen is continued rather than changed for dots (`finalizeDecision`,
  `continueReason: 'low-confidence'`), and the answer names the regimen set aside and says "Draw a
  level". It never blocks a safety change or a change from out of range. Dialysis and the severe-renal
  hold pass no current regimen.
- **Out of range with no dot to gain (D26, R12):** when every admissible regimen ties the current one
  on dots (0 of 20 at high clearance), the one nearest the band is chosen if it is nearer by more than
  half a 250 mg step (`roundingGraceAUC`); a genuine exposure tie still continues (`no-better`).
- **Parity:** D25 alone left engine parity at 0, because its corpus never reaches these cases; SUITE 43
  and the D25 sweeps are the record.

**The review's fixes (D26, v3.14.0):** the 2026-11-13 review (`docs/review/2026-11-13/`); safety and
logic, the engine moves.
- **Hold:** the fitted pre-dose level, OR the newest level drawn after the last given dose and after the
  distribution phase carried down the fitted terminal slope (the user's ruling U1; `measuredHoldLevel`,
  `fittedTerminalRate`), at or above `TROUGH_HIGH_MGL` (20) leads the answer with "Hold: next dose not
  before <time>" (`firstDosePlan` → `hold`, `resumeH`, `holdNoTime`, `holdBasis`). The resume time is the
  later crossing. "After the distribution phase" reuses `interpretLevelTiming` (not during the infusion,
  not immediate post-infusion) and, for a 2-comp fit, `hdRedistributionWindowH`; no new constant. The
  hold line names its basis. The 0.25 h step is search mechanics; `HOLD_SEARCH_MAX_H` is a PREFERENCE,
  72 h from the due time (U2): past it "Hold: recheck a level before the next dose", no clock time
  anywhere, no projection. A planned dose at 20 or more is the dose held (R5). Under any hold the Next
  line, Copy summary and the announcement say "Recheck a level before the next dose" (final review C1;
  `nextLevelFit(r, conf, plan)`, `bayesNextStep`; k82 moves `#b-next` and `#b-voi` with the hold). A
  refusal holds too on the fitted or the carried measured level (`noSolutionHold`, I2). The Trough level,
  two-level and random-level modes hold too (`troughHold`, the same horizon; a measured level below 20
  by the due time is no hold, and one drawn after the due time is judged as drawn, never carried back
  up: I3, I4, N2); with no measured level the Trough module never holds.
- **One set of ceilings:** `findOptimalDose` judges each candidate through `evalRegimen` (2 g a dose,
  4.5 g a day, AUC₂₄ 700). Nothing admissible in 400–600 is a refusal, "No regimen recommended", naming
  the intervals q6h–q48h that work (R7). A current Trough regimen over AUC₂₄ 700 is said at alarm tier;
  over a dose ceiling only it reads as in AUC Precision (U3, below).
  CrCl under 10 with no level: "No empiric maintenance regimen" in both modules. The Trough module shows
  the augmented-clearance caution; its CrCl is not capped (D-c).
- **Only sourced numbers:** the severe-renal advice is Rybak 2020 Rec 11 (actual body weight, at most
  `HD_LOADING_MAX_MG`), then measured levels; no mg/kg and no interval (`SEVERE_RENAL`,
  `severeRenalNote`). Once a dose is given or a level exists the note says "No further dose until a level
  is drawn", with no loading-dose sentence, and no clamp sentence unless a clamp happened (final review
  I5); once a dose is given the verdict, Next line and print say it too (`severeRenalFollow`/`Next`, N3). The Trough loading dose is capped at the same maximum (`calcLoadingDose`), the
  augmented-clearance advice lost its unsourced figures, and the HD empiric caption reads the constant.
  `VERY_LOW_CRCL_THRESHOLD` (10) is still unsourced and recorded open.
- **Refused input:** a level dated after the analysis (one minute's tolerance); a two-level steady-state
  level later than the interval plus `TROUGH_TIMING_WINDOW_H` (0.5 h, a preference, R14).
- **The Next line reads the fit** (`nextLevelValue(…, fit)`, `nextLevelFit`): a conflicted fit (Low or
  Very low, a level missed by 2 SD, a second MAP solution) gives "A further level is recommended"; any
  cap-bound answer gives "Confirm the clearance with a level". The Low line names its cause
  (`confidenceLead`); "a fit the tool itself does not trust" is gone.
- **Decision defaults:** a charted dose above 2 g or 4.5 g a day is not recommendable but not unsafe
  (D-a, now the user's ruling U3 in both modules, `doseCeilingBreaches`); a continue above a ceiling leads
  with the caution, naming the limit, in Copy summary and the announcement too (`ceilingCautionOf`, one
  wording; final review I6). The Trough module continues such a regimen in range with the same caution;
  out of range its assessment stands at caution tier, never "increase". A kept regimen under Low confidence says "Draw a level." there too (R26). Better
  regimens set aside for their trough are said to be (engine M2).
- **Print:** every report ends with `DISCLAIMER_TEXT`, written once, through `_prFooter`.
- **Profiles:** `snapshotPatientCore(source)` reads the module on screen. A shared field that differs
  between the columns refuses the save, naming both values, with one copy action (`k99`, D-e, R19). A
  course travels with a save only when the other column's demographics are filled and agree (R18, R22).
  `dial` is stored and loaded only with Goti (R21). `validProfile` on read; unreadable JSON is kept under
  `ainadara.profiles.v1.bak`; ids and labels go through `escHtml`. A load clears both columns. Trough
  Clear resets the weight basis, amputation, HD flag (since D28, Renal replacement to None) and PD form (R20, R22), never the PD local
  settings, and a blank local setting never overwrites a stored one (R23).
- **Parity against v3.13.0 (`edc5b53`):** 72 differences, all listed in D26: 64 in six `findOptimalDose`
  calls (the ceilings and the refusal, Task 3) and 8 additive `calcLoadingDose` fields (Task 4b). The final
  review's fix waves add none (0 against `73a1936` and `871234c`); SUITE 44.27–44.41 and the `D26: final
  review` browser checks pin them. The user ruled the three open questions on 2026-11-15 (U1–U3), and U4
  removed the superseded March build from `archive/`.

**Release 2 (D27, v3.15.0):** the review's test, model and UI findings; two Hold cautions; the engine moves.
- **Tests that can fail:** Hughes constants parsed (rule 6); `EXPECTED_TOTAL` pins the count in all three
  suites; `docs/audit/mutation.cjs` (63 mutants, in memory, never writes `index.html`) and CI
  (`.github/workflows/test.yml`) on every push.
- **Resize and theme repaint canvases only** (`redrawAllCanvases`); the result is never rebuilt.
- **MAP starts:** three-parameter fits also start at ±1 and ±2 SD on Vp (`mapFit(…, omega2Vp)`). Hughes missed
  the lower minimum 7 and 6 times in 10,500 fits per seed before, 0 after; Goti 0 throughout. The corpus Hughes
  case moves (parity below).
- **Hughes out of population:** one caution line in the confidence slot names every Table 1 covariate outside
  its range (`HUGHES_MIN/MAX_*`, the values the fit used); the patient's own numbers, never rounded onto a bound.
- **Early levels:** a fit whose MOST RECENT level is before steady state (`latestLevelEarly` over
  `earlyLevelFractions`, below `SS_FRACTION_EARLY`, R47) reads the early `AUC_UNCERTAINTY` row; one row per fit
  (`fitUncertaintyRow`) feeds the dots, the likely range, `regimenDecision`, the Next line and print.
- **Holds:**
  - A planned dose the answer holds is never drawn as given: it is off the curve, marked "held" on the strip
    (`heldPlannedDoses`).
  - The 72 h horizon counts from the later of the due time and now, or the planned dose, and every surface names
    the origin (R51, R54). A Trough level fallen to 20 by now is no Hold (`calculationNowH`).
  - **U5:** on non-HD Goti a fitted-only reading at 20 or more is one caution line, not a Hold: "… no level drawn
    since the last dose confirms it. Draw a level before giving the next dose."
  - **U6a, bounded by U7:** in AUC Precision, a Hold whose only measured basis is a level drawn within
    `FIRST_INTERVAL_CAUTION_H` (12 h, a preference) of the start of the course's first dose and before the second is the
    same caution: "Repeat the level before giving the next dose" (`firstIntervalLevel`, `holdBasisOf`). A later level
    before the second dose (a trough on q24h or q48h) is an ordinary measured Hold.
  - **R59:** the fitted and the carried measured level both at 20 or more is a Hold on both bases on every model, Goti
    and a first-interval level included (it replaced R55; R57's fitted-basis clause could no longer arise and went).
  - Under either caution the regimen and first dose stand. One helper (`holdCautionWords`) words the caution line,
    the Next line, the panel, Copy summary and the announcement; a refusal says "… before any further dose" and draws
    its planned rows as held; the projection note repeats the caution. No ruling id reaches the screen. A refusal
    with nothing planned, Goti-HD and the Trough module are unchanged (R53, R55, R56).
- **UI:** focus clear of the pinned footer and `--terracotta-ink` everywhere; PD announced and its chart readable;
  one notation (`userNotation`, display only); 44 px targets at 375 px; Delete all profiles with Undo, and profile
  ages; worded tinkerer refusals; a handler failure shows `#action-status`.
- **Code health:** one `LN2`/`halfLife`; `MATRIX_DOSE_STEP` and `INPUT_LIMITS.dose` everywhere; dead code gone;
  own-key `__runAction`.
- **Parity against v3.14.0 (`b410477`):** 23 differences, all listed in D27: 12 `mapFit` (Task 17), 2
  `solveTwoLevelsPK.t12` (7.9983 → 8), 5 additive `computeGuidelineDose().capped`, 4 additive
  `findOptimalDose().highestAny`.
- **Open for the user:** whether the Hughes line should lower confidence; whether an in-range regimen judged on the
  early row gets ruling 3's protection.

**Release 3: dialysis (D28, v3.16.0):** one renal-replacement selector, CRRT and hybrid references, a
level-based CRRT answer and a haemodialysis reading from your settings. Not clinically validated.
- **The gaps closed:** a CRRT patient was fitted silently as a non-dialysis patient; a hybrid (SLED / PIRRT)
  session could only be typed as haemodialysis; daily sessions passed without comment.
- **One selector** (`RRT_KINDS`, `setRrt`, `#t-rrt`/`#b-rrt`, "Renal replacement": None, Intermittent
  haemodialysis, Hybrid (SLED / PIRRT), CRRT, Peritoneal dialysis) replaced `#t-hd`, `#b-dial` and `#b-pd`.
  `state.rrt === bState.rrt`; `bState.dial` is derived (`rrt === 'ihd'`), so the engine is untouched. Off None the
  four creatinine-based Trough modes are `aria-disabled` with a reason (R64). AUC Precision refuses CRRT before
  anything is fitted, refuses hybrid, and on haemodialysis refuses every tile but Goti 2018 · HD. A refusal clears
  `bState.result` (R72) and goes when the selector or tile changes. Profiles save `core.rrt`; older ones map
  through `rrtOf`; one with both a PD form and an HD flag is refused on load (R74).
- **Sessions:** typed rows (`ihd`/`hybrid`); hybrid to 24 h (`INPUT_LIMITS.hybridHours`), haemodialysis still 12 h;
  a mismatch is a blocking error naming the row, and under None every row is one (R104: a Trough Clear sets None and
  keeps the rows); `parseBayesSessions` is the one reader. More than
  `HD_SESSIONS_PER_WEEK_CAUTION` (3) session starts in any seven calendar days is one caution on Goti-HD that
  changes no number (U8, R77).
- **References** (`rrtReferenceDoses`/`rrtReferenceHTML`): Rybak 2020 Rec 16 (CRRT, B-II) and Rec 15 (hybrid, B-III)
  for actual body weight, each cell with its mg/kg, capped at the lower of 3 g (Rec 11) and the local maximum
  (`vanco.rrt.local`, U10), the cap named. CRRT says where an effluent rate lies against 20–25 mL/kg/h and never
  scales a dose. Hybrid shows no pre-session band.
- **CRRT, level-based** (`crrtAnswer`): the decline between this patient's own levels, level to level, used only
  while one circuit run covered it at one rate and modality and neither level was within
  `POST_DISTRIBUTION_MIN_H` (1 h, Rec 2a) of an infusion's end, and the levels were at least `PD_MIN_INTERVAL_H`
  (12 h) apart, as PD reads them (R103, the final review's C1: a recheck an hour later had doubled the dose); two
  levels at the same minute are refused by name. With one level, "Draw a level" shows the Rec 16 reference too
  (R107). The projection needs one run covering from the end of the last used interval to the next draw with no
  setting change (R91 revised); otherwise "Draw a level".
  250 mg rows judged at the next draw; `pickGoalStep`; no AUC (R61); no creatinine, model or effluent scaling.
- **Haemodialysis reading** (`hdReading`, Trough `ihd`): pre × your fraction remaining, then V × (your target
  peak − that), from four settings in `vanco.hd.local` (U11). The repository ships no value; no setting, no reading.
  Shown below the Goti-HD pointer, never instead of it; refuses a level during a session or within
  `RRT_NO_SAMPLE_AFTER_SESSION_H` (2 h) of one.
- **Shared, not copied (rule 2):** `solveIntervalK`, `pickGoalStep`, `peakEquationDose` (PD, CRRT, HD);
  `doseCapOf`/`cappedWeightDose`; `levelAfterNow` with `FUTURE_LEVEL_TOLERANCE_H`; one goal control for PD and CRRT
  with a value per mode (P2). PD is unchanged (46.44, `docs/audit/pd-parity/`).
- **The Trough result placeholder** says what each renal-replacement mode gives, with no CrCl or AUC₂₄ promise off
  None (`RESULTS_PLACEHOLDER`, `syncResultsPlaceholder`, R106).
- **Parity against v3.15.0 (`bcee5dd`): 0 differences.** The corpus reaches no dialysis path; SUITE 46 is the record.

**v4.7.0 (D44): baseline creatinine and AKI in AUC Precision (2026-12-21).** Not clinically validated. Minor: an input and an
answer line; the dose never moves (engine parity 0 against `1e7bf35`).
- **Input:** "Baseline SCr", one value or a range, **shared by both modules** (the user's ruling U28): two core fields
  (`scrBaseline`, `scrBaselineHi` in `PATIENT_CORE_FIELDS`; AUC `b-scr-baseline`/`-hi` in the Serial SCr fold, Trough
  `scr-baseline`/`-hi` in Creatinine options; unit hosts). A module switch carries the pair only into a column with neither end
  typed (`carryPatientDemographics`); one reader `scrBaselineOf` / `readScrBaseline`; in `FORM_FOLDS`, the gists, the
  fingerprint, Clear (`k121` redraws).
- **Staging, KDIGO creatinine only:** `kdigoFoldStage` (an undated baseline: folds only; 4.0 mg/dL is stage 3 only with an AKI;
  the Trough banner reads it too, rule 2); `kdigoStageAt` (one reading against those before it; `kdigoStage`, the badge's history,
  is its maximum); `akiAssessment` (the newest serial reading, else the main field: its own serial stage, and against both ends of
  the baseline; `stage` at the upper end, `stageMax` at the lower; **`on` only at the upper end**, the user's ruling U27; "falling"
  only after a 0.3 mg/dL fall from the peak; `scrTimeH`). Host rounding is absorbed by `foldAtLeast` / `scrAtLeast`
  (`SCR_HOST_ROUND_REL` 1e-3, `SCR_HOST_ROUND_ABS_MGDL` 1e-4; numerical, not clinical).
- **Routing:** any AKI is unstable renal function → Goti, in the flow chart's place; the baseline's upper end also joins the MHHS
  rise (`renalInstability(readings, entered, scrNow)`), which still routes alone.
- **The answer:** one "AKI" caution (`answerAlerts`, `akiLagText`: rising may overstate clearance, falling back may understate
  it; Rybak 2020 Table 2 recommendation 4, B-II). Until a level is drawn after the newest dated creatinine (`akiAwaitsLevel`),
  Next is "Draw an early level: renal function is changing", a trough before the 2nd dose on q24h or longer, the 3rd on shorter
  intervals (U26, PREFERENCE: `AKI_EARLY_LEVEL_DOSE_*`; the user kept this mapping, U29: counted from the first maintenance dose, a
  loading dose not counted). Off dialysis only (`r.aki`). The Trough banner says the same (U30): a scheduled regimen can continue,
  checked by an early level at that time; "Avoid scheduled dosing" is gone.
- SUITE 62 (62.1–62.20), mutants R19-1–R19-30 (R17-5, R17-8, I4-15, R14-13, R8-4, R14-5 re-anchored), eight browser checks.

**v4.8.0 (D45): no HD dose sized across a session the fit cannot see past (2026-12-23, branch `hd-unanchored-session`,
not released).** Not clinically validated. Minor: an HD answer changes; the fits do not (engine parity 0 against `1186894`).
See the HD dosing note above and `docs/v3-decisions.md` D45 (its rulings 1–4 await the user's review). SUITE 63;
mutants R20-1–R20-16. The user's real case is a private test outside this repo (`Pharmacy/private/vanco/`).

**v4.9.0 (D46): the session-aware haemodialysis model (2026-12-23, branch `hd-session-model`, not released).**
Not clinically validated. Clinical: a dialysis fit and its dose change once sessions are logged; engine parity
reads 0 against `e34f526` only because the parity corpus logs no sessions, so SUITE 64 is the record. The user's
two rulings (U31) fix the rate at Hui 2019's 3.86 L/h and switch the model on only when sessions are entered.
See the HD dosing note above and `docs/v3-decisions.md` D46. SUITE 64 (64.1–64.13); 34.6 rewritten, 54.8's wiring
assertions updated; mutants R21-1–R21-19, with R11-15, R11-17, R11-26 and R20-14 repointed. The user's real case stays a
private test outside this repo (`Pharmacy/private/vanco/`), where it now sizes 500 mg after session 2.

**v4.6.0 (D43): a 2 g dose only when nothing smaller works (2026-12-21).** Not clinically validated. Minor: the dose
moves (parity 191 against `2f9c8ba`: 24 optimiser, 167 matrix; D32's 195 in reverse).
- **The user's ruling U23** reverses U19, U21 and U22. `AUC_DOSE_MAX_PER_DOSE_MG` is 2,000 again (name and readers kept).
  `rankRegimenCandidates`: when any in-band regimen is below 2 g, only those compete. `regimenDecision`: after the
  safety, band and margin filters, a 2 g candidate is dropped when one below 2 g remains. Exact ties: the 2 g dose yields.
- **Never toward underexposure:** both filters act only inside the set that already reaches the band or earns the change.
  A running regimen is judged as before (a charted 2 g q12h in range is continued; above 2 g is "above the conventional
  ceiling" again, U3).
- **The trough-20 floor outranks it** (final review C1): the 2 g regimens are set aside only when the best exposure below
  2 g keeps a trough under 20 (`bestTieSafe`); CL 1.70, V 130, target 580 stays 2 g q48h (17.8), not 1 g q24h (21.0).
- Within the band an answer can be lower (a change can have 1–2 fewer in-range dots; D43 records it for the user).
- SUITE 61 (61.1–61.7); SUITE 50.1–50.6 record the reversal; mutants R18-1–R18-7 (R7-1/3/4 retargeted).

**v4.5.0 (D42): the suggested model follows the institutional flow chart (2026-12-21).** Not clinically validated. Minor:
the suggestion, one quiet line and one box; no dose, default model, decision or confidence changes (parity: 35 differences,
all in `getModelRecommendation`).
- **Routing** (`getModelRecommendation(nLevels, isICU, tbw, htCm, onHD, route)`, the MHHS 2024 flow chart p. 5, first match
  wins): HD → Goti-HD; vasopressors (`#b-vaso`) or pregnancy (the scope flag) → Goti; SCr > 6 → no model ("one-time doses by
  levels", `recommended: null`); unstable renal function (`renalInstability`: newest dated serial SCr vs the lowest earlier,
  a 0.5 mg/dL or 50% rise) → Goti; SCr ≥ 3 → Goti; BMI ≥ 40 → Hughes; else Buelga. Reasons start "MHHS protocol:". `isICU`
  no longer routes; BMI 30–39.9 and two levels no longer suggest Goti. `readModelRoute()` is the one reader (mg/dL host).
- **Inputs:** ICU sets only a start's loading dose ("(sets the loading dose)"); the vasopressor box is in the fingerprint, case
  files and sessions; the tile mark follows every delegated input (beside `syncFormFolds`).
- **Quiet line** (`preLevelModelsText`, `.vx-premodels` in `.vx-conf`, Copy summary, print): before a level on Buelga, Goti's
  (and Crass's) AUC₂₄ for the same regimen. Not an alert, not spoken; `agPrior`'s second reader (R115 superseded in part).
- SUITE 60 (60.1–60.14, a case-derived fixture in relative hours), mutants R17-1–R17-27, five browser checks. The quiet
  line never shows under the severe-renal hold; under "no model" the class-3 and BMI 30–39.9 cautions still show.

**v4.4.0 (D41): Fit vs measured leads with the clinical reading (2026-12-02).** Not clinically validated. Minor,
wording only (engine parity 0). From the user's review of a one-level Goti case.
- **Closed line** `fitGist`: "Level higher than predicted (+4.4 mg/L) · Low confidence"; the section stays closed (user's choice (a)).
- **Opened:** "Confidence: …", the Metric | Value table (one row per level when several), Interpretation (`fitInterpretation`:
  "may indicate … clearance is lower", "could be higher", "Because … exposure remains uncertain" at Moderate or lower),
  Recommended action (`fitActionHTML` in `#b-fit-action`), then `details.ev-adv` "Advanced PK explanation", closed, holding
  shrinkage, MAP, why "may", the implied clearance, identifiability and the level-anchored clearance.
- **The action list quotes the Next line's sentence** (D26: only Next decides a further level); k82's refresh redraws it
  (`nextCtx.fd`). Never "probably" (engine audit: the residual's sign is right about the AUC only ~half the time).
- `FIT_BANDS` lose `verdict`/`clinical`, gain `degree`. SUITE 59 (59.1–59.10), mutants R16-1–R16-9, five browser checks.

**v4.3.1 (D40): the deferred fixes (2026-12-01).** Not clinically validated. Patch, presentation only (engine parity 0).
- **Methods bar:** `.calc-mode-bar[aria-label="Calculation mode"]` is a grid of 4 or 2 columns (`clamp(25%, (560px - 100%)
  * 999, 50%)` under `auto-fill`), never three and one; the Random level scenario bar keeps the flex rules.
- **Phone:** `.panel-left` gap 16 px at ≤ 600 px (22 above). At 375 px the run button is 1,645 px (Trough) and 1,681 px (AUC)
  from the column's top.
- **Band key** `#b-band-legend`: hidden while no dose is drawn (the severe-renal start), set in `refreshProfileGraph`.
- **A start always has a height:** `readBayesPatient` needs one, so the CrCl refusal precedes any start (58.1, R15-5).
- **Harness:** a `WeakMap` of selectors recorded as locators are made; no `Locator._selector`.
- SUITE 58 (58.1–58.5), mutants R15-1–R15-6, seven browser checks; engine parity 0 against `83eac1e`.

**v4.3.0 (D39): the input forms (2026-12-01).** Not clinically validated. Presentation only (minor): engine parity 0, no
default and no id a harness, profile or case file reads changes (`docs/audit/v4.2.0-form-snapshot.json`, `form-snapshot.cjs`).
- **Mode row:** the four methods only. The Peritoneal dialysis tab (`#mode-btn-pd`, `k84`) is gone; PD is set by the Renal
  replacement selector like CRRT, HD and hybrid (`setCalcMode('pd')` runs through `setRrt`); `k113` and the locked tabs stay.
- **Folds** (`details.form-fold`, `FORM_FOLDS`, closed every visit, never stored): Trough Amputation, Creatinine options
  (cystatin C, weight basis, CrCl override, baseline SCr, Known AKI; their outputs stay outside), PK model; AUC Serial SCr,
  How the course is read (the current intended regimen and two entry notes), More about the target (MIC, the scope flags,
  the ASHP/IDSA line); Saved profiles in both. Each gist (one pure function per fold) names every value that differs from its
  default, in full ink, or says none is set. **Every input inside a fold must be listed in `FORM_FOLDS`** (SUITE 57.2).
- **Refresh:** `syncFormFolds` after every delegated click/input/change/key and by name after a profile load (imports load
  through it), Clear, both Undos, a copy across, a unit switch; `renderProfileList` writes the count (`syncProfileFolds`).
- **A refusal opens the fold around its field** (`formTargets` → `openFoldsAround`; the error link opens it again).
- **Phone only (≤ 1000 px):** AUC Precision's title and Clear share a row (`.panel-head`, `display: contents` from 1001 px), the
  two add actions share a row (`.course-add-row`); the model tiles are two by two at every width. At 375 px the run button is
  36.8% (Trough) and 33.7% (AUC) nearer the column's top than in v4.2.0.
- **The start after a hold:** "… Then starting regimen …" in the announcement (`thenJoined`).
- **The browser harness** opens a fold (a real click on its summary) before it types into, presses or chooses in a control
  inside it, and selects PD in the selector; the v4.3.0 block reads fold state through evaluate.
- SUITE 57 (57.1–57.12), mutants R14-1–R14-31, ten browser checks; engine parity 0 against `d216a88`.

**v4.2.0 (D38): a starting regimen with no dose given (2026-12-01).** Not clinically validated. A new feature (minor).
- **What:** with no dose and no level, Run gives a starting regimen (`zeroStart`, `r.start`, `isStartResult`) instead of the
  refusal; a level with no dose is still refused. The answer is the no-level path reused (rule 2): no level, so nothing is
  fitted (every η 0), and `regimenDecisionOf`, the matrix, the dots, the alerts and the Models panel (`modelAgreement` now
  compares with no dose when there is no level; `priorComparisonHTML`) read as for a course with doses and no level.
- **Loading dose** (`startLoadingDose`, `START_LOAD_KINDS`), a line above the regimen or rate (`startHeadHTML`), never folded
  in: a continuous infusion, Rybak 2020 summary Rec 7 (Table 2 item 10), 15–20 mg/kg (it outranks ICU: Rec 10 is for
  intermittent-infusion administration); else ICU ticked (`b-icu`), summary Rec 10 (Table 2 item 12), 20–35; else BMI of 30
  or more (`START_LOAD_OBESE_MIN_BMI`, weight and height), summary Rec 12 (Table 2 item 13), 20–25; else none. All B-II. The
  middle (`START_LOAD_RANGE_POINT`, a PREFERENCE) × actual body weight, `roundDose250`, at most `HD_LOADING_MAX_MG` (summary
  Rec 11), over `autoTinf`.
- **When** (`startDosePlan`, entered from `firstDosePlan`): the first dose now or at a chosen time (`k82`, never before now);
  maintenance timed by `firstDosePlan` on the loading dose, one interval after it starts (the guideline's Loading Doses
  text), so a maintenance dose due at a fitted level of 20 or more is held as any first dose is; under a continuous infusion
  the rate starts when the loading dose ends (`ciPlanOf`, `ciSteadyAt`; k82 moves `#b-ci-from`, `#b-ci-ss` and Next).
  `firstDosePlan` reads `startAtH` only with no dose (a start with no loading dose). Next is `nextLevelTiming` as for a
  one-dose course (a pre-dose level before the second dose; the spec's "third or fourth" is recorded in D38 for review).
- **Words:** "Starting regimen (population estimate): no dose given yet"; Copy summary, the announcement and print lead
  "Starting regimen (population estimate), no dose given yet: loading dose … then …" (`startSentence`). Confidence stays
  "Population estimate" ("No dose and no level yet …"); nothing reads as fitted (Show the math, Parameters, Explore, the
  guideline line, the chart's key).
- **The chart:** the loading dose and `START_PLANNED_DOSES_DRAWN` (4) maintenance doses, or two days of the rate, as a
  projection from the first dose (`startPlannedDoses`); `drawProfileGraph`'s `opts.start` draws no fit and no prior; the
  band's key wears the projection's hue (`.lg-band-proj`).
- **Unchanged:** Goti-HD with no dose gives D16's Rec 13 table; PD, CRRT and hybrid refusals; the severe-renal hold.
- **Stale answer:** with no dose, the ICU box is in the input fingerprint (it sets the loading dose); with a dose it is not.
- SUITE 56 (56.1–56.13), mutants R13-1–R13-29, eight browser checks; engine parity 0 (the corpus never runs with zero doses),
  and eleven courses with doses render identically to v4.1.0 (D38).

**v4.1.0 (D37): continuous infusion in AUC Precision (2026-12-01).** Not clinically validated. A new feature (minor).
- **What:** a course entered as bags or rate periods (amount over hours, up to 24 h a row; "+ Add infusion", `k120`,
  `nextInfusionDefault`, starts a row when the last ends) is fitted as entered, and the answer can be a rate: a switch beside
  the target, "Intermittent | Continuous infusion" (`k118`, `bState.ciChoice`, `ciModeOf`, `syncCiSwitch`), defaults to
  Continuous when the course ends in a CI (`detectContinuousInfusion`: the trailing run of rows of `CI_MIN_INFUSION_H` (6 h) or
  more, each starting within `CI_CONTIGUOUS_H` (15 min) of the last one's end, a row of it started; presentation, rule 3). A
  press re-runs the answer. The fit never changes with the switch.
- **The band:** steady state 20–25 mg/L, AUC₂₄ 480–600 (`CI_CSS_MIN/MAX_MGL`; Rybak 2020 summary Rec 7, Table 2 item 10,
  B-II; AUC₂₄ = 24 × Css). The AUC target box is not used and the hint says so; MIC alerts read as before.
- **The decision (`ciDecision`, through `regimenDecisionOf` when `decisionArgs.ci` is set; `regimenDecision` untouched):**
  `regimenDecision`'s rule on the CI band: continue an in-range, safe rate unless a rate puts `CONTINUE_MARGIN_DOTS` more
  plausible AUCs in range; else the most dots, the smallest change, then the aim (`CI_CSS_AIM_MGL`, 22.5 mg/L). 250 mg daily
  steps to the daily ceiling; AUC₂₄ 700 applies; **no per-dose ceiling** (a bag is not a bolus). Ruling 3, R12, D-a and the
  cap-bound alarm carry over. With no CI running (the switch from intermittent) the answer is a start, no loading dose.
- **Pause, not Hold (`ciPausePlan`):** the fitted concentration now above AUC₂₄ 700 / 24 (29.2 mg/L) leads with "Pause the
  infusion until <time>, then restart at R", the time when the fit with the infusion stopped now falls to 25 mg/L
  (`HOLD_SEARCH_STEP_H`, `HOLD_SEARCH_MAX_H`; past it "recheck a level before restarting"). The intermittent Hold, first dose and
  projection row do not apply under CI.
- **Next:** "A level at any time from <time>", 90% of steady state (`CI_SS_FRACTION`) from the fit's terminal half-life,
  counted from the rate's start (`ciSteadyAt`). Notes: 30–60 mg/kg/day (`CI_MAINT_MIN/MAX_MG_KG`, Rec 7) and the dedicated line
  (summary recommendation 9, A-III), once. Every surface reads it: verdict (`ciVerdictHTML`), Copy summary (`ciSummary`), the
  announcement, print (`_prCiRecommendation`), Regimens (a list of rates, `ciRegimensHTML`), Current regimen, the Tinkerer's
  rate row (`k119`). Refused on haemodialysis (`ciDialysisRefusalHTML`); the severe-renal hold is unchanged.
- **Citations:** SUITE 46.94 refuses the abbreviation for summary item 9 anywhere (it was once a Table 2 number, R105), so
  the line is cited in full, "summary recommendation 9 (Table 2 item 7), A-III"; the rest as "summary Rec N (Table 2 item M)".
- SUITE 55 (55.1–55.14), mutants R12-1–R12-28 (and five older finds re-anchored), nine browser checks; engine parity 0 (the
  corpus has no CI rows).

**v4.0.0 (D36): clearance follows serial creatinine (2026-12-01).** Not clinically validated. The engine moves (major).
- **What:** with two or more dated serial creatinine readings, Buelga's and Hughes's population clearance follows them over
  the course (`clScheduleFor`): each draw gives m = CLpop(reading) / CLpop(most recent) through the model's own rule
  (`clDrawsFor`); between draws m is **interpolated in a straight line**, the earliest holds back to the start of the
  course, and the most recent (m = 1) holds forward, so every projection and the dose stay at clearance now (`CL_ind`).
- **Rulings:** the user's U25 chose a step ("last value holds"). `docs/audit/probe-tv-cl.cjs` showed the step
  over-predicting held-out levels in a moving creatinine, so the controller's ruling **R124** (a deviation from U25, for
  the user to review) chose interpolation, for Buelga and Hughes only (`CL_SCHED_MODELS`). **Goti keeps the most recent
  creatinine** (no held-out gain, heavier clearance-now tail in simulation); Show the math says so in one line.
- **null (v3.23.0's path, byte for byte):** fewer than two readings, one clearance, Goti, dialysis (every model), the manual
  CrCl override (Hughes too). The undated creatinine field is never on the timeline.
- **One propagation (rule 2):** `clSchedWalk` carries the compartments exactly across every dose start and end, schedule
  change and time asked for (`predictConc1compSchedAt` / `predictConc2compSchedAt`; the one-time `…Sched` forms); a null
  schedule returns the constant kernel's own result. The line is sub-stepped at `CL_SCHED_SUBSTEP_H` (0.25 h, numerical,
  not clinical; second order, 4.1e-5 against RK4). Routed: the three objectives (all levels in one walk), runBayesian
  (`r.clSched`, with `.draws`), `modelAgreement` (each model its own), `predictFittedAt` (holds, first dose, course figure),
  `fitDiagnostics`, `levelImpliedCL`, print's residuals, the chart (fit, band, prior) and the measured Hold's carried
  slope (`clSchedIntegral`). Steady-state answers read clearance now and are unchanged. Not saved with profiles (case
  files would carry absolute draw times).
- **Words:** "Clearance follows each creatinine, interpolated between draws; the dose is sized at the most recent, X (time)."
  (note, Copy summary, print); Show the math "Clearance over the course" (each draw: SCr, the model's CrCl, population and
  individual CL); the AKI caution cites Rybak 2020 Table 2 recommendation 4 (B-II; section summary 5). Creatinine through
  `fmtScr`.
- **The fit's model key** is its own branch (`fitModelKey`), not `bState.model`, which a page with no tile pressed lacks
  (the browser check found the first build fitting such a page without its schedule).
- SUITE 54 (54.1–54.11), mutants R11-1–R11-27, seven browser checks; engine parity 0 (the corpus has no serial creatinine).
  Evidence: `docs/audit/probe-tv-cl.cjs` (three truths, four arms, two seeds; tables in D36).

**v3.23.0 (D35): units on entry (2026-12-01).** Not clinically validated.
- **Two switches, one preference for the page** (`setUnitPref`, `k117`, `vanco.units`): "mg/dL | µmol/L" and
  "kg · cm | lb · in" in both modules; default mg/dL, kg, cm; without storage it lasts the visit.
- **The hidden canonical host:** each measure's old id (`tbw`, `height`, `scr`, `scr-baseline`, `b-tbw`, `b-height`,
  `b-scr`, `pd-load-kg`, each serial row's `.b-scr-val`) is a hidden input in mg/dL, kg or cm; a visible field
  (`<id>-u`, `.b-scr-u`) in the chosen unit writes it (`syncUnitField`, `k116`). Every reader reads the host, so the
  engine, profiles, case files, Copy summary and print are unchanged. **Read and write the host, type into the field**
  (the browser harness's `typeInto` maps the eight ids to their `-u` fields).
- **Host → field is structural:** `bindUnitHost` puts an instance `value` property on each host that redraws its field,
  so any write from code is shown; a drawing never writes the host (no drift). Rows bind when built and when Undo
  rebuilds them. A converted entry is stored to `UNIT_HOST_DP` (4) places; the canonical unit is stored as typed and
  shown as stored, never rounded (a deviation from the design, D35 call 6).
- **Refusals** name the limits and value in the unit typed (`unitLimitMessage`, limits rounded inward); the check stays
  canonical. `formControlFor` sends the error link to the visible field.
- **Creatinine in words follows the switch** through `fmtScr` / `scrShown` (`fmtScrMath` where a formula reads it,
  `fmtScrKdigo` for KDIGO's 26.5/353.6 µmol/L, `fmtScrRule` / `scrAltRange` for a model's published mg/dL); under mg/dL
  every string is v3.22.0's. SUITE 53.9 refuses a new literal "mg/dL" beside a creatinine outside its allowlist.
  Weights and heights in results stay kg and cm; print shows "180 lb (81.6 kg)".
- SUITE 53, mutants R10-1–R10-18, eleven browser checks; engine parity 0.

**v3.22.0 (D34): two more reviews (2026-12-01).** Not clinically validated.
- **Opening tab:** AUC Precision opens first (U24, `openDefaultModule`; the markup keeps Trough-Based without script).
  The browser harness returns each navigation to Trough-Based for the old flows.
- **New alerts:**
  - "MIC above 1" (Rybak 2020 Rec 5; the in-band label names the MIC-1 band);
  - "Models cross a threshold" (fitted, non-comparator models straddle 400 or 600).
- **Alert placement:** alerts moved under the Next line (confidence and Next stay on the first screen at 1280 × 800)
  and are read aloud.
- **Wording:** the serial-SCr help text now matches `selectEffectiveScr`; "(simulated)" in the Copy summary.
- **Declined (U23):** pediatrics, cross-tab profiles, per-session HD modelling, MAR paste.
- **Roadmap:** units (v3.23.0), time-varying CL with step SCr (U25, v3.24.0), continuous infusion (v3.25.0),
  zero-dose start (v3.26.0).
- SUITE 52, mutants R9-1–R9-6; engine parity 0.

**v3.21.0 (D33): the external review (2026-11-30).** Not clinically validated.
- **Alerts in the answer card** (`answerAlerts`, between the regimen and confidence, and in the Copy summary):
  - a daily dose of `HIGH_DAILY_DOSE_ALERT_MG` (4,000 mg, sourced: Rybak 2020 Rec 12 A-II and Lodise 2008, not a
    preference) or more, naming what the answer rests on;
  - any ticked `SCOPE_FLAGS` box (pregnancy, ECMO, major burns, CF, fluid shifts): "outside the models".
  Display only.
- `.vx-band-src` says the range is simulated. `nextWhenHTML` / `nextLevelTiming` add the sample and window under a
  Next line that asks for a level (a peak after late levels only, else a pre-dose level).
- **Case files:** Export per profile and Import per section; `caseFileOf` / `caseEntryFromFile` move dates so the export
  day reads 2000-01-01; `validProfile` gates import.
- `docs/audit/validate-cases.cjs` scores held-out levels and reference fits on case files kept outside the repo.
  `docs/validation-protocol.md` is the draft study protocol.
- SUITE 51, mutants R8-1–R8-9, five browser checks; engine parity 0.

**v3.20.0 (D32): the DoseMeRx comparison (the user, 2026-11-23).** Not clinically validated. The user compared three of their
patients with DoseMeRx (kept privately, never in this repo). Our Buelga fit reproduces DoseMeRx's individualized Buelga
to three figures; the differences were a dose ceiling, an AUC definition and a model choice.
- **U19 (reversed by U23, D43, v4.6.0: the ceiling is 2,000 mg again):** AUC Precision's per-dose ceiling was `AUC_DOSE_MAX_PER_DOSE_MG` (2,500 mg, the user's protocol maximum); the
  conventional `DOSE_MAX_PER_DOSE_MG` (2,000) stays for the Trough module and every dialysis path (and the Goti-HD
  reference grid). `doseCeilingBreaches`, `evalRegimen`, `capBoundFlag` and `exposureMatrix` take the ceiling as an
  argument; the 2 g default is the Trough module's. **U21:** 2.25 g and 2.5 g are recommended as DoseMeRx does (a
  "conventional first" draft, R118, was removed at the user's word). **U22:** on an exact tie only the 2.5 g ceiling yields
  (the 76 M rule read at the new ceiling), so 2 g q24h now beats 1 g q12h and 2.25 g q24h beats 750 mg q8h. 174 of 729 grid
  answers move (D32).
- **U20:** the Dose Tinkerer shows the course figure (`courseFinalIntervalExposure`): the last interval of N doses
  (`COURSE_DOSES_DEFAULT` 3, field `b-tink-n`) from the projection's first dose, drug on board included: what a DoseMeRx
  Custom Dose of N reports (500 mg q24h x 3: 428.9 vs steady state 413). Display only; not on dialysis.
- SUITE 50 (50.1–50.9), mutants R7-1–R7-8, four browser checks. Parity against v3.19.0 (`4475020`): 195 differences: 167
  in `exposureMatrix`'s dose range, 28 in four `bayesDoseOptimizer` answers at the same exposure (U21/U22).

**v3.19.0 (D31): the dialysis rulings (the user, 2026-11-18).** Not clinically validated. D28's open questions, answered
from the user's practice (the HD level is drawn with the morning labs, the session time varies) and their institutions'
protocols, read privately (no protocol text enters this repo).
- **U16:** "pre-HD" is within 24 h before a session (`HD_PRE_LABEL_H`, was 12), so a 04:00 level before a 17:00 session is
  pre-HD for the one-time hold, the 15–20 check and the pre-dialysis SCr. The Trough haemodialysis reading refuses a
  level drawn more than that before the session ("Not a pre-dialysis level"); one constant for both.
- **U17:** a CRRT starting level more than `CRRT_LEVEL_MAX_AGE_H` (72 h) old gives "Draw a level" with the Rec 16
  reference (`reason: 'stale'`); the decline is kept.
- **U18:** CRRT levels under 12 h apart stay unused (R103). No code change.
- SUITE 49 (49.1–49.7), mutants R6-1–R6-6, one browser check. Parity against v3.18.2 (`0e81a23`): 0 (the corpus reaches no dialysis path; SUITE 49 is the record).

**v3.18.0 (D30):** the user's concern about underdosing obese patients. Not clinically validated.
- **Before a level, every model:** with no level, Models compares each applicable model's population estimate
  (`priorComparisonHTML`): CL, AUC₂₄ on the regimen, and the daily dose for the target's middle. One
  `modelAgreement` call (`agRun`) is `agAll` with a level (confidence reads it) or `agPrior` without one (only the
  Models panel reads it, R115), so no confidence label, decision, summary or print changes.
- **Crass 2018** (J Antimicrob Chemother 73:3081; `CRASS_*`, `crassPopCL`): CL = 9.656 − 0.078·age − 2.009·SCr +
  1.09·male + 0.04·TBW^0.75 (Table 2 footnote). Before a level only, BMI ≥ 30, off dialysis, CrCl ≥ 30 on AdjBW; counted,
  no band (`noBand`), its out-of-range covariates named; none below 0.5 L/h (R116, R117). Never fitted to a level (the user's ruling
  U14): the supplement gives the parameter distributions and covariance (Tables S2, S3), but no residual-error model
  is published. Private PDF and source note in `…/Literature/`.
- SUITE 48 (48.1–48.9), mutants R5-1–R5-8, one browser check. Parity against v3.17.0: 0.
- **v3.18.2:** the Crass note says the missing piece is the residual-error model, not the variance.
- **v3.18.1:** the forest plot's label column fits its longest label (`labelOf`; the plot area stays 354 wide), so
  "Hughes 2-comp · FFM · comparator" is no longer cut off; the BMI 30–40 advice reads "…here; at BMI 39.9 it is shown…".
  48.10, R5-9, one browser check (no label's box starts left of 0).

**v3.17.0 (D29):** two changes from the user, 2026-11-17. Not clinically validated.
- **Hughes as a comparator from BMI 39** (`HUGHES_COMPARATOR_MIN_BMI`, PREFERENCE): between 39 and 40 the Models
  panel fits Hughes 2024 beside the applicable priors, marks its row "comparator" with the reason, and leaves it
  out of the spread, the AUC range, the count and the confidence sentence (`rows[].comparator`; `ag.n` counts
  peers). At 40 and above, or with Hughes in use, it is a counted peer as before. Goti stays the recommendation.
- **The way back from a locked Trough tab:** a press on a creatinine-based tab while Renal replacement is not None
  still changes nothing by itself (R64), but the line under the tabs (`rrtModeNoteHTML`) then offers one action,
  "Set Renal replacement to None and open <tab>" (`k113`), focused. No not-allowed cursor. The user's report:
  after the Peritoneal dialysis tab the only way back was the selector further down, or Clear all fields.
- SUITE 47 (47.1–47.8), mutants R4-H-1–5 and R4-P-1–3, three browser checks. Parity against v3.16.1: 0.

**v3.16.1 (patch, D28 addendum):** a missing-input or data-check refusal heading in PD, CRRT and the HD reading
takes `vx-regimen-refuse` (ink); `vx-regimen-hold` (alarm) stays only on the Trough and AUC Precision safety
refusals ("No regimen recommended", "No empiric maintenance regimen"). 46.99 and mutants R3-P-1–5 pin it. The
browser checks count Cloudflare's injected script per document served (`cfServed` in `watch`), so a run against
the live site reads 0 console problems. Parity against v3.16.0 (`be3c4dd`): 0 differences.

**Not implemented — do not imply otherwise in the UI:** session-clearance HD modelling,
intradialytic dosing recommendations, a Bayesian CRRT model, AUC in CRRT, a level-based hybrid answer,
SLED / PIRRT dosing beyond the guideline reference, continuous infusion outside AUC Precision or on any dialysis path, intraperitoneal dosing, AUC or
Bayesian dosing for peritoneal dialysis, paediatrics, neonates.

## Rules that are not negotiable

1. **Never ship a clinical constant whose provenance you cannot state.** Every model
   parameter carries a source comment naming the paper, table and value. If you cannot cite
   it, do not add it. This project has already shipped one unsourced prior — a power model
   labelled "Buelga" that was not Buelga (see `docs/audit-2026-09.md`, finding A2).
2. **One implementation per concept.** There is exactly one `calcIBW`, one `calcCrCl`, one
   `pickCrClWeight`, one SCr policy. Four near-duplicate CrCl functions with three different
   SCr floor rules is how the same patient got different clearances in different tabs.
3. **Recency beats frequency for regimen detection.** The current regimen is the most
   recent consecutive pattern, never the modal interval over the whole history. A modal
   reading reported a deliberate q12h→q8h order change as an accidental early dose. And
   regimen detection is a *presentation* layer: Bayesian fitting always uses the actual
   timestamps, and history is never rewritten into an idealised schedule.
4. **Serum creatinine is used as measured.** Rounding a low SCr up in the elderly is not
   evidence based and under-doses — 92.9% subtherapeutic in Drugs R&D 2017;17:463-70. The
   one exception is `SCR_POLICY.GOTI_MODEL`, which exists because Goti's parameters were
   *estimated* on truncated SCr; it is model fidelity, not clinical rounding, and it must
   never leak onto the displayed CrCl or another model.
5. **Validation thresholds are stated in absolute clinical units**, never as a ratio against
   a moving baseline. A "≥25% better than the population prior" gate fails when you improve
   the prior. See `docs/validation-threshold-decisions.md`.
6. **Never hand-copy a constant into the test harness.** `harness_constants.cjs` parses them
   out of `index.html` and throws if one goes missing.
7. **The theme is mirrored, not invented.** Tokens come from
   `~/mission-control/domains/ainadara/philosophy/design-tokens.md`, which is extracted from
   the live ainadara.com stylesheet. If they drift, re-extract there — the site wins. Two
   documented extensions exist (a raised card level, and a danger red) because a clinical
   tool needs states a marketing site does not. Theme code must degrade to a no-op without a
   real DOM: the harness runs this script in a Node `vm` with a stub that has no
   `documentElement`.
8. **A preference weight is not a clinical constant, and must say so.** Rule 1 forbids
   shipping a clinical number without provenance. A number no paper sets is a preference: its
   source comment says "PREFERENCE (rule 8)", what it orders, and whether it can change a dose.
   `grep -n PREFERENCE index.html` is the authoritative list. As of 2026-12-01 (v4.3.0, which adds none) they are:
   - **Wording and display only (never a dose):** the unit display digits (v3.23.0: whole µmol/L, 0.1 lb and in; the
     read-back 0.01 mg/dL, 0.1 kg, 0.1 cm) and `UNIT_HOST_DP` (4, v3.23.0: a value typed in µmol/L, lb or in is stored
     in mg/dL, kg or cm to 4 places, below any assay's or scale's resolution; it orders nothing); `COURSE_DOSES_DEFAULT` (3, v3.20.0, U20's course length); `NEXT_LEVEL_MIN_GAIN` (0.15); the 1 and 2 sigma
     splits in `FIT_BANDS`; `MODEL_AGREEMENT_BANDS` (10% / 20%); `SS_FRACTION_NOTE` (0.9, the Trough
     module's "three doses is not steady state" wording only; AUC Precision reads `SS_FRACTION_EARLY`);
     `AUC24_MODEST_BELOW_MIN` (325); the Trough AUC band (±22% / ±30%); `MAP_TIE_OBJ` /
     `MAP_SPLIT_CL` (two MAP minima); `NOTE_CLAMP_CHARS` (300); `PROFILE_ARRIVE_MS`; and the
     weight-based guideline comparison line's `GUIDELINE_DOSE_CAP_MG` (2,500) and
     `GUIDELINE_INTERVAL_BY_CRCL` (CrCl 90 / 50 / 30 / 15), which no source states (Task 21); and
     `HUGHES_COMPARATOR_MIN_BMI` (39, v3.17.0, the user's ruling): from it to 40 Hughes is a Models comparator,
     shown and never counted in the spread, so no confidence label or dose moves; and `START_PLANNED_DOSES_DRAWN` (4,
     v4.2.0): the maintenance doses the curve draws after a start's loading dose.
   - **Labels and windows that gate an answer:** `HD_PRE_LABEL_H` (24 h since v3.19.0, the user's ruling U16; 12 before;
     the Trough haemodialysis reading refuses a level drawn earlier) and
     `HD_POSTSESSION_HALF_LIVES` (3, the redistribution window, `hdRedistributionWindowH`, which
     since D26's U1 also marks a 2-comp level as past the distribution phase for the measured
     Hold); `HD_POSTSESSION_DOSE_WINDOW_H` (6 h); `HD_ONE_TIME_GAPS_H` (24/48/72, default 48);
     `TROUGH_TIMING_WINDOW_H` (0.5 h); `PD_EARLY_LEVEL_H` (24 h) and `PD_MIN_INTERVAL_H` (12 h; CRRT reads it too
     since R103, so it decides whether an interval is used for a CRRT dose); the
     PD AM-labs default (06:00); and the level-timing narrative's 0.5 h "immediate post-infusion"
     boundary (`interpretLevelTiming`), which U1 also reuses.
   - **Preferences that order or time a dose:** `CONTINUE_MARGIN_DOTS` (2 of 20, when an in-range
     regimen is changed); `CONFIDENCE_SIGMA` (2/3/4, which since D26's ruling 3 gates one decision,
     `finalizeDecision`); `INTERVAL_PREFERENCE` (24, 12, 48, 8, ties only); the CrCl → interval
     cut-points (`suggestInterval`); the HD and PD 250 mg step nearest the goal's middle; the
     weight-based level-dosing cuts; the one goal pick (`pickGoalStep`, D28), PD's 250 mg step nearest the goal's
     middle now shared with CRRT; `CRRT_NEXT_DRAW_DEFAULT_H` (24 h, R65, D28): with no next-draw time entered the
     CRRT options are judged this long after the dose, so it can change the dose picked (editable); `CRRT_LEVEL_MAX_AGE_H` (72 h, the user's ruling U17, D31): a CRRT
     starting level older than this gives "Draw a level", so it can withhold a dose answer; `HOLD_SEARCH_MAX_H` (72 h, the user's ruling U2, counted from the
     later of the due time and now, or the planned dose, R51): when a hold gives "recheck a level" instead
     of a resume time; `SS_FRACTION_EARLY` (Buelga 0.925, Goti 0.775, Hughes 0.575, D27): below this
     fraction of steady state the most recent level is "early", so the fit reads the early uncertainty row
     that the dots and `regimenDecision` count (calibrated by simulation, R45, R47); and
     `FIRST_INTERVAL_CAUTION_H` (12 h, the user's ruling U7, D27): a measured level drawn within it of the first
     dose's start, and before the second dose, is a caution rather than a Hold (the hold-rate probe's window), so it
     decides whether a dose is held; and, v4.1.0 (D37): `CI_CSS_AIM_MGL` (22.5 mg/L, the CI band's middle: orders rates
     after the dots and the smallest change, and picks a first rate, so it can change a dose); `CI_MIN_INFUSION_H` (6 h) and
     `CI_CONTIGUOUS_H` (15 min), the CI detection, which sets the switch's default and the current rate (so it can change
     which answer is given); and `CI_SS_FRACTION` (0.9), which times the Next line's "a level at any time from", never a rate;
     and, v4.2.0 (D38): `START_LOAD_RANGE_POINT` (0.5, the middle of each sourced loading-dose range: 27.5, 22.5 and 17.5
     mg/kg), which sets a start's loading dose, so it can change a dose; and, v4.7.0 (D44): `AKI_EARLY_LEVEL_DOSE_LONG_TAU` (2), `AKI_EARLY_LEVEL_DOSE_SHORT_TAU` (3) and
     `AKI_EARLY_LEVEL_LONG_TAU_H` (24 h), the user's ruling U26: with an AKI and no level, the early level before the 2nd dose on q24h
     or longer, the 3rd on shorter intervals; it times a level, never a dose.

   Everything they sit beside is sourced: sigma is each model's published residual error, the AUC
   band is Rybak 2020 Rec 1, the 250 mg step is the dispensing increment, the hold threshold is the
   user's ruling. D28's constants are sourced, not preferences: `HD_SESSIONS_PER_WEEK_CAUTION` (3, Rec 13, B-II;
   a caution only); `POST_DISTRIBUTION_MIN_H` (1 h, Rec 2a, A-II; Table 2 item 8a); the `CRRT_*` reference constants (Rec 16, B-II;
   `CRRT_FIRST_LEVEL_WITHIN_H` is Rec 16 text, not separately graded); `HYBRID_*` (Rec 15, B-III);
   `RRT_NO_SAMPLE_AFTER_SESSION_H` (2 h, the guideline's hybrid text, not separately graded); and
   `FUTURE_LEVEL_TOLERANCE_H` (one minute, D26's refusal tolerance, named in D28). `PD_K_FLOOR` (1e-4) is a search
   bound, not a clinical constant; `CL_SCHED_SUBSTEP_H` (0.25 h, v4.0.0) is integration mechanics, not a clinical constant. The haemodialysis reading's four settings are the user's own and ship with no
   value. Prefer a rule that needs no weight at all: the exposure matrix replaced a composite
   ranking score precisely because it needs none.
9. **Do not weaken a test to make it pass.** If a threshold is wrong, say why in the file and
   in the decisions doc, and record the numbers that justify the change.

## Testing

No install required.

```bash
node phase2d_validation.cjs
```

| Suite | Expected |
|---|---|
| `phase2d_validation.cjs` | **908/908 pass** (`EXPECTED_TOTAL`; the run fails if the count differs). Also under `TZ=Pacific/Auckland` and `TZ=UTC` |
| `phase3_simulation.cjs` | **21/21 pass** (count pinned) |
| `phase4_regimen_validation.cjs` | **49/49 pass** (count pinned) — regimen detection: the real q12h→q8h case, ten spec scenarios, nine spec defects, dose change at a fixed interval |
| `docs/audit/mutation.cjs` | **426 of 426 killed, exit 0** — one textual mutation at a time, in memory, against phase2d, phase3 and phase4. Joins the release gate for clinical releases. Exit 1 on a survivor or a timeout, 2 on a setup error. Do not run it beside the browser flows (they time out on a shared machine) |
| `phase2d_comprehensive_validation.cjs` | Scenarios 1, 2, 5, 6 pass; **3 and 4 fail by design** — the accepted Goti 2-comp limitation, see `docs/validation-threshold-decisions.md` |
| `docs/audit/engine-parity.cjs --ref <sha>` | **0 differences** for any presentation change — 225 engine calls compared value by value against the file at `<sha>`. A clinical change lists and explains every difference in its decision record: v3.14.0 against `edc5b53` reads 72 (D26); v3.15.0 against `b410477` reads 23 (D27); v3.16.0 against `bcee5dd` reads 0 (D28: the corpus reaches no dialysis path). The script prints the first 40 |
| `docs/audit/pd-parity/` | The PD parity guard's scripts (D28, R87): `capture.cjs`, `replay.cjs`, `encode.cjs`, `load.cjs` and `fixtures58.json` regenerate SUITE 46.44's digests (58 PD calls at 9 significant digits) from any commit, e.g. the released `bcee5dd` |
| `docs/audit/browser-flows.cjs` | **353/353** — real clicks and keystrokes under the production CSP, desktop and 375px. Needs Playwright (not a dependency of this repo): `python3 docs/audit/serve-csp.py &` then `PLAYWRIGHT=<path>/node_modules/playwright node docs/audit/browser-flows.cjs` |

**Version.** `APP_VERSION` (and the header and print-header markup, SUITE 36) is bumped every
release: minor for a clinical behaviour change or a new feature, patch for fixes and wording, major
for an engine or model overhaul. The history table is in the README. The release that adds a suite pins
its version there (43.12 for v3.14.0, 45.58 for v3.15.0, 46.91 for v3.16.0, re-pinned to 3.16.1 by the patch that ships 46.99); the earlier pins accept a successor, patch numbers included.

**CI.** `.github/workflows/test.yml` runs on every push and pull request (`permissions: contents: read`,
actions pinned by commit SHA, Node 22, no install): the syntax check, phase2d, phase2d under
`TZ=Pacific/Auckland`, phase3, phase4 and the mutation gate. The browser flows and engine parity are run by
hand at release.

Syntax check after any edit (exits 1 when broken):

```bash
node -e "const fs=require('fs');const m=fs.readFileSync('index.html','utf8').match(/<script>([\s\S]*?)<\/script>/);try{new Function(m[1]);console.log('JS syntax: OK')}catch(e){console.log('JS BROKEN:',e.message);process.exit(1)}"
```

The suites extract the engine from `index.html` into a Node `vm` and test the shipped file.
`const`/`let` are not visible as sandbox properties — that is why `harness_constants.cjs`
exists. Pure `function` declarations are.

## UI work

**No inline `on*` handlers. Ever.** The app ships under a hash-pinned CSP with no
`'unsafe-inline'` and no `'unsafe-hashes'`. A hash authorises the `<script>` **block**; it
does **not** authorise event-handler attributes. Inline handlers therefore die silently in
production — the page renders, the engine loads, and nothing responds to a click.

Handlers live in the `__ACT` registry and are bound by delegation (`__bindActions` →
`__dispatchAction`, which runs own keys only, `Object.hasOwn`). A handler that throws is logged and
shows one plain line, `#action-status` (`showActionFailure`, Dismiss `k101`); never the error text.
To add one: add an entry, then put `data-onclick="kN"` (or `data-oninput` / `data-onchange` /
`data-onkeydown`) on the element, plus `data-arg="${...}"` if it takes a value. Delegation
also means markup rendered later via `innerHTML` is bound for free. `SUITE 14` fails the
build if an inline handler, a `javascript:` URL, or an `eval`-family call reappears.

**Verify UI changes with a real click, in a browser, under the production CSP** — not by
calling the function from the console. Every check that missed the CSP failure above was
programmatic. `docs/audit/serve-csp.py` serves the file locally under the real policy, and
`docs/audit/browser-flows.cjs` drives it the way a pharmacist does.

Design language: `DESIGN.md` (with `.impeccable/design.json`) records it; `PRODUCT.md` records
who it is for and the decisions it rests on. Bone paper and ink; DM Serif Display for the
regimen and section titles, Outfit with **tabular figures for every number — no monospace**.
Terracotta marks only the recommendation, the selected cell and a projection; one muted alarm
hue marks top-tier safety, always beside a signal word and a drawn icon. **Terracotta text uses
`--terracotta-ink`** (5.9:1 on paper); raw `--terracotta` is 3.0:1 and fails as text. Full
token set in `:root`.

Rules the 2026-09 design pass learned the hard way:

- **No glyph icons.** "⚠", "💡", "✓" render as colour emoji on some platforms. Use the drawn
  `ICON` set (`alarm`, `caution`, `info`) — `noteHTML()` for results, `cautionHTML()` for an
  input-panel warning.
- **Doses print in ISMP form** through `fmtDose` / `fmtRegimen` ("1 g", "1.25 g IV q12h").
  Strings the *engine* returns (`bayesDoseOptimizer().reason`, `frequencyLabel`) are engine
  output: engine parity compares them, so they are not reformatted in place.
- **Test an input formatter as a typed sequence**, not one event per value. `formatTime24Input`
  passed every single-event test and still turned a typed "08:00" into "08::0".
- **A label on a chart must avoid what is drawn**, markers included: the trough-band label
  scans the band's edges for a clear place rather than trusting a corner.
- **Model and measurement never share a colour.** On a concentration chart the fit and everything
  it predicts (band, ring at each level, cursor) wear `--series-fit`; measured levels wear
  `--series-measured` (since 2026-10-02; values beside them stay ink) and a hairline joins each to
  the fit's ring (the residual); the population prior is an `--ink-soft` long dash; the projection is
  `--series-projection`. A fourth series hue failed the colour-vision validator, which is why the
  prior is a neutral. The legend
  swatches (`.lg-*`) read the same tokens as the canvas, and a chart's summary never names a colour.
  The Tinkerer and the regimen comparison follow it too: tried regimens are projections, so in the
  comparison they share the projection's hue family and differ by line pattern (`COMPARE_STYLES`,
  six at most — a style is never reused, never cycled). The Trough module's "Try another regimen"
  draws its own comparison with the same renderer and never redraws the result chart. It replays
  from `_txTinkView` (what was predicted), not from the inputs. The Trough dose explorer keys
  the rows its chart draws (`doseExplorerRows` `cur` / `rec` / `opt`): the chart legend's line
  and word, text in text tokens, terracotta only on the recommendation.
- **The course strip and the curve share one time axis** (`profileDomain` + `PROFILE_PAD`) and
  one cursor (`canvas._pkCursor(t)`). Anything new drawn on either must use that axis.
- **Screenshots:** `html` has `scroll-behavior: smooth`, so `scrollTo` animates; capture after
  `scrollTo({ behavior: 'instant' })` or the sticky header lands mid-page in a full-page shot.

**Shape and depth are mirrored from ainadara.com, and the site's vocabulary is small:**

| | The site uses | So this file uses |
|---|---|---|
| Rectangular radius | `4px`, one value | `--radius-sm/md/lg`, all `4px` |
| Pill | `999px` | `--radius-pill` — chips, badges, the switch |
| Circle | `50%` | dots and the brand mark |
| `box-shadow` | **none, anywhere** | focus rings only |
| Gradients | the page atmosphere only: three faint radials of terracotta, purple and moss on the ground | the same wash on `body`, mirrored; on components, only the therapeutic-range gauge, which is data |

Depth comes from a hairline (`--rule`), a background step (`--paper` → `--paper-deep`),
and a small hover lift — never a shadow. Selection is a background step plus terracotta
ink, never a nested border: a bordered group holding bordered items each with their own
shadow is what made this read as a stack of boxes.

**Every colour must come from a token.** Two classes of bug lived here and both were
invisible until dark mode: 17 hard-coded near-whites (`rgba(240,239,235,α)`) that painted
light slabs on dark paper, and legend swatches hard-coded to a *fallback* hex while the
plot drew from the token — so the key disagreed with the curve. Canvas is the one
exception, because it cannot resolve a custom property: use `themeColor()` /
`themeRGBA()`, never a bare literal and never `var(--…)`.

Used on macOS, Windows and Android. Touch targets ≥44px, no horizontal scroll at 375px,
readable without zoom, and the `@media print` block must keep working.

Canvas graphs set colours in JS, not CSS (`ctx.fillStyle` / `ctx.strokeStyle`). **Every one
must go through `themeColor()` / `themeRGBA()`** — a bare literal will not re-theme, and
`var(--x)` is silently ignored by canvas. `SUITE 12` enforces this by drawing the same graph
under two palettes and requiring every colour to change.

### Reading a graph is a clinical act

These charts are read to estimate a concentration at a timepoint, so what is *drawn* has to
be true, not merely pretty:

- **Markers must lie on the curve.** Sample the polyline at the breakpoints (end of infusion,
  interval boundary) as well as on the grid — a uniform step misses `t = tinf` whenever the
  infusion time is not a multiple of it, and the peak dot then floats above the line.
- **X ticks come from the interval, not a constant.** `tau/2` gives exactly seven ticks and
  puts every dose boundary on one, for every interval from Q4H to Q72H. The old fixed 8 h
  step aligned with nothing at Q6H/Q12H/Q18H and drew nineteen labels at Q48H.
- **The axis must contain everything drawn on it** — the target band and any observed level,
  not just the curve. Deriving the top from the curve alone painted the band off-canvas for
  any regimen whose peak fell below the target ceiling. `profileDomain` reaches every measured
  level: on a long course with doses held, a level drawn days after the last dose fell past the
  48 h tail and vanished from the curve and the strip while the fit used it (fixed 2026-10-02).
- **The arrival is the one animation** (2026-10-02, the user's request): on a new result the curve
  traces in and the levels land (`PROFILE_ARRIVE_MS`), gated by `refreshProfileGraph` on result
  identity and `profileMotionOK()`. Never animate a redraw, reduced motion or print, and the last
  frame must equal the static drawing (the harness only ever sees the static path).
- **The target band is the clinician's own**, never a hard-coded 10–20.
- **Never rescale one series onto another's axis.** The comparison chart used to stretch each
  regimen onto the longest interval, so a Q6H trough was drawn at 12 h under an axis reading
  12 h. Plot true elapsed time and repeat the cycle instead.

`redrawAllCanvases()` must replay every renderer on a palette change, and must **not** swallow
errors — it previously called a `drawGraph()` that does not exist, inside an empty `catch`, so
the trough-based graphs kept their light-theme colours on the dark page for months.

Results are built as HTML strings via `innerHTML`. **Any user-entered value interpolated into
one must go through `escHtml()`.** About 180 call sites do (182 on 163 lines, 2026-11-17, v3.16.0); the
2026-11-13 review's hostile-profile probe found one gap (the profile id in `data-arg`), closed in v3.14.0.

## Where things are

| Path | What |
|---|---|
| `PRODUCT.md` | Who this is for, the binding constraints, and the design decisions the user made |
| `DESIGN.md`, `.impeccable/design.json` | The design system as shipped (the course-timeline results) |
| `.impeccable/surfaces/index-html.md` | The results surface brief and its direction contract |
| `docs/audit/serve-csp.py`, `docs/audit/browser-flows.cjs` | The app under the production CSP (bound to 127.0.0.1), and the 273 real-input checks |
| `docs/audit/engine-parity.cjs` | Proves a presentation change left the engine's output untouched |
| `docs/audit/mutation.cjs` | The mutation gate: 156 mutants, each must be killed by the Node suites |
| `docs/audit/pd-parity/` | D28's PD parity guard: the fixtures and the replay that regenerate SUITE 46.44's digests from a released commit |
| `.github/workflows/test.yml` | CI: the Node suites and the mutation gate on every push and pull request |
| `docs/audit/probe-map-starts.cjs`, `docs/audit/uncertainty-by-model.cjs --early`, `docs/audit/probe-hold-rate.cjs` | D27's evidence: the MAP starts, the early band and its decision flips (`docs/audit/task19/`), and how often the Hold fires and is false (`docs/audit/task21b/`) |
| `docs/audit-2026-09.md` | Code and math audit — findings, what was verified against which paper |
| `docs/ui-and-graphics-audit-2026-09.md` | UI + rendering audit — 66 findings, what was fixed, what is deliberately open |
| `docs/validation-threshold-decisions.md` | The accept/reject record for failing thresholds |
| `docs/audit/` | Probe scripts that reproduce each finding numerically |
| `docs/audit/probe-hd-one-time.cjs` | D17's one-time HD dose against VancoPK's published HD method, on fictional cases |
| `docs/audit/probe-v3-case-34m.cjs` | Reproduces the v3 case end to end: both posteriors, the Q48H recommendation, the lattice bias, and the cross-midnight wrap |
| `docs/v3-decisions.md` | What v3 changed, what was rejected, and the numbers behind each |
| `docs/dosemerx-comparison.html` | Capture sheet for pairing this tool against DoseMeRx at the workstation. Also served at `/vancomycin/compare/` |
| `harness_constants.cjs` | Extracts model constants from `index.html` for the suites |
| `Phase2_Plan.md` | Bayesian architecture reference |
| `Vancomycin_TDM_Software_Instructions.md` | Clinical source-of-truth |
| `validation_report.md` | **Phase 1 only, April 2026** — predates the Bayesian engine |
| `archive/` | The abandoned React branch and a superseded recommendations note (the March build was removed 2026-11-15: it carried an institution's private guideline) |

Reference PDFs live one level up, outside this repo — it is public and they are third-party
papers.

## Verified model parameters

Goti 2018 is verified parameter-by-parameter against Table 2 and Methods (15 of 16 exact; the
16th was a defect, fixed). Buelga 2005 is verified against the published general model.
**All eight models are now verified** against primary sources in `Literature/` — see
`docs/audit-2026-09.md`. Two carry caveats worth knowing: Matzke's Vd split on CrCl 60 uses a
covariate the paper explicitly disclaims (A10), and the VancoPK clearance equation rests on
site documentation rather than peer review (A11). Goti's SCr threshold is **65**, per the 2019
erratum — the 2018 Methods text says 60 and is a known typo. Do not "correct" it.
