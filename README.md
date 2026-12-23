# Vancomycin TDM Calculator

AUC-guided vancomycin therapeutic drug monitoring, per the 2020 ASHP/IDSA/PIDS/SIDP
consensus guideline. A single self-contained HTML file: vanilla JS, no build step, no
JavaScript dependencies, runs offline apart from the Google Fonts stylesheet.

**Status: Live · v4.7.0** (see [Version history](#version-history)) — results redesigned 2026-09-29 (answer first, read off the patient's
course; see [`DESIGN.md`](DESIGN.md) and [`PRODUCT.md`](PRODUCT.md)). The canonical home is now
**[pharmacy.ainadara.com/vancomycin](https://pharmacy.ainadara.com/vancomycin)**, with an
in-depth guide to the tool and its mathematics at
[/vancomycin/how-to](https://pharmacy.ainadara.com/vancomycin/how-to).

This repository remains the **source of truth for the engine and its tests**. The hub serves
`index.html` verbatim as a static asset under a hash-pinned CSP, so the file here and the file
there are byte-identical by construction. The original
[Precision-PK Pages URL](https://refinalophaina-jpg.github.io/Precision-PK/) still resolves.

Audited against primary sources and externally reviewed in September 2026 — see
[`docs/audit-2026-09.md`](docs/audit-2026-09.md),
[`docs/dose-acceptance-bounds.md`](docs/dose-acceptance-bounds.md),
[`docs/validation-threshold-decisions.md`](docs/validation-threshold-decisions.md) and
[`docs/ui-and-graphics-audit-2026-09.md`](docs/ui-and-graphics-audit-2026-09.md).

**Updating the deployed copy:** copy `index.html` into `pharmacy-ainadara/public/vancomycin/`,
recompute the CSP script hash (the command is in that repo's `public/_headers`), rebuild, run
`docs/audit/browser-flows.cjs` against the built `dist` under that CSP, and re-run
`npm run vanco-screenshots` if the UI changed (the how-to guide is illustrated with them).

> Advisory only — not a prescription. Every recommendation requires clinician review.

## Running it

Open `index.html` in a browser. That is the whole app.

```bash
open index.html
```

`index.html` is the canonical source **and** what GitHub Pages serves — the two must stay
identical. To confirm the working copy matches production:

```bash
git hash-object index.html   # must equal the deployed blob sha
```

## Layout

| Path | What it is |
|---|---|
| `index.html` | The application. ~20,300 lines: CSS to ~2,833, markup to ~4,269, one inline `<script>` after that |
| `phase2d_validation.cjs` | Primary validation suite — 46 suites, traces, shrinkage, Monte Carlo, canvas rendering |
| `phase3_simulation.cjs` | ~12,000 fits: per-model self-consistency, cross-model disagreement, stratified attainment |
| `phase2d_comprehensive_validation.cjs` | 10,475 synthetic patients across 6 scenarios |
| `Phase2_Plan.md` | The real architecture reference for the Bayesian engine |
| `Vancomycin_TDM_Software_Instructions.md` | Clinical source-of-truth: guideline rationale, equations, special populations |
| `validation_report.md` | Phase 1 validation, April 2026 — **predates the Bayesian engine** |
| `archive/react-branch-abandoned/` | An abandoned React/recharts rewrite (see below) |

Reference PDFs (`Literature/`, `DoseMeRx/`, `Clin Calc/`, `VancoPk/`, and the user's institutional protocol, private) live
one level up in the project folder and are deliberately **not** in this repo — it is
public, and they are third-party copyrighted papers.

## Modules

Two modules. **Trough-Based** — deterministic, four creatinine-based sub-modes: initial population dose
(with loading dose), steady-state trough fit, two-level Sawchuk–Zaske and single random level. Since
v3.16.0 one **Renal replacement** selector, shared by both modules (None, intermittent haemodialysis,
hybrid SLED / PIRRT, CRRT, peritoneal dialysis), routes a dialysis patient away from them:

- **Peritoneal dialysis (IV):** level-based, not a model (D23).
- **CRRT:** the Rybak 2020 Rec 16 reference by actual body weight, then a level-based answer from the decline
  between the patient's own levels while the circuit ran at one rate and modality. No AUC, no creatinine, and
  no dose scaled from the effluent rate (D28).
- **Hybrid (SLED / PIRRT):** the Rybak 2020 Rec 15 reference only.
- **Intermittent haemodialysis:** a pointer to Goti 2018 · HD in AUC Precision, and beside it a peak-equation
  reading from four numbers you set in your browser; the app ships none of them (D28).

None of the dialysis answers is clinically validated.

**AUC Precision** — MAP Bayesian fitting against a Burton 1985 objective, with four
population priors:

| Prior | Structure | Intended population |
|---|---|---|
| Buelga 2005 | 1-compartment | General adult |
| Goti 2018 | 2-compartment | General adult; dialysis covariate |
| Goti 2018 (HD) | 2-compartment | Intermittent haemodialysis |
| Hughes 2024 | 2-compartment, FFM-scaled | Class-3 obesity |


Cross-cutting: KDIGO AKI staging from serial creatinine, augmented-renal-clearance and
very-low-CrCl advisories, `localStorage` profiles, and a print report.

**Not implemented:** session-clearance HD modelling, intradialytic dosing recommendations, a Bayesian
CRRT model, AUC in CRRT, a level-based hybrid answer, SLED / PIRRT dosing beyond the guideline reference,
continuous infusion outside AUC Precision or on any dialysis path, intraperitoneal dosing, AUC or Bayesian dosing for peritoneal dialysis, paediatrics,
neonates. Do not use this tool for those.

## Validation

Run the suites directly — no install, no dependencies:

```bash
node phase2d_validation.cjs
```

Each script extracts the math out of `index.html` in a Node `vm` sandbox, so it tests the
shipped file rather than a copy.

| Suite | Result (2026-12-23, v4.9.0, branch `hd-session-model`) |
|---|---|
| `phase2d_validation.cjs` | **908 / 908 pass**, also under `TZ=Pacific/Auckland` and `TZ=UTC`; the run fails if the count differs from `EXPECTED_TOTAL` |
| `phase3_simulation.cjs` | **21 / 21 pass** |
| `phase4_regimen_validation.cjs` | **49 / 49 pass** — regimen detection |
| `phase2d_comprehensive_validation.cjs` | Scenarios 1, 2, 5, 6 pass (dose attainment 75.2%); **scenarios 3 and 4 miss four thresholds by design** |
| `docs/audit/mutation.cjs` | **426 of 426 mutants killed**, exit 0 — each mutation of `index.html`, made in memory, must fail phase2d, phase3 or phase4. Part of the release gate for clinical releases |
| `docs/audit/engine-parity.cjs --ref <sha>` | **0 differences** for a presentation change — proves the engine was left untouched. v3.14.0 against v3.13.0 (`edc5b53`) reads 72 (D26); v3.15.0 against v3.14.0 (`b410477`) reads 23 (D27); v3.16.0 against v3.15.0 (`bcee5dd`) reads 0 (D28); v3.16.1 against v3.16.0 (`be3c4dd`) reads 0; v3.17.0 against v3.16.1 (`93e22fe`) reads 0; v3.18.0 against v3.17.0 (`5ef43b3`) reads 0; v3.18.1 against v3.18.0 (`74d366c`) reads 0; v3.18.2 against v3.18.1 (`9e334ce`) reads 0; v3.19.0 against v3.18.2 (`0e81a23`) reads 0 (the corpus reaches no dialysis path); v3.20.0 against v3.19.0 (`4475020`) reads 195: 167 in the exposure grid's dose range, 28 in four recommendations at the same exposure (D32). v3.21.0 against v3.20.0 (`5bbde05`) reads 0 (D33 adds display, files and a runner; no engine change); v3.22.0 against v3.21.0 (`d3bde60`) reads 0 (D34); v3.23.0 against v3.22.0 (`21d5bfe`) reads 0 (D35); v4.0.0 against v3.23.0 (`b2338b1`) reads 0 (D36: the corpus has no serial creatinine; SUITE 54 and the probe are the record); v4.1.0 against v4.0.0 (`75d830e`) reads 0 (D37: the corpus has no continuous infusion; SUITE 55 is the record); v4.2.0 against v4.1.0 (`ef6a8cd`) reads 0 (D38: the corpus never runs with zero doses; SUITE 56 is the record); v4.3.0 against v4.2.0 (`d216a88`) reads 0 (D39: presentation only); v4.3.1 against v4.3.0 (`83eac1e`) reads 0 (D40); v4.4.0 against v4.3.1 (`3c47687` + the D36 record commit `4173abe`) reads 0 (D41); v4.5.0 against v4.4.0 (`6c0b3d3`) reads 35, all in `getModelRecommendation`: the suggested model now follows the MHHS flow chart (D42); v4.6.0 against v4.5.0 (`2f9c8ba`) reads 191: 24 in four optimiser answers and 167 in the exposure matrix's dose range, D32's 195 in reverse (D43); v4.8.0 against v4.7.0 (`1186894`) reads 0 (D45: an HD answer changes, the fits do not); v4.9.0 against v4.8.0 (`e34f526`) reads 0 (D46: the parity corpus logs no dialysis sessions, so the session clearance never engages — SUITE 64 is the record). Every one is a deliberate change listed in the decision record |
| `docs/audit/browser-flows.cjs` | **354 / 354** — real clicks and keystrokes under the production CSP (`docs/audit/serve-csp.py`), desktop and 375px. Needs Playwright, which this repo does not install |

The comprehensive suite fails **scenarios 3 and 4 by design** — an accepted, documented
limitation of two-compartment fitting from troughs alone (three parameters, one or two
troughs: under-determined). Scenarios 1, 2, 5 and 6 pass. Each accept/reject decision, and
the reasoning behind it, is recorded in
[`docs/validation-threshold-decisions.md`](docs/validation-threshold-decisions.md) — including
the finding that three of the original six "failures" were defects in the *measurement*, not
the engine.

CI (`.github/workflows/test.yml`) runs the syntax check, phase2d (also under `TZ=Pacific/Auckland`),
phase3, phase4 and the mutation gate on every push and pull request. The browser flows and engine parity
are run by hand before a release.

Notes on the harness:

- `validation_report.md` is **Phase 1 only, April 2026** — it predates the Bayesian engine and
  carries a scope banner saying so. Its minimum-trough claim has been retracted in place: the
  2020 guideline contains no such recommendation, and that line was the probable origin of an
  unsourced constant that shipped.
- Model constants are **parsed out of `index.html`** by `harness_constants.cjs`, which throws
  if one goes missing. They are never hand-copied — a copied constant let the suite pass
  against a value the app no longer used.

## The archived React branch

`archive/react-branch-abandoned/` is a separate March codebase, not an ancestor of the
shipped app. It implements neonatal (Grimsley-Thomson), paediatric, CRRT, Crass-2018 obese
and continuous-infusion modes that the live calculator has never had, plus nephrotoxin
interaction scoring — worth mining, not running.

It sends patient demographics, creatinine, doses and levels directly to `api.anthropic.com`
from the browser under a key held in `localStorage`. **No key is committed**, and the code is
dead relative to the shipped app, but that design must not be revived as-is.

## History

Built March–April 2026; work stopped 12 April. Reactivated September 2026: consolidated under
version control, audited against primary sources, externally reviewed, and folded into the
pharmacy hub as v2.0. `v1-april-2026` tags the state as it was left, before any consolidation.

The audit and review found and fixed, among others: a Bayesian prior that was not the model it
was labelled as; a steady-state equation missing its residual term; a two-compartment steady
state that stopped at 12 cycles and read troughs 40% low in renal impairment; regimen
detection that reported a deliberate order change as an error; and a dose filter whose four
bounds had no citation and which silently returned regimens it had just rejected.

A second pass in September brought the interface into line with `ainadara.com` and audited
the rendering code, which no suite had ever executed. It found eight high-severity
correctness defects in what the charts *drew* — a comparison chart that plotted a Q6H
regimen's 6-hour trough at 12 hours, a y-axis that painted the therapeutic band off the top
of the plot, x ticks that aligned with no dose boundary at most intervals, and a theme
toggle that had never repainted the graphs because it called a function that does not exist.
`SUITE 12` now drives the real renderer through a recording canvas. See
[`docs/ui-and-graphics-audit-2026-09.md`](docs/ui-and-graphics-audit-2026-09.md), which also
lists what was deliberately left open.

## Version history

The build names its version in the header and on the printed report (`APP_VERSION`). Every
release bumps it: **minor** for a change in clinical behaviour or a new feature, **patch** for
fixes and wording, **major** for an engine or model overhaul. The header said "v3.0" through
the six releases after it; the table below reconstructs them from git (2026-10-02).

| Version | Date | What shipped | Commit |
|---|---|---|---|
| 3.0 | 2026-09-12 | One temporal model; the ranking stops pretending to choose an interval | `7f04623` |
| 3.1 | 2026-09-28 | Engine audit fixes | `61dbb6d` |
| 3.2 | 2026-09-29 | Results redesign: the answer read off the patient's course (D12, D13) | `7def88a` |
| 3.3 | 2026-09-30 | Model and measurement in different colours across the charts (D14) | `51b7eaf` |
| 3.4 | 2026-10-02 | Haemodialysis sessions (D15) | `95e3e90` |
| 3.5 | 2026-10-02 | Dosing on intermittent haemodialysis (D16) | `6c1ed2b` |
| 3.5.1 | 2026-10-02 | D16 minors: the mg/kg basis, session numbering | `9710104` |
| 3.6.0 | 2026-10-02 | Profile polish: measured levels in their own hue, the residual drawn, the arrival; every level on the axis on a long course (D18) | `a032a61` |
| 3.7.0 | 2026-10-02 | One-time HD dose when the schedule is unknown; both HD answers pick the step closest to 17.5 mg/L; pre-HD above 20 holds (D17) | `f7ec425` |
| 3.8.0 | 2026-10-02 | One-time HD dose corrected: the gap counts from the last session's start; the pre-dialysis SCr on Goti-HD; a give-at time (D19) | `028d326` |
| 3.9.0 | 2026-10-02 | The regular regimen's first dose can be timed; schedule and level by then; dose unchanged (D20) | `f1abe4f` |
| 3.10.0 | 2026-10-29 | Before the first level, an obese patient's regimen is shown on IBW, AdjBW and TBW; SCr as measured; dose unchanged (D21) | `0b21a24` |
| 3.11.0 | 2026-10-30 | The answer first: confidence and Next on the first screen, the first dose on one line; on Goti-HD the q-interval grid closed after Haemodialysis, no guideline line; duplicates and empty sections gone; "now" on the axis; HD model advice names Goti-HD (D22) | `32a9da4` |
| 3.12.0 | 2026-11-09 | IV vancomycin for patients on peritoneal dialysis: a level-based Trough mode — what to give, whether today, when to draw next, from the patient's own levels and cycler schedule; AUC Precision refuses PD (D23) | `3997992` |
| 3.13.0 | 2026-11-10 | The workstation: inputs scroll beside the answer with Run pinned; Print in the answer; Enter does the local job; Regimens closed, a pick says "trying"; the model mismatch in one line; long notes clamped; one date-and-time grammar; Clear with Undo; PD draw without cycler-end wording (D24) | `edc5b53` |
| 3.14.0 | 2026-11-15 | Continue the current regimen: AUC Precision judges the regimen being given first and continues it while in range unless another puts 2 more of 20 plausible AUCs in range; a change never lowers attainment except for safety, and says why; the band is strictly 400–600 when choosing (D25). The 2026-11-13 review's fixes: a fitted pre-dose level of 20 mg/L or more holds the next dose; the Trough module obeys the same ceilings and withholds in severe renal impairment; only sourced loading numbers; future and late levels refused; Low confidence keeps an in-range regimen and asks for a level; "was due" is the current regimen's; every print says not clinically validated; profiles cannot mix two patients (D26) | `b410477` |
| 3.15.0 | 2026-11-15 | Tests that can fail: a mutation gate (63 mutants) and CI on every push; Hughes constants parsed, counts pinned. Hughes and Goti fits also start on the peripheral volume, so Hughes reaches the lower minimum (and says when two fit); a Hughes patient outside the population the model was built in gets one caution line; a fit whose latest level is before steady state reads a wider, simulated uncertainty band, which the dots and the continue-or-change count use. The Hold: a held planned dose is never drawn as given; the horizon names its origin; on Goti a fitted-only reading, and in AUC Precision a level drawn within 12 h of the first dose and before the second, is a caution that asks for a level instead of a Hold (the user's rulings U5, U6a, U7); a fitted and a measured level both at 20 or more always hold. A resize or theme change repaints without rebuilding the result; focus, PD announcement and chart, notation, touch targets, Delete all profiles with Undo; code health (D27) | `bcee5dd` |
| 3.16.0 | 2026-11-17 | Dialysis: one Renal replacement selector in both modules replaces the dialysis checkboxes, so a CRRT patient is no longer fitted silently as a non-dialysis patient; AUC Precision refuses CRRT and hybrid therapy and, on haemodialysis, every model but Goti 2018 · HD. Session rows are typed, hybrid sessions run to 24 h, and more than three sessions in seven days is a caution. Rybak 2020 references for CRRT (Rec 16) and hybrid therapy (Rec 15) by actual body weight, capped at the lower of 3 g and your local maximum, never scaled from the effluent rate. A level-based CRRT answer from the decline between the patient's own levels while the circuit ran unchanged, or "Draw a level" when it did not; no AUC. A peak-equation haemodialysis reading from four settings kept in your browser, beside Goti-HD; the app ships no value. PD's solver and goal pick are shared, PD unchanged; citations to Rec 14 (C-III) and Rec 1 (A-II). Not clinically validated (D28) | `be3c4dd` |
| 3.16.1 | 2026-11-17 | A missing input or a data check in PD, CRRT and the haemodialysis reading ("Choose a goal range", "Circuit runs overlap", "Drawn during the session") is headed in ink, not the alarm hue, which stays for top-tier safety ("No regimen recommended", "No empiric maintenance regimen", the Hold). The browser checks count Cloudflare's injected script on every page a check loads, so a run against the live site reads 0 console problems. The how-to screenshots show the Renal replacement selector. No engine change (D28, v3.16.1 addendum) | `93e22fe` |
| 3.17.0 | 2026-11-17 | From BMI 39 to 40 the Models panel shows Hughes 2024 as a comparator beside the applicable priors, marked and not counted, so no confidence label or dose moves; Goti stays the recommendation. On a dialysis setting, a press on a locked creatinine-based Trough tab offers "Set Renal replacement to None and open <tab>" beside the tabs; nothing changes until it is pressed. Not clinically validated (D29) | `5ef43b3` |
| 3.18.0 | 2026-11-17 | Before any level, Models compares every applicable model's population estimate for the patient: clearance, AUC₂₄ on the regimen and the daily dose each gives for the middle of the target, display only. Crass 2018, built in 346 obese adults (BMI 30.1–85.7), joins that comparison for BMI 30 and above; it is never fitted to a level, because its published model gives no parametric variance to fit with. Not clinically validated (D30) | `74d366c` |
| 3.18.1 | 2026-11-17 | The model comparison's forest plot no longer cuts off a long model name ("Hughes 2-comp · FFM · comparator"), and the BMI 30–40 advice reads as one sentence. No engine change (D30, v3.18.1) | `9e334ce` |
| 3.18.2 | 2026-11-17 | The Crass 2018 note gives the right reason it is compared before a level only: its supplement publishes the parameter variances, but no residual-error model. No engine change (D30, v3.18.2, the user's ruling U14) | `0e81a23` |
| 3.19.0 | 2026-11-18 | The dialysis rulings. A haemodialysis level drawn with the morning labs counts as pre-HD for that day's session whatever time it starts: the window is 24 h, not 12, so a morning level above 20 gives "no dose now, recheck" and the morning SCr is the pre-dialysis one; the Trough haemodialysis reading refuses a level drawn more than 24 h before the session. A CRRT answer no longer projects from a starting level more than 72 h old: it says "Draw a level" with the Rec 16 reference. CRRT levels under 12 h apart stay unused. Not clinically validated (D31, the user's rulings U16–U18) | `4475020` |
| 3.20.0 | 2026-11-23 | The DoseMeRx comparison. AUC Precision now offers single doses up to 2.5 g (the user's protocol maximum; it was 2 g): the Regimens grid and the Dose Tinkerer show 2.25 g and 2.5 g, and a charted 2.25 g is no longer "above the conventional ceiling". The answer now recommends them as DoseMeRx does, and on an exact tie only the 2.5 g maximum gives way, so 2 g q24h is now chosen over 1 g q12h at the same AUC (about a quarter of first recommendations change; D32). The Trough module and dialysis keep 2 g. The Dose Tinkerer adds the course figure: the AUC₂₄ over the last of N doses with the drug already on board, the figure a DoseMeRx Custom Dose reports, beside steady state. Not clinically validated (D32, the user's rulings U19–U22) | `5bbde05` |
| 3.21.0 | 2026-11-30 | After an external review. The answer card now leads with alerts: a daily dose of 4 g or more (Rybak 2020 Rec 12; Lodise 2008), naming what the answer rests on, and a patient outside the models' populations (pregnancy, ECMO, major burns, cystic fibrosis, rapidly changing fluid status: five new boxes). The likely range says it is simulated, not measured. When a level is recommended, the card says which sample and when. Saved profiles export as a de-identified case file (no label, dates shifted) and import back. A validation runner (`docs/audit/validate-cases.cjs`) and a draft study protocol (`docs/validation-protocol.md`) are added. Not clinically validated (D33) | `d3bde60` |
| 3.22.0 | 2026-12-01 | After two more reviews. AUC Precision opens first. An MIC above 1 is said in the answer: the 400–600 band assumes an MIC of 1, and a higher dose is not the answer (Rybak 2020 Rec 5). When the fitted models put the regimen on both sides of 400 or 600, the answer says so. The alerts sit under the Next line and are read aloud. The serial-SCr help text now matches what the fit does, and the Copy summary calls the range simulated. Not clinically validated (D34) | `21d5bfe` |
| 3.23.0 | 2026-12-01 | Units on entry. Serum creatinine can be typed in mg/dL or µmol/L, weight in kg or lb and height in cm or inches, with one switch for each in both modules; the choice is remembered in this browser, and the default is mg/dL, kg and cm as before. A value typed in µmol/L, lb or inches is converted (88.4 µmol/L per mg/dL, KDIGO 2012; the exact international pound and inch) and stored in mg/dL, kg or cm, so the calculation, saved profiles and case files are unchanged; the canonical value shows under the field. Creatinine in results, notes, the course strip and print follows the switch; doses and dosing weights stay in mg and kg. Not clinically validated (D35) | `b2338b1` |
| 4.0.0 | 2026-12-01 | Clearance follows serial creatinine. With two or more dated serial creatinine readings, Buelga's and Hughes's clearance follows them over the course, interpolated between draws (the earliest held back, the most recent held forward), through each model's own rule; the fit, the curve, the residuals and the drug on board follow it, and the dose stays sized at the most recent creatinine. Goti keeps the most recent creatinine, as before: in simulation the schedule did not improve its predictions. Show the math lists each draw's clearance; the AKI caution says creatinine trails filtration (Rybak 2020, Table 2 recommendation 4). The user's ruling was a step; the interpolation is the controller's ruling R124, for the user to review. Not clinically validated (D36) | `75d830e` |
| 4.1.0 | 2026-12-01 | Continuous infusion in AUC Precision. A course can be entered as its bags or rate periods (up to 24 h a row; "+ Add infusion" starts the next when the last ends), and a switch beside the target, Intermittent or Continuous infusion, chooses the answer; it is set to Continuous when the course ends in an infusion running round the clock. The answer is a rate in mg/h for a steady state of 20–25 mg/L (AUC₂₄ 480–600, Rybak 2020 Rec 7), continued while in range or changed as a regimen is, within the daily ceiling (no per-dose ceiling for a bag), with the plausible AUCs, confidence, alerts, a 30–60 mg/kg/day note and a dedicated-line note; a concentration now above AUC₂₄ 700 over 24 h pauses the infusion until it falls to 25 mg/L. Next asks for a level at any time from 90% of steady state. Regimens lists the rates; the Dose Tinkerer tries one. Refused on haemodialysis. The fit is unchanged. Not clinically validated (D37) | `ef6a8cd` |
| 4.2.0 | 2026-12-01 | A starting regimen in AUC Precision. With the patient's details and creatinine entered and no dose given yet, Run gives a first regimen from the chosen model's population estimate (the same answer a course with doses and no level gets), said plainly as a population estimate, with a loading dose where Rybak 2020 recommends considering one: 27.5 mg/kg for a patient in the ICU (Rec 10's 20–35), 22.5 mg/kg for an obese adult (Rec 12's 20–25), 17.5 mg/kg before a continuous infusion (Rec 7's 15–20), the middle of each range, rounded to 250 mg and at most 3 g (Rec 11); none otherwise. The first dose is now (or a chosen time) and maintenance starts one interval after the loading dose starts; an infusion starts when the loading dose ends. The curve draws the plan as a projection; Next says when to draw the first level. A level with no dose is still refused; on haemodialysis the answer is still Rybak 2020's Rec 13 table. Not clinically validated (D38) | `d216a88` |
| 4.3.0 | 2026-12-01 | The input forms. The Trough mode row carries the four methods (Initial dosing, Steady-state trough, Two levels, Random level); peritoneal dialysis is set by the Renal replacement selector, as CRRT, haemodialysis and hybrid are. Optional settings fold into closed disclosures: in Trough-Based, amputation, the creatinine options (cystatin C, the CrCl weight basis, the CrCl override, baseline SCr) and the PK model; in AUC Precision, serial creatinine, how the course is read (the current intended regimen and two entry notes) and MIC with the scope flags; saved profiles in both. Each summary names every value set ("Cystatin C 1.10 mg/L · CrCl override 60 mL/min") or says none is, and a refusal inside a closed fold opens it. On a phone the run button is about a third nearer the top of each form. The desktop layout, the answer and every default are unchanged. Not clinically validated (D39) | `83eac1e` |
| 4.3.1 | 2026-12-01 | Fixes. The Trough mode row is two by two in the desktop column ("Random level" no longer sits alone on a second row) and four in a row when wide; the input column is 16 px tighter between sections on a phone (AUC Precision's run button 36% nearer the top than in v4.2.0); the "80% range" key is hidden while the chart draws no dose (the severe-renal hold with no dose given). A start always has a height: AUC Precision refuses without one before any start, so its BMI is known. The browser harness no longer reads a Playwright private field. No dose, default or engine result changes. Not clinically validated (D40) | `3c47687` |
| 4.4.0 | 2026-12-02 | Fit vs measured leads with what a pharmacist concludes. Its closed line says what the level did and the rating ("Level higher than predicted (+4.4 mg/L) · Low confidence"). Opened, it gives the confidence, the measured and predicted level with the difference and standardised residual, an interpretation (a level higher than predicted may mean clearance is lower and exposure higher than the Bayesian AUC; with one level and models that disagree, exposure remains uncertain) and the recommended action, which quotes the Next line's own sentence. Shrinkage, MAP, identifiability and the level-anchored clearance move to a closed "Advanced PK explanation". No number, dose, default or engine result changes. Not clinically validated (D41) | `409de9c` |
| 4.5.0 | 2026-12-21 | The tile marked "suggested for this patient" follows the user's institutional protocol (MHHS 2024 flow chart): haemodialysis → Goti-HD; vasopressors (a new box) or pregnancy → Goti 2018; SCr above 6 mg/dL → one-time doses by levels, no model; unstable renal function (a 0.5 mg/dL or 50% rise in the serial creatinine) or SCr 3 or more → Goti 2018; BMI 40 or more → Hughes 2024; otherwise Buelga 2005. BMI 30–39.9, ICU and two levels no longer suggest Goti; ICU now sets only a start's loading dose. Buelga's tile names its haematology cohort, and before a level a Buelga answer carries one quiet line giving Goti's (and Crass's) AUC₂₄ for the same regimen. No dose, default model or decision changes. Not clinically validated (D42) | `2f9c8ba` |
| 4.6.0 | 2026-12-21 | A 2 g dose only when nothing smaller works (the user's ruling U23). AUC Precision's per-dose ceiling is 2 g again, and a first regimen or a change uses a 2 g dose only when no regimen below 2 g reaches the band or earns the change; on an exact tie the 2 g dose yields. So 2.25 g q24h becomes 750 mg q8h, 2 g q12h becomes 1.25 g q8h, 2 g q24h becomes 1 g q12h, at the same or a nearby in-band AUC. Reverses U19, U21 and U22 (D32). A running regimen is judged as before. Not clinically validated (D43) | `1e7bf35` |
| 4.7.0 | 2026-12-21 | Baseline creatinine and AKI. A baseline SCr (one value or a range), shared by both modules, is staged by KDIGO (creatinine only: 1.5×, 2×, 3×, and 4.0 mg/dL with an AKI) together with the newest serial reading; a range flags only at its upper end and names the lower end's stage beside it ("Stage 1–2"). Any AKI suggests Goti 2018 (the protocol's unstable renal function) and adds one caution: creatinine lags clearance, so the regimen may overstate it (or understate it when creatinine is falling back). The dose is not changed. Until a level is drawn after the newest creatinine, Next asks for an early level: before the second dose on q24h or longer, the third on q12h or q8h (the user's ruling U26). The Trough module takes the same range; its AKI banner names stage 2 and 3 and no longer says to avoid scheduled dosing: a scheduled regimen can continue, checked by the same early level. Engine parity 0 (D44). | `cc5b955` |
| 4.9.0 | not released | The session-aware haemodialysis model (D46). With haemodialysis sessions logged, a dialysis fit now removes drug during each session: Hui 2019's dialyser clearance (3.86 L/h, Suppl. Table S1) added to the model's own clearance inside each session, through D36's piecewise kernel. Goti 2018's DIAL covariate is a whole-course average fitted without session times, and for an anuric patient it gives a clearance inside the published between-session range, so the session term is additive rather than a double count. The fit no longer explains a low pre-HD level by inflating volume, and a dose across a **logged** session is sized again (D45's refusal now applies only to an **assumed** session). Labelled a **modified** model, never "Goti 2018". With no sessions logged, and off dialysis, nothing changes. Not clinically validated: no prospective comparison against measured post-HD levels. |
| 4.8.0 | not released | No HD dose sized across a session the fit cannot see past (D45). Goti-HD removes no drug during a session (its dialysis covariate lowers clearance for the whole course), so with a session between the newest level and the dose (a pre-HD level, the session, then the post-HD dose) the answer now gives no dose and says why: size it from the pre-HD level by protocol (Rybak 2020 Rec 14), or draw a level after the session and re-run. Rybak 2020 Rec 13's after-HD maintenance is shown as a reference. The Pre-HD read-out is withheld across such a session; the scheduled answer's repeats say later sessions remove nothing in the model. Not clinically validated. |
