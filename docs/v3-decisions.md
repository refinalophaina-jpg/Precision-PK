# v3 — decisions, and the numbers behind them

Triggered by a real case the clinician ran at the bedside and wrote up: 34 M, TBW 65 kg,
167.6 cm, SCr 1.6 → 1.5, CrCl ≈ 64 mL/min. 1750 mg over 2 h; levels 18.7 mg/L at 16.9 h and
12.1 mg/L at 24.3 h. Goti recommended **1750 mg Q48H**, which did not feel like a regimen a
34-year-old with stable renal function should be on.

Every number below is reproducible with:

```bash
node docs/audit/probe-v3-case-34m.cjs
```

The posteriors reproduce the clinician's screen almost exactly, so the fitting layer was not
where the problem was:

| | reported | reproduced |
|---|---|---|
| Buelga CL / V | 2.62 L/h · 55.4 L | 2.686 · 55.84 |
| Goti CL / Vc / Vp | 2.01 · 39.2 · 28.8 | 2.058 · 39.08 · 28.48 |
| Goti recommendation | 1750 mg Q48H | 1750 mg Q48H |
| Buelga recommendation | 1250 mg Q24H | 1250 mg Q24H |

---

## D1 — The interval was never chosen by pharmacology. **Fixed by removing the claim.**

`bayesDoseOptimizer` solves a dose per interval, then ranks the candidates on
`|auc24 − targetAUC|`.

State the defect precisely, because the loose version is wrong and a reviewer will dismiss
it in one line. `auc24` *does* vary with `tau` in this function, since `dose` is solved per
`tau`. But at steady state

```
auc24 = dose × (24/tau) / CL = total daily dose / CL
```

so it is independent of `tau` **given the daily dose** — and the per-`tau` dose is chosen to
hit the same target at every interval. Without the 250 mg rounding, every candidate would
score *exactly* `targetAUC` and the metric would be a perfect four-way tie. **All of its
discriminating power is rounding error**, and the error is not even-handed:

| τ | achievable-AUC step `250·(24/τ)/CL` | mean residual (step/4) |
|---|---|---|
| Q8H | 364.5 | 91.1 |
| Q12H | 243.0 | 60.7 |
| Q24H | 121.5 | 30.4 |
| Q48H | **60.7** | **15.2** |

Q48H can land six times closer to any target than Q8H, for no pharmacological reason.

Measured consequences on this patient:

- target **450** → 1750 mg Q48H; target **475** → 500 mg Q12H. A fourfold change in dosing
  frequency from a 5% change in an arbitrary input.
- **1000 mg Q24H can never be recommended.** Its AUC₂₄ is *identical* to 500 mg Q12H (same
  daily dose), and exact ties keep the earliest entry of the `[8,12,24,48]` array.

### What was rejected

A **composite score** — the clinician's own first proposal, and the shape three of four
independent designs converged on: AUC fitness + interval preference + operational simplicity
+ robustness + plausibility, with a mild penalty on Q48H when age < 50 and CrCl > 40.

Rejected because every term needs a weight, no weight has a paper behind it, and rule 1 of
this project forbids shipping a clinical constant whose provenance cannot be stated. A
weighted score would also have *hidden* the defect rather than fixed it: the tool would go
on asserting an interval preference it cannot derive, just with better manners.

### What was built

`exposureMatrix()` — the whole admissible space, dose × interval, every cell a steady-state
AUC₂₄ banded against `AUC24_TARGET_MIN/MAX` (Rybak 2020 Rec 1, A-II), the recommendation
outlined, every cell clickable into the Dose Tinkerer. **Zero preference weights.**

This is DoseMeRx's own answer — their "Preview of alternative dosing regimens" is a
dose × interval AUC₂₄ matrix with a Subtherapeutic / In-range / Supratherapeutic legend and
"click on a cell to use that dosing regimen in a custom dose simulation". Arrived at
independently here, then confirmed against their screen.

For this patient the matrix shows **four** in-band regimens where the recommendation showed
one: 500 mg Q12H (486), 1000 mg Q24H (486), 1750 mg Q48H (425), 2000 mg Q48H (486).

Two divergences from DoseMeRx, both deliberate:

- **We state steady state; they simulate a finite horizon.** Their matrix is "over 2 days"
  and their own numbers prove it — 1500 mg q12h reads 859.47, not 2 × 456.69 = 913,
  because accumulation has not settled. Sub-proportional at every interval. Ours is
  `TDD/CL`, labelled "steady-state AUC₂₄" everywhere so the two are never blurred.
- **We keep a hard safety tier.** Their matrix colours an AUC₂₄ of 2235 the same pink as
  610. Ours strikes through anything breaching per-dose 2000 mg, TDD 4500 mg or AUC₂₄ 700,
  and those cells are not clickable.

### A correction to an earlier claim

An initial reading held that Buelga escaped Q48H *only* because the Q48H dose exceeded the
2000 mg per-dose cap. **That is false at the default target.** Lifting the cap changes the
Buelga recommendation at 5 of 9 selectable targets (400, 425, 500, 525, 600) and leaves it
unchanged at the other 4 — including **450, the shipped default**, where 1250 mg Q24H wins
on its own. The cap is a real confound, not the whole story.

### The tie-break was clinically inverted — found by adversarial review

Three independent verifiers confirmed D1 and one of them found something sharper that the
original diagnosis missed.

The TDD lattices are **nested**: Q48H steps of 125 mg contain Q24H's 250, which contain
Q12H's 500 and Q8H's 750. Measured over 87,309 (target, CL) cells, a longer interval scored
strictly *worse* than Q24H in **zero** cases. So a long interval can never lose on this
metric — only tie. And ties are common: **45%** of targets across 400–600 at this patient's
clearance end in an exact tie.

`pool.reduce` with a strict `<` kept `pool[0]` — the earliest entry of `[8,12,24,48]`, the
**shortest** interval. For a fixed daily dose the shortest interval always has the
**highest** trough. So the arbitrary tie-break was systematically returning the most
trough-exposed member of an exposure-identical set. At target 485, where all three are
AUC₂₄ 486.0:

| | trough | |
|---|---|---|
| Q12H 500 mg | **16.1** | returned — and it trips the function's own `TROUGH_WARN_MGL` (15) |
| Q24H 1000 mg | 13.4 | discarded silently |
| Q48H 2000 mg | 9.1 | discarded silently |

**The optimizer attached its own AKI warning to the regimen it had just chosen, while the
two alternatives it threw away carried none.** Of 182 tied targets sampled, it picked the
highest-trough option **182 times**.

A consequence: **1000 mg Q24H was returned 0 times in 6,759 calls** across CL 0.5–8.0 and
nine standard targets. One of the commonest vancomycin maintenance orders was structurally
unreachable.

**Fix.** The tie is broken on thresholds this file already sources rather than on array
order: among candidates tied to within 1e-9, prefer one raising no trough flag — below
`TROUGH_WARN_MGL` (Rybak 2020) and not under the organism's MIC. **No new constant**, and
where nothing is tied the behaviour is unchanged. The card now also names what it was tied
with, so a single recommendation cannot read as a ranking it did not earn.

| | before | after |
|---|---|---|
| tied targets picking the highest trough | 182/182 | **0/182** |
| tied targets picking a flagged regimen | 182/182 | **0/182** |
| 1000 mg Q24H across 6,759 calls | 0 | **158** |

### Ladder bug found while testing

The first matrix centred its dose ladder on the dose that hits target at Q24H. That looks
reasonable and is not: the target dose scales with `tau`, so a Q24H-centred ladder runs past
the short intervals and out before the long ones. On this case it stopped at 1750 mg and
therefore **hid 2000 mg Q48H — AUC₂₄ 486, squarely in band**, the single cell a clinician
weighing Q48H most needs. The ladder now spans the target dose at every interval. `SUITE 20`
asserts it.

---

## D2 — Cross-midnight time entry. **The most serious defect in the file.**

`calcTLDeltas` computed elapsed time as

```js
let d = toMin(to) - toMin(from);
if (d < 0) d += 24*60;       // folds every interval into [0,24)
```

from clock-only `HH:MM` inputs with no date. Real two-level sampling routinely spans
midnight. Two distinct failure modes:

**Loud** — the second level wraps *below* the first, `solveTwoLevelsPK` returns `null`, and
`calculate()` alerts. Confusing, blocking, but safe. This is what was reported: dose 10:22,
level 2 at 10:38 next day read as **0.27 h** instead of 24.27 h.

**Silent, and far worse** — when both levels land on a later day they wrap by the *same*
24 h. The log-linear slope is unchanged, so `kel` is still right and every guard passes. But
the peak back-extrapolation uses the absolute `t1`, which is now a day early, so **volume is
wrong and nothing complains**:

| dose 08:00 d1, levels 12:00 & 18:00 d2 | kel | Vd | CL |
|---|---|---|---|
| correct (28 h, 34 h) | 0.0871 | 13.2 L | 0.96 L/h |
| wrapped (4 h, 10 h) | 0.0871 | **75.3 L** | **5.47 L/h** |

5.7× on volume. Dose 22:00 with levels two days later: **32.5×**.

Note which case is which. A level drawn *early the next morning* wraps below the infusion
time and is refused out loud — the benign one. The dangerous case is the ordinary daytime
draw, which wraps to a plausible-looking hour and sails through.

The steady-state trough mode had the same class of bug with a manual "next calendar day"
switch that could only ever add **one** day, so a trough drawn before the next dose of a
Q48H regimen — 47.5 h after the last — still read as 23.5 h.

**Fix:** every instant is a `datetime-local`; one helper, `elapsedHours()`, never wraps and
reports a reversed interval instead of absorbing it; `formatElapsed()` prints
`1d 0.3h (total 24.3h)` so the clinician can see the tool read the timestamps as intended.
`SUITE 19` fails the build if a clock-only input, a `+= 24*60`, or a second elapsed-time
helper returns.

---

## D3 — "Consider another level" is advice with no information in it

Two quite different reasons to draw one, and a clinician acts differently on each. The test
is not how wide the interval is — with ±18% almost every patient's interval touches a band
edge, so that reading flags everyone and trains people to ignore it. The test is the
**marginal** gain, plus whether the estimate is close enough to a boundary for extra
precision to change what you would write.

| levels | width | one more | relative narrowing |
|---|---|---|---|
| 0 → 1 | ±35% → ±21% | large | 40% |
| 1 → 2 (2-comp) | ±25% → ±18% | moderate | 28% |
| 2 → 3 | ±18% → ±17% | negligible | **6%** |

`nextLevelValue()` reports **Clinical impact** or **Precision only**. "Close enough" is
derived, not chosen: the AUC moved by one 250 mg step at this interval and clearance — the
smallest change that can actually be prescribed.

On the reported case (2 levels): **Precision only — "A further level would add little"**,
which is exactly what the clinician observed. With only one level it reads *Clinical
impact*. That falls out of the arithmetic and happens to agree with DoseMeRx's own model
guidance — their 2-compartment model "does not generally work as well with single levels",
with two levels recommended initially, while the 1-compartment model is "ideal ... when a
limited number of levels are available". We never encoded that; it emerged.

`AUC_UNCERTAINTY` is now one table read by both the caption and the arithmetic. It was
previously reachable only as a formatted string.

---

## D4 — Vocabulary on the dosing profile

"Individual (Bayesian)" invited the reading *predicted from my measured levels*. It is not —
it is the posterior after combining the levels with population information, and a curve that
misses a measured point reads as the model ignoring the level when it is shrinkage.

Renamed to **Posterior prediction · Population prior · Measured concentration**, with a
permanent explainer above the graph and the PK table headed *Posterior* / *Population
prior*.

## D5 — Fit quality in clinical language

`FIT_BANDS` translates |residual| / σ into what to do, in the register DoseMeRx uses at the
bedside ("good fit" / "not ideal, needs review") while keeping the number on screen.

σ is sourced — each model's published residual error. The 1 and 2 boundaries are **not**
literature constants and say so in the code: they are the conventional reading of a
standardised residual. They order advice; they never change a dose.

On the reported case: **Close agreement · 0.9 σ**. The fit was good. The clinician's
instinct that the Bayesian math was not the problem was right.

---

## Preference weights introduced in v3, in full

Two, both labelled in source:

| constant | value | what it does |
|---|---|---|
| `NEXT_LEVEL_MIN_GAIN` | 0.15 | below this relative narrowing, another level is called precision-only |
| `FIT_BANDS` split points | 1 σ, 2 σ | orders fit advice into three registers |

Neither changes a dose. Everything they sit beside is sourced: σ from each model's published
residual error, the AUC band from Rybak 2020 Rec 1 (A-II), the 250 mg step from the
dispensing increment, the uncertainty widths from the Monte Carlo in
`docs/audit/uncertainty-by-model.cjs` (originally `docs/audit/uncertainty.cjs`; never phase2d, which
computes no percentiles).

## D6 — Input bounds, extended to the module that lacked them

From section 4 of the archived Copilot review
(`archive/2026-09-13-copilot-improvement-recommendations.md`). Its premise was right and its
framing was wrong: it claimed there was no validation, and proposed a fresh table of invented
limits. `INPUT_LIMITS` + `checkValue` + `validateFields` have existed since audit A3/A4.

What was genuinely missing is that `validateFields` was called from **one** place —
`calculate()` — for four fields. **`runBayesian()` tested presence only** (`!age || !tbw`), so
an out-of-range value reached the population model untouched in the module that does the
Bayesian work. Measured against the shipped engine:

| input | result |
|---|---|
| weight 5000 kg, SCr 0.0001 | Cockcroft-Gault CrCl **73,611,111 mL/min** |
| SCr blank or 0 | CrCl **Infinity** |
| age `"abc"`, `""`, `"0"` | all collapse to `v() === 0`, indistinguishable |

The `min`/`max` attributes on those fields are **advisory** — the browser enforces them on a
form submit, and there is no form here.

Fixed by routing the Bayesian module through the **same** `checkField`/`INPUT_LIMITS`, not a
second table — four CrCl functions with three SCr floors is how this project learned that
lesson. One addition was needed: `checkOptionalField`, because SCr may legitimately be blank
when serial readings supply it and IBW degrades gracefully without a height — but a value that
*is* typed must still be in range. Verified live: 5000 kg now gives *"Weight must be between
20 and 400 kg. Got 5000."* and nothing renders.

## D7 — The exposure matrix is one tab stop, not thirty-two

From section 6 of the same review, whose proposed implementation was an anti-pattern:
`tabindex="1"`, `tabindex="2"` and so on. A **positive** tabindex hoists those elements ahead
of everything carrying the natural `0`, so the document is then traversed in an order matching
neither the DOM nor the layout. The cure for too many tab stops is fewer stops, not renumbered
ones.

The matrix has 32 cells. It is now a roving-tabindex grid (WAI-ARIA pattern): one tab stop,
arrow keys to move, `Home`/`End` for row ends, `Enter`/`Space` to load a regimen into the Dose
Tinkerer. Blocked cells are skipped rather than stopped on — they are not regimens, and landing
on one to discover it cannot be chosen wastes the keyboard user's time. A `sr-only` caption
announces the navigation, which is otherwise undiscoverable to someone who cannot watch the
focus ring move.

Activation is handled explicitly rather than relying on the browser turning `Enter` into a
click on a focused `<button>`. Two reasons: `Space` would scroll the page before activating,
and a live check showed the implicit activation did not fire for the focused cell.
`preventDefault` keeps it to exactly one activation if an implicit click does also arrive.

Verified live under the production CSP with real keystrokes: `250|8` →**→** `250|12` →**↓**
`500|12` →**End** `500|48`; `Enter` on `1000|24` loads the Tinkerer with AUC₂₄ 479, trough
13.1, peak 35.8. One tab stop throughout. `SUITE 20` fails the build if a positive `tabindex`
appears anywhere in the body.

## D8 — The 150 mL/min CrCl limit on Buelga is the calculator's, and applies in both modules

The 150 mL/min truncation is Goti's ("CrCL greater than 150 ml/min was truncated to 150 ml/min",
Goti 2018 Methods). Buelga 2005 has no cap: its population was CLcr 89.4 ± 39.2 mL/min
(Table 1), and the PDF contains no truncation language. The ARC advisory nonetheless said
"Buelga 2005 caps CrCl at 150 mL/min in the published model", and only AUC Precision applied
it — the Trough module's Buelga, described as "the same model the AUC module uses", did not.
One ARC patient (25 M, 80 kg, SCr 0.5, CG 256 mL/min) therefore had two Buelga clearances,
16.6 and 9.7 L/h.

**Decision:** keep 150 on the Buelga path as an **extrapolation guard** — CG at 256 is far
outside the data Buelga was fitted on, and Cockcroft-Gault overestimates most at low SCr —
apply it in both modules, and label it everywhere as the calculator's choice, never the
paper's. The posterior can still move above the prior when levels are measured.

**Reversible:** removing the guard is one line in `calcCLv` and one in `getBayesCrCl`, plus
`SUITE 24`'s Buelga test. It is a clinical choice the reviewing pharmacist may overrule.

## D9 — AUC uncertainty is simulated per model

`AUC_UNCERTAINTY` was simulated only for Buelga; Goti and Hughes borrowed its rows under a
"~80% of patients" label, and the print report said the widths were "simulated against this
model's own prior". `docs/audit/uncertainty-by-model.cjs` repeats the original design
(1000 mg q12h × 8, steady-state troughs) with truth drawn from each model's own prior and
residual error, n = 1500, seeds 7/11/23. The Buelga rows reproduce the shipped table
(35.8/20.9/18.0/17.2), which validates the harness. For Goti the Buelga band covered only
60–67% of patients, the misses mostly above — so the page understated the chance of exposure
over 600. Widths (p80 / median, 0–3+ levels): Buelga 35/21/18/17, Goti 48/32/27/26,
Hughes 31/22/20/20. Goti-HD is not simulated separately and says so.

**Displayed as an asymmetric band (second pass).** A symmetric est × (1 ± p80) band put about
twice as many simulated patients above its upper bound — the toxicity side — as below its lower
one, because true/estimated AUC is log-normal. The band shown is now the measured 10th–90th
percentile of true/estimated AUC₂₄ (seeds 7/11/23 averaged): Buelga −30/+46, −21/+23, −18/+18,
−17/+18; Goti −40/+63, −24/+50, −21/+40, −19/+40; Hughes −27/+37, −18/+28, −17/+26, −17/+25
(%, 0–3+ levels). For Goti the upper side at one level is +50%, where ±32% had been shown. The Trough module's
±22%/±30% has no simulation behind it and is now labelled "approx., not simulated".

## D10 — The MAP fit starts from five points and reports a second solution; ln V stays out

**Multi-start.** Every fit used to start once, at eta = 0. When levels conflict with each other
or with the prior, the MAP objective can have two minima whose values differ by < 0.1 while
their AUC₂₄ differs by 50–125%. Reproduced: Goti, CrCl 25, 90 kg, 1500 mg q24h × 8, trough 10
and a level of 15 one hour into the infusion — the single start gave AUC 487 ("in range"), the
better minimum 938. In ordinary Goti peak/trough designs drawn from the model's own prior it
happened in ~0.3% of patients. `mapFit` now starts from eta = 0 and ±1 SD on CL and on V (Vc),
the SDs being each model's published omegas, and keeps the lowest objective. When another start
lands within `MAP_TIE_OBJ` (2) objective units at a clearance differing by more than
`MAP_SPLIT_CL` (20%), both are shown, in print too, and confidence is capped at Low — picking
the lower of two near-equal minima is itself close to arbitrary. Both cut-points are
**preference** (rule 8). Population accuracy is unchanged (`uncertainty-by-model.cjs`,
`SINGLE=1` vs default: identical p80 to 0.1 point); the change matters only in the rare
two-solution patient, where it matters most.

**ln V tested and rejected.** −2 log L of the combined additive + proportional error model
carries Σ ln V(f), and Goti estimated with FOCEI, so the audit proposed adding it. In a
self-consistent simulation (truth drawn from each model's prior and residual, n = 1500, seed 7)
it lowered AUC estimates so that true exposure fell *above* the displayed interval more often —
Goti 17–19% → 21–23% at 1–3 levels, Hughes up to 18% — with no improvement in median or p80
error. The objective stays without it; the comment beside `burtonObj3D` says why.

## D11 — Buelga's published CL–V covariance is disclosed, not guessed

Buelga Table 4 lists "ω_CL/ω_V (%) 23.12", footnoted "parameter expressing covariance". The
paper does not say whether that is a covariance on the omega scale (0.2312² → ρ 0.51) or a
correlation (ρ 0.23), and the two readings move AUC₂₄ by up to ~4% in opposite directions on
peak/trough designs. The prior stays diagonal and the omission is recorded beside the omegas —
the one published Buelga parameter not in the model.

## D12 — The results redesign: read the answer off the patient's course (2026-09-28/29)

Presentation only. `docs/audit/engine-parity.cjs --ref 63063c8` (the last engine before the
redesign): 225 calls, 0 differences. The decisions the user made are in `PRODUCT.md`: the dose
stays the headline when confidence is Low, marked "provisional"; doses print in ISMP form, grams
from 1,000 mg; the layout is "the course timeline" (`.impeccable/surfaces/index-html.md`).

- **Answer first, on the patient's own timeline.** The Bayesian results open on a course strip
  (dose bars as wide as each infusion, level dots, creatinine ticks, "now"), the verdict at its
  end, and the concentration curve beneath on the same time axis. Evidence follows as hairline
  sections. The Trough module's three renderers use the same grammar. It replaced a stack of stat
  cards and striped alert boxes above a buried dose (critique score 17/40).
- **One shared time cursor.** Pointing at the strip or the curve draws one rule on both at the
  same instant, and reads the fitted concentration, the clock time and the time since the last
  dose. The strip and the curve share `profileDomain` and `PROFILE_PAD`, so an instant has one x.
- **A de-rated dose is marked, not faded.** An old `opacity: .72` on `.rec-box.rec-derated
  .rec-dose` stacked on the verdict's own colours and left "1 g" the faintest part of
  "1 g IV q12h". The word "provisional" carries the state; the dose stays at full ink.
- **"Would add little" carries its own reason.** Read alone under a Low confidence word it looked
  like a contradiction. The verdict now appends the clause `nextLevelValue` already states for
  that branch — "the maintenance regimen lands in the same place either way" — verbatim.
- **Terracotta text is `--terracotta-ink`.** Raw `--terracotta` (#cc785c) on paper is 3.0:1.
  Fourteen text-colour rules moved to the ink token (5.9:1 on light paper, 7.7:1 in dark). A
  rendered measurement of every visible text run, both themes, every evidence section open:
  0 under WCAG AA. The detector's remaining "#ece4d2 on #ffffff" is the dark-theme ink read
  against a white page that never renders.
- **Drawn icons, not glyphs; status tints from tokens.** "⚠", "💡" and "✓" became the drawn
  `ICON` set. 28 raw `rgba()` literals of the old palette became `color-mix()` over tokens, so
  they follow the dark theme; the AKI box moved from terracotta to amber, the caution hue.
- **What an independent finish review changed.** A fresh reviewer, judging the build against
  its direction contract, found seven material gaps; all were fixed and are checked in
  `docs/audit/browser-flows.cjs`. The educational disclaimer existed only in print and a
  collapsed section, so it is now a visible line under every result (binding: `PRODUCT.md`).
  After "now" is prediction, so the strip and the curve shade it and the record visibly ends
  where the verdict stands. On a phone the verdict sits between strip and curve, so the strip
  carries its own day axis and names "now". Measured levels were rose, a near-sibling of the
  alarm red; they are now ink. "Low confidence" was alarm red beside an amber "provisional",
  and one state is now said in one hue, amber. The purple save button is now an ink secondary
  action, the nested privacy box is plain text under a hairline, and model selection is a
  ground step rather than a terracotta border. Declined: graded 50/80% fan bands. The engine
  simulates only the 80% range, and a 50% band would be a number with no simulation behind it
  (rule 1).
- **What documenting the build found.** Deriving `DESIGN.md` from the shipped code turned up
  drift the review had not looked at. Tracked capitals remained in the evidence internals, the
  exposure-matrix heads ("Q12H", against the verdict's "q12h") and the version pill. There was a
  "⟳" glyph kicker, a hard-coded `#000` hover that broke dark mode, and no arrival fade on the
  Bayesian panel although the contract promises one. All are fixed. A browser check now fails if
  any text on screen is set in CSS capitals, with every evidence section open.

## D13 — Input defects that only real keystrokes and clicks found (2026-09-29)

`docs/audit/browser-flows.cjs` drives the app under the production CSP with typed digits and
clicked buttons, desktop and 375px, and fails on any console error. On its first run:

- **A typed "08:00" became "08::0".** `formatTime24Input` adds the colon after two digits; the
  clinician's own colon doubled it and `maxlength="5"` cut the last digit, so every dose and level
  time entered the natural way was refused. The unit test called the formatter once per value; it
  now also types key by key. A pasted value is still shown back, never repaired.
- **Reset showed a sex nobody chose.** `resetBayesian` lit Male while `bState.sex` was null, and
  reset the second `.toggle-group` — not the model picker since it became a `.model-grid` — so
  the previous model stayed highlighted. `loadProfileIntoForm` had the same stale selector and
  passed `setBModel` an undefined element: a loaded profile changed the model without moving
  the highlight.
- **Every phone button was forced to 16px.** A ≤600px rule meant to stop iOS zoom-on-focus —
  which only form fields trigger — also hit buttons; the mode tabs grew until "RANDOM" clipped.

## D14 — Model and measurement in different colours (2026-09-29)

Asked for directly: "have different colors for posterior, data … so it's easy to identify and
differentiate". The redesign had drawn the posterior curve, its band, the ring at each level and
the measured dots all in ink, so the chart's most important distinction, between what was
measured and what the model fitted, rested on shape alone.

- **This patient's fit is `--series-fit`**: the curve (solid, then dashed after "now"), the 80%
  band as a 16% tint, the open ring at the fit's value at each level, the cursor's dot, and the
  Trough chart's current-regimen curve, which is also a fit.
- **Measured levels stay ink**, with a paper halo and their value. **The population prior is a
  thin `--ink-muted` dash.** **The projection is `--series-projection`.**
- **Hues are the house's, stepped, and validated rather than eyeballed.** Brand purple (#4a3d7a)
  failed the dataviz lightness band (L 0.40) and moss read nearly grey (C 0.08). Holding each
  hue, the chart steps are #6751a8 light / #9583d5 dark for the fit, and terracotta light /
  #cb7a5d dark (the same hue, stepped into the dark band) for the projection. The validator
  passes both themes: protan/deutan ΔE 22.0 light and 18.0 dark, with every mark at least 3:1
  against paper.
- **Rejected: moss for the creatinine ticks.** Against terracotta it collapsed under red-green
  deficiency (ΔE 2.6–6.5). The ticks are muted ink, named by their lane label and values.
  Purple no longer appears on the strip, so on the linked strip and curve it means only the fit.
- **Rejected: a colour for the measured dots.** Amber is the caution status, rose sits beside the
  alarm crimson, and terracotta means "this one". Ink data against a coloured fit is also the
  convention of pharmacokinetic plots.
- **The Trough chart uses the same code (follow-up, same day).** In the three level-based modes
  it now draws the population estimate for the regimen shown as the thin grey dash. On the
  profile chart that line is "what the population model predicted before the levels", and here
  too the gap between it and the fitted regimen is what the level bought. The key gains
  "Population estimate" and the summary says what the dash is. Initial dosing draws no dash,
  because its one curve already is the population prediction. The band label also looks just
  outside the band's edges before settling for a crossed spot. The Random-level hint claimed
  "the level is plotted where it was drawn". It never was: that chart shows the recommended
  regimen at steady state, not the course the level came from. The hint now says the level is
  not drawn.
- **The Dose Tinkerer uses the same code (follow-up, same day).** It used to draw one terracotta
  curve on a green band, with 9–10px labels, no key, and purple box chrome. Its preview now draws
  the regimen being tried (projection), the current regimen as fitted (purple) and the population
  estimate for the tried regimen (grey dash) on the neutral trough-reference band, with a key.
  The comparison had cycled a six-colour palette whose first two colours now mean projection and
  fit. It now leads with the current regimen in purple and draws every tried regimen in the
  projection's hue family, told apart by line pattern and shade, with swatches drawn the same
  way. It caps at six so that no style is reused. One renderer serves both charts, on true
  elapsed time (cycles repeated, never rescaled). The purple section box and button are gone,
  because on a chart purple is the fit, and the Tinkerer's tiles lost their tracked capitals.
- **The Trough module's "Try another regimen" uses the same code (follow-up, same day).** It used
  to redraw the result's own chart with the tried regimen alone, as a terracotta "Projected" curve,
  and rewrite that chart's key. What the regimen was being compared with, and the fitted regimen
  the chart had been showing, left the screen until the next Calculate. It now leaves the result
  chart alone and draws a comparison of its own, below the tried regimen's numbers, with the
  Tinkerer's renderer and code. The tried regimen is a projection. It is drawn beside the current
  regimen as fitted (purple) once a level exists, or beside the recommendation (terracotta) in
  initial dosing and the two- and random-level modes. There the tried regimen takes the
  comparison's second style (`terracotta-ink`, dashed), because two projections share a hue. In
  the level-based modes the population estimate for the tried regimen is the grey dash. A palette
  change or a resize redraws it from what was predicted, never from inputs edited since, and print
  repaints it in light like the result chart.
- **The Trough dose explorer uses the same code (follow-up, 2026-09-30).** The table marked only
  the recommendation, in terracotta. The current regimen, which the chart draws as the purple fit,
  was an unmarked row among 27. The rows the chart draws now carry its legend's line and word.
  The current regimen is on the fit's line ("current"), and the recommendation on the
  projection's ("recommended", or "recommended (current)" when the advice is to continue). The
  words stay in text colours; only the line carries the series colour. When the advice is to
  continue, the table used to put terracotta on the optimiser's dose, which the chart does not
  draw, while the chart's terracotta line was the current dose. That row now says "optimiser's
  dose", with no line and no terracotta. A regimen the chart draws is always listed, even off the
  250 mg grid (a 1.1 g current dose, a 2.25 g recommendation). Amber still marks out-of-range
  values: that is a status, not a series.
- **The Tinkerer renderer no longer paints a background.** Its `--paper` fill (the fix for a
  `fillRect` with no `fillStyle`, which painted black) drew a flat slab on the page's atmosphere.
  That was visible once the chart sat under the Trough chart, which clears to transparent as the
  profile chart does. It now clears too. The test that pinned the fill now pins the clear, and
  still fails a background fill without a themed colour.
- The Trough chart's summary, which is also its accessible name, said the current regimen "is
  drawn in ink". It now says the regimen is drawn beside the recommendation for comparison: a
  written summary never names a colour.

## D15 — Haemodialysis sessions label the fit; they do not change it (2026-10-02)

Asked for: "hemodialysis-aware vancomycin PK". The handoff described a dose at 09:18, high-flux
IHD 13:42–17:45, and a level of 10.3 mg/L the next morning at 05:42, which the calculator could
not place against dialysis.

**Rejected: correcting the level.** The handoff proposed two adjustments before fitting:
- multiplying an immediately post-HD level by a 1.15 "rebound factor";
- back-calculating a pre-HD value as post ÷ (1 − 0.40).

Either one invents an observation, and neither constant has a source (rule 1). On the handoff's
own example it would also have been wrong. The 05:42 level was drawn about 12 h after the
session, which is interdialytic and past redistribution. Back-calculating it gives "17.2 pre-HD",
70% more drug than was measured. Levels are fitted exactly as measured.

**Evaluated and not offered: a session-clearance model.** Hui et al. (J Antimicrob Chemother
2019;74:130) adds a clearance only while a session runs, so rebound comes from the
two-compartment structure rather than a factor. An exact event-stepping engine was built and
tested against an independent RK4, with mass balance holding to 1e-7. It is not shipped, for two
reasons:
- the final model's lean-body-weight covariate (LBW/65 on CLNHD, V1 and V2) has no published
  form or exponents, so only the covariate-free base model in its Supplementary Table S1 is
  fully sourced;
- the clinical owner's institution does not approve that model for dosing.

The engine is kept outside `main` for a future model.

**Built: a labelling layer on the approved Goti-HD fit.** Goti 2018 carries dialysis as a
yes/no covariate (CL ×0.7, Vc ×0.5) because its authors had no session times, so the sessions
cannot honestly enter that fit. They do four things.
1. **Logged as start and length.** Using a length rather than an end clock time avoids the
   midnight wrap SUITE 19 forbids. Sessions are validated like doses, and saved with profiles.
2. **Each level is placed against the sessions:** during, early post-HD, pre-HD, or
   interdialytic.
   - A level drawn during a session, or soon after one, carries a caution. The averaged model
     cannot see the session or the redistribution that follows it.
   - "Soon" is three distribution half-lives (3·ln2/α) of the patient's own fitted model. For
     a one-compartment fit it comes from Goti-HD's population model at the patient's
     covariates.
   - "Pre-HD" means within 12 h before a session. Both thresholds are preferences (rule 8):
     they choose a label and change no number.
3. **The fitted curve is read at the start of the next planned session.** The reading says what
   it assumes: no further dose, or the planned dose rows entered. It is compared with 15–20 mg/L
   (Hui 2019, Introduction, its refs 9–11; Instructions §4.4). A post-HD dose can be tried by
   adding a dose row, but no new dose recommendation is made.
4. **Sessions are banded on the strip, the curve and the printed chart.** The bands are a
   neutral ink tint, not a series colour (D14).

Also fixed: switching Goti-HD → Goti left the dialysis box ticked while `bState.dial` went false.

Engine parity against 51b7eaf: 225 calls, 0 differences, so the fit is untouched. SUITE 34
covers parsing, the night session with no wrap, timing classes, the window as 3 distribution
half-lives, the pre-HD reading, and that sessions never reach an objective.

**Not clinically validated.** The layer reads the fit; it does not make the fit more right for
a dialysis patient.

## D16 — Dosing on intermittent haemodialysis (2026-10-02)

The question asked: is anything else needed to dose IHD patients, scheduled or not? After D15
the tool could label HD but not dose it. Goti-HD's verdict was a steady-state regimen (e.g.
"250 mg q24h"), and HD patients are not dosed that way. Spec:
`docs/superpowers/specs/2026-10-02-hd-dosing-design.md`. Plan:
`docs/superpowers/plans/2026-10-02-hd-dosing.md`.

**Sources.** Rybak MJ et al., *Am J Health-Syst Pharm* 2020;77:835–864:
- **Rec 11:** loading by actual body weight, at most 3,000 mg.
- **Rec 13:** mg/kg by dialyser permeability and timing.
  - After HD: low permeability 25 loading / 7.5 maintenance; high permeability 25 / 10.
  - Intradialytic: low 30 / 7.5–10; high 35 / 10–15.
  - Maintenance is thrice weekly, with every session.
- **Rec 14:** pre-dialysis 15–20 mg/L is likely to give AUC 400–600 over the previous 24 h.
  Levels, not weight, drive dosing.
- **Text:** 20–40% of an intradialytic dose is removed by the dialyser.

**Built:**
- **Post-HD dose on the fitted curve.** The dose goes at the end of the next planned session (one
  in progress counts) and is sized at the start of the session after it, on the averaged
  Goti-HD fit with every entered dose. This is the same shape as DoseMeRx's "Calculate Next Dose" on its Goti HD model; no paired comparison has been captured yet.
  The rule:
  - **hold** when no dose already reads at least 15 mg/L;
  - else the **smallest 250 mg step** that lands in 15–20;
  - else the **closest step, flagged**. A maintenance dose never exceeds `DOSE_MAX_PER_DOSE_MG`.

  It reports the AUC₂₄ over the 24 h before the sizing session (Simpson, 3-minute steps,
  converged within 1%), the peak, and the same dose repeated after each later planned session.
  It counts planned dose rows already entered and says so. With fewer than two planned sessions
  it asks for them rather than assuming a schedule.
- **Empiric table before the first level.** Rec 13 for the patient's actual body weight, after
  HD and during HD, rounded to 250 mg, loading capped at 3,000 mg. **Both permeability rows are
  shown**, because the dialyser is not an input we can default safely.
- **Recurring schedule.** MWF, TuThSa or every N days. Dates are stepped on the calendar at
  local noon, so a DST change cannot shift a session (SUITE 19).
- **A dose started during a session gets a caution**, citing the removal range above.
- **The Trough module refuses a patient ticked as on haemodialysis** and offers Goti-HD. CrCl
  from creatinine does not describe clearance on dialysis.
- **The steady-state regimen is not the answer for HD.** It stays in "Regimens" as a reference,
  with a line saying so. Its flags are not shown as notes, and the HD headings are ink, not the
  alarm colour.

**Rejected:**
- **Intradialytic dosing in the recommendation.** The averaged model cannot see the dialyser's
  removal.
- **Targeting AUC instead of pre-HD.** The user chose pre-HD 15–20 as the rule, with AUC shown
  beside it.

**Checks:**
- Engine parity against 95e3e90: 225 calls, 0 differences (fits untouched).
- SUITE 35 holds 13 tests.
- **Not clinically validated** on local HD patients. The averaged model's pre-HD predictions
  carry no measured accuracy here; a DoseMeRx capture-sheet pairing is still to be done.

**Final-review fix pass (fresh reviewer, same day).** Three defects reached the pharmacist and
were fixed with a failing test first (SUITE 35.12–35.20, browser flows):
- **The print lead printed the steady-state regimen.** One frozen HD view (`hdViewFor`, read at
  fit time `r.fitNowH`) now feeds the screen, every redraw and the print. The verdict says when
  it was read.
- **A planned dose made the tool say "No dose".** When a planned dose is entered, it said "No
  dose… without a dose" even though that dose was what kept the level in range. A planned dose
  around the session is now read (kind `planned`), and every hold names the planned doses it
  includes.
- **The Trough refusal was invisible on first use.** The guard now begins the form run, and the
  browser check asserts the notice is visible, not merely in the DOM.

Also fixed:
- A session that ended under 6 h ago with no dose since still takes the dose, given now. The
  6 h window is a preference (rule 8).
- Every future dose is counted and named.
- "Closest" may be no dose, when every step overshoots.
- A hold above 20 says so.
- A low-confidence fit marks the HD dose provisional.
- The intradialytic flag uses overlap with the infusion.
- The empiric table acknowledges doses already given.
- For HD, no other section calls the steady-state regimen "recommended", and "Show the math"
  states the HD rule.
- The schedule rejects a time that is not a clock time.

**Deferred minors, fixed the same day:**
- **mg/kg basis shown.** Each empiric cell shows the mg/kg its rounded doses came from, so a
  250 mg rounding at a low weight is visible.
- **Session numbers match the rows.** A session is numbered by its own input row ("session 3"
  is the row labelled HD 3), not by its position in time.
- **Doses keep their units.** A dose no longer wraps away from its unit.
- **"Next" knows about doses already given.** It no longer asks for a loading dose already
  entered.


## D17 — A one-time dose when the HD schedule is unknown; the midpoint pick (2026-10-02, v3.7.0)

Spec: `docs/superpowers/specs/2026-10-02-hd-one-time-dose-design.md`. Plan:
`docs/superpowers/plans/2026-10-02-hd-one-time-dose.md`.

**The problem.** The D16 post-HD dose needs two upcoming sessions: one for the dose to follow,
one to size at. With fewer, the verdict said "Add the next sessions". The handoff's own case got
no answer:
- 1 g, HD the same day, no dose after it;
- 10.3 mg/L about 12 h after HD ended.

Pharmacists often do not know the schedule: ED and ICU admissions, transfers, AKI on HD, a
pending nephrology decision.

**What it does now.**
- **When it applies:** with fewer than two upcoming sessions, Goti-HD answers with a **one-time
  dose**. There is no mode toggle.
- **When the dose is given:** after the one session still ahead, if there is one; otherwise now.
- **Where it is sized:** at an **assumed gap to the next session**, 24 / 48 / 72 h, default 48
  (a PREFERENCE under rule 8). The gap is stated in the answer and changed with one tap (`k78`).
  - The gap is not in the fit fingerprint and not saved with a profile; Reset clears it.
  - VancoPK's HD calculator also defaults to 2 days. The user's institutional protocol rechecks
    once 72 h have passed.
- **Also shown:**
  - a **dose × gap table**, with in-range cells marked by the drawn check and screen-reader text;
  - the **missed post-HD dose** flag ("No dose entered after session N");
  - the averaged-model caution ("if the next session is delayed or cancelled, levels will run
    higher");
  - the next step ("draw a pre-HD level before the next session").
- **Print** states the gap as text.

**The pick, in both HD answers.** The in-range 250 mg step **closest to 17.5 mg/L**, the
derived midpoint of Rybak 2020 Recommendation 14's 15–20 band. Ties go to the smaller dose.
- **Why:** "smallest in range" settled near 15, which VancoPK's published arithmetic (Ke
  0.005 h⁻¹) puts at an AUC of about 380 over the prior 24 h.
- **Chosen by the user.**
- **Rule 9:** SUITE 35.4's "one step less misses 15 (the smallest)" became "no neighbouring
  in-range step is closer to 17.5". On that fixture the pick moved from 250 mg (pre-HD 16.05) to
  500 mg (18.74). No other SUITE 35 expectation changed. 35.18 now expects
  `hdViewFor(r, bState.hdGapH)`.

**A measured pre-HD level above 20 means no dose now** (added mid-build, the user's decision).
- **The trigger:** the latest level is labelled pre-HD by the session layer (D15), is above
  20 mg/L, and no dose has been entered after it.
- **The answer:** no dose, and a recheck before the next session. The dose table stays visible.
- **The basis:** the top of Rec 14's band. It matches the user's institutional practice for
  unscheduled HD, which holds above 20. No institutional content is shipped.

**Declined from the handoff, with reasons:**
- a rebound estimate (rejected in D15; Goti-HD has no rebound phase, and the example level was
  already past redistribution);
- P(AUC₂₄ > 400/600) (our uncertainty was simulated for steady-state Goti, not single HD
  doses);
- a new High/Moderate/Low grade (the fit's grade and "provisional" are reused);
- the handoff's "500 mg" (computed, never targeted);
- "repeat in 24–48 h" (no source).

The tl;dr pharmacy level-only table (Kujawski 2019: <10 → 1000 mg, 10–25 → 500–750 mg, >25 →
none) was considered and not adopted. The author presents it as "a VERY general scheme", it
cites nothing, and its 15–25 target predates and contradicts Rec 14.

**The handoff case, as answered** (fictional 70 kg, CrCl 10, Goti-HD MAP fit to 10.3 at 05:42;
missed dose flagged on session 1):

| Assumed gap | Dose | Fitted pre-HD | AUC₂₄ |
|---|---|---|---|
| 24 h | 750 mg | 18.3 mg/L | 502 |
| 48 h | 1000 mg | 18.4 mg/L | 472 |
| 72 h | 1250 mg | 18.1 mg/L | 467 |

**Cross-checks.**
- **VancoPK** (`docs/audit/probe-hd-one-time.cjs`, public, Fewel's published HD method). The probe
  reproduces the site's own screen (20.6 mg/L). Over 162 fictional cases:
  - before the pre-HD hold, 81% of doses were within one 250 mg step, median |difference|
    250 mg at each gap;
  - with the hold, 70%, median −250 mg. VancoPK still doses at pre-HD 22–25 after its 35% session
    removal; we hold.
  - **Direction of the disagreement:** at short gaps ours reads lower, because VancoPK removes
    35% at the session the dose follows while Goti-HD's averaged clearance spreads that removal.
    At long gaps ours reads higher, because the averaged dialytic clearance runs across 72 h with
    no session in it.
- **The user's institutional protocol** (private, outside every repository, compared in general
  terms only). Over 108 fictional cases, ours was within one step in 89 at the 48 h default and
  97 at 72 h, with median difference 0. Heavier patients read about one step lower at 48 h.

**Display.**
- The heading is "<dose> IV now" or "… after HD". "One-time" leads the subline, because the
  spec's "· one-time" in the heading wrapped onto two display lines at 375 px.
- The gap buttons reuse `.toggle-opt` / `.active`. The chosen table row takes the paper-deep step
  and a terracotta-ink row head.

**Tests and gates.**
- **phase2d 378/378:** SUITE 37, 37.2–37.22; SUITE 36 pins the version.
- **Browser flows 61/61:** the one-time answer and the missed flag on a phone; the 72 h button by
  keyboard, with focus kept.
- Engine parity 0 differences; phase3 21/21; phase4 49/49; rendered contrast 0 AA failures in
  light, dark and phone.

**Final review** (a fresh reviewer on the whole branch): one Critical and three Important
findings, each fixed with a test that failed first (37.19–37.22, suite 378/378).
- **C1, Critical: the above-20 hold never expired.** A Monday pre-HD level of 23 still held the
  dose after Wednesday's session while the fit read about 11. The hold now applies only to the
  dose after the session that level preceded. That session is then named "No dose after
  session N; its pre-HD level was X", not "missed".
- **I1, Important: logging a second session flipped hold into dose.** Your decision: the
  scheduled answer stays predictive, since scheduled HD is model-based in your practice, but
  shows a caution when the pre-HD level before its session is above 20.
- **I2, Important: the missed flag ignored some doses.** A dose given during the session, or one
  entered after it (given or planned), now clears it.
- **I3, Important: the pre-HD label window now gates a dose decision.** `HD_PRE_LABEL_H` (12 h,
  PREFERENCE) now says so. The trigger stays the session layer's label, as you chose.

**Deferred minors:**
- the D15 "add the next planned session" line beside a one-time answer;
- a planned dose shown without the above-20 level;
- a gap tap scrolls the page;
- `plannedCount` vs `plannedInWindow` at exactly "now";
- the unreachable `need` branches and stale "request for sessions" wording;
- SUITE 37 hand-codes 15/20/17.5;
- the test-only `HD_PREDIALYSIS_MID_FOR_TEST`;
- 35.6's old title;
- the browser fixture's normal renal function;
- quantifying the scheduled path's midpoint shift. The reviewer's 165-case sweep found the pick
  changed in 85 cases, hold → dose in 18, and repeat projections above 20 rose from 20 to 44.

**Not clinically validated on local HD patients.**

## D19 — The one-time HD dose, corrected: the gap from the last session, the pre-dialysis SCr, a give-at time (2026-10-02, v3.8.0)

**Reported from real use (fictional-equivalent case, the user's own):**
- 70 F, 51.8 kg, 149.9 cm;
- SCr 3.7 on 1 Oct and 2.0 on 2 Oct;
- 1 g at 09:18 on 1 Oct, then HD 13:42–17:45;
- a level of 10.3 mg/L at 05:42 on 2 Oct.

v3.7.0 said **1.5 g IV now**. The user expected a 500–750 mg supplement. Reproduced in the app,
with two causes and one missing input.

1. **The gap counted from the dose, not from the last session.** "Next HD in 48 h" from a dose
   at 14:54 on 2 Oct assumed the next session at 14:54 on 4 Oct, 73 h after the last one began.
   - **Now (the user's decision):** the next HD is the anchor session's start plus 24/48/72 h,
     start to start, as a thrice-weekly schedule runs. The anchor is the session the dose
     follows, else the last that began.
   - **Exceptions:** with no session logged, or when every gap has passed (the last session began
     more than 72 h ago), the gap counts from the dose, and the answer says so.
   - **Unavailable gaps:** a gap is unavailable if a dose at the ceiling (`autoTinf` of the
     per-dose maximum) could not be infused before that session. No new constant. The answer
     names the assumed next HD as a clock time, and passed gaps are disabled.
   - **Effect alone:** 1.5 g → 1 g.
2. **The SCr was drawn after dialysis.** The newest SCr, 2.0, came the morning after the
   session. Dialysis removes creatinine as well, so CrCl read 21 mL/min instead of 12, and Goti-HD
   started from CL 0.79 L/h. One level barely moved it (0.81).
   - **Now (the user's decision):** on Goti-HD, when dated serial readings span a logged session,
     the fit uses the newest SCr drawn before the session the newest reading follows
     (`hdPreDialysisScr`), and says so in a caution.
   - **With no pre-dialysis reading,** it is flagged, not replaced.
   - **With only the undated SCr field,** an info note asks for a pre-dialysis value.
   - **No value is ever altered** (rule 4): only which measured reading is used. "Renal function
     changed across the fit" is not raised for the dialysis drop.
   - **Effect, with 1:** 1 g → **750 mg** (18.2 mg/L at 3 Oct 13:42).
3. **"Give at."** The dose could only be given at 12:00 or later. The one-time answer now takes
   a date and a 24-hour time (`k79`, `bState.hdGiveAtH`).
   - It is never earlier than now or the end of the session the dose follows; an earlier time is
     clamped, and the answer says so.
   - It moves the dose, never the assumed next HD.
   - It is on screen only; paper prints the dose time.
   - **Extending it to the regular regimen's first dose** was declined for now (the user's
     choice); it is a separate change.

**Rule 9.** Tests that encoded the old anchor or the two-argument view were changed in the open:
- 37.5: read point 68 → 52;
- 37.6: 104 → 100;
- 37.7: `20 + g` → `4 + g`;
- 37.13's wording, which now names a clock time;
- 35.18, 37.17: `hdViewFor(r, bState.hdGapH, bState.hdGiveAtH)`.

SUITE 19 whitelists `b-hd-give-time`, which sits beside its date, `b-hd-give-date`.

**Final review** (a fresh reviewer on the branch): one Critical and seven Important findings,
each fixed with a test that failed first (37.28–37.31).
- **C1, Critical: the pre-dialysis SCr swap had no bounds.** It could pick a pre-AKI baseline
  (0.9, giving 1.5 g), an older value over a real pre-dialysis draw, or a reading that was itself
  post-dialysis. Now:
  - "pre-dialysis" means the session layer's own pre-HD label: at or before a session's start and
    within `HD_PRE_LABEL_H`;
  - a newest reading that is itself pre-dialysis is used as measured;
  - a post reading is replaced only by that session's pre-dialysis reading, and only if it is
    higher; otherwise it is flagged.
- **I2: an assumed session imminent at the dose time** (your decision). If the assumed session
  starts before the largest dose could be infused and the fit's own distribution phase has
  passed, or would be in progress, the dose follows it. The assumed session lasts as long as the
  anchor, and the next HD counts from its start. A gap has passed only once its assumed session
  would be over.
- **I1:** the summary and Show the math name the clock time and the anchor.
- **I3:** every 24-hour field now formats as typed ("1700" → "17:00"); a bad give-at time is
  said, not silently reset.
- **I4:** a new fit clears the give-at time, and a hold or a planned dose keeps a set time
  visible.
- **I5:** the heading says "IV at 17:00" when the dose is given later.
- **I6:** the printed SCr label is the reading used.
- **I7:** the renal-change caution compares the readings up to the one used, so a real AKI change
  still warns while the dialysis drop does not.
- **Wording:** "Next HD at … after session N began"; the disabled-button title; the
  stale-anchor text.
- **37.17's character window** was widened, because the rule text grew; the assertion is
  unchanged.

**Deferred minors:**
- focus returns to the time field after Tab;
- the date picker re-renders per segment;
- across a DST change the assumed HD is on absolute hours;
- whole-minute display of "not before".

Engine parity does not exercise HD functions, so it is not evidence for this change. The HD
evidence is SUITE 37, the browser flows and the reported case: **750 mg** with serial SCr; 1 g
with the SCr field alone, plus a note asking for a pre-dialysis value.

**Tests and gates:**
- phase2d **387/387**: SUITE 37.23–37.31;
- browser flows **62/62**: a give-at time typed as "1000" on a phone moves the dose, and the
  next HD stays anchored;
- rendered contrast: 0 AA failures in light, dark and phone.

**Not clinically validated on local HD patients.**

## D18 — The profile chart, polished; every level on the axis (2026-10-02, v3.6.0)

**Asked.** The user wanted the dosing profile graph more aesthetic "than the current black
boxes", with bolder colour differentiation for the posterior, the population and the measured
concentrations, attention-grabbing without distracting, and animation where appropriate.
They chose **"Lab-grade on paper"** over two alternatives: the same without animation, and a
dark "instrument panel" redesign that would have broken the house style.

**What changed.** Presentation only; engine parity: 225 calls, 0 differences.

- **Measured levels get their own hue, `--series-measured`:** #3e6b1f light, #a6d27c dark.
  - Until now measured data was ink (D14).
  - The new hue is the house moss deepened past the validator's chroma floor.
  - Worst protan/deutan ΔE: 12.0 light, 14.7 dark against the projection, and 20.1 against the
    fit.
  - **The dark step sits outside the line lightness band on purpose.** It is a marker, lightest
    on dark as it is darkest on paper. In-band greens collapsed into terracotta under
    deuteranopia (ΔE 0.2–5.7).
  - **Where it applies:** the profile chart, the strip, the legend, and the Trough chart's
    measured level. The values printed beside the dots stay ink.
- **The prior stays a neutral, now `--ink-soft`** (1.5 px, 6/4 dash, on every chart), so it
  reads as a curve and not a gridline. A fourth hue was tried and failed:
  - slate against the fit: ΔE 11.5 in normal vision;
  - teal against the measured green: 13.8;
  - taupe and ochre: below the chroma floor, and inseparable from green under deuteranopia.
- **The residual is drawn.** A hairline (ink 34%) joins each measured dot to the fit's ring.
  It is drawn as a 1 px rectangle, which also keeps it out of SUITE 13's count of stroked dose
  stubs.
- **Posterior and band:** the posterior is 2.5 px on a paper casing; the 80% band has hairline
  edges in its own hue.
- **The course strip:**
  - each dose is an **infusion block**: a tinted body as wide as the infusion, plus a solid cap at
    its charted start;
  - a level's value moves left of its dot when the next dot is close (it printed "15●228.4");
  - an interval label never sits on a level value.
- **The arrival** is the one authored moment.
  - **What happens:** on a new result the trace sweeps left to right in 950 ms (ease-out quart),
    with a pen point at its edge. Each level lands as the trace passes, and the strip is staged
    on the same sweep through `profileArriveDelay`.
  - **Gating:** `refreshProfileGraph` checks result identity and `profileMotionOK()`, so a
    redraw (theme, resize, a toggle), reduced motion and print draw statically.
  - **The last frame equals the static drawing.**
  - This supersedes DESIGN.md's "one quiet fade" for this chart, at the user's request.
- **The print caption** no longer claims a trough band that is not drawn.

**Reported bug, fixed: a long course lost its latest level.**
- **The report:** on a 7–8 day course with several levels, the most recent level and the curve
  around it were not shown.
- **The cause:** `profileDomain` ended at most 48 h after the last dose and ignored the levels. A
  level drawn while doses were held fell off both the curve and the strip, while the fit still
  used it.
- **Reproduced in SUITE 13:** the axis ended at 185 h, with the level at 206 h.
- **The fix:** the domain now reaches every level. Both renderers pass the levels, so the shared
  axis stays shared.

**Finish review.** One bounded pass by a fresh reviewer, on captures of the committed build,
found three material issues, all fixed with a test that failed first:
1. **The legend's prior swatch** was a CSS dashed border (~3 px dashes) against the drawn 6/4
   dash. It is now a gradient dash, and the band swatch has its edges.
2. **After "now" the posterior's 7/4 dash** read as a second prior, on the stretch read for the
   next dose. It is now a short 3/3 dash.
3. **At a near-trough level the fit's ring** was half hidden under the measured dot's halo. It is
   now drawn last, on its own casing.

**Rule 9.** The browser check "measured levels are ink, not rose" became "measured levels wear
their own hue, not ink". This is the user's direction, not a weakened test.

**Version.** `APP_VERSION` was introduced at **3.6.0**: the header and both print headers carry
it (SUITE 36). The reconstructed history is in the README. The one-time HD dose (D17), specified
earlier the same day, ships after this as 3.7.0.

**Tests.** phase2d 357/357, adding:
- five SUITE 13 tests:
  - the long-course axis;
  - the measured and prior tokens;
  - strip label overlap at 343 and 700 px;
  - the arrival's gating;
  - the key drawn as the canvas draws (finish review).
- SUITE 36 (the version).

The three polish tests were confirmed to fail against the pre-polish file. Browser flows 59/59;
phase3 21/21; phase4 49/49.

## D20 — The regular regimen's first dose can be timed (2026-10-02, v3.9.0)

**Asked.** The user's example: "1 g yesterday at 09:30, a level this morning; q24h recommended,
but I can only give it at 12:00 or later".

**The approved design** (the user chose timing and readouts only):
- **The first dose** of the recommended regimen, regular non-HD answers only, is:
  - by default, when it is due: the last dose given plus the recommended interval;
  - now, if that has passed, saying "was due …";
  - or a chosen date and 24-hour time (`k82`, `bState.firstDoseAtH`), never before now.
- **The readout:** the time against the schedule ("2.5 h after the q24h schedule"), the clock
  times after it ("then 12:00 daily"; "then every 48 h (next …)" above 24 h), and the fitted
  level when the first dose goes in.
- **One line saying the steady-state AUC₂₄ and trough are unchanged.** At steady state
  AUC₂₄ = daily dose / CL, whatever the start. **The dose never changes.** A top-up rule for a
  low level before a late dose was declined, because it would be an unsourced number.
- **Behaviour:**
  - the projection curve starts at the chosen time;
  - print carries the time and the schedule;
  - a new fit clears it;
  - a bad time is reported, not silently reset;
  - "1200" is read as 12:00.
- **Placement:** at the end of the regimen box, after the AUC and the trough, so the answer
  still leads. The label sits on its own line, with date and time side by side, so the pair fits
  the verdict column and a 375 px phone. The HD "Give at" row shares the layout.

**Final review** (a fresh reviewer): four Important findings, each fixed with a test that
failed first (38.4, 38.5).
1. **Planned dose rows were read three ways.** The due time now counts from the last entered
   dose, given or planned, and says so ("after the 1 planned dose entered"). Following the
   readout could otherwise have given two doses within 2 h.
2. **The projection now starts where the readout says,** from the same plan: clamped, and
   including planned rows.
3. **"Exposure unchanged" was untrue during the changeover.** A first dose 20 h early ran the
   first day to AUC 630. The line now reads "Steady-state … unchanged; until then an earlier
   first dose raises exposure and a later one lowers it". **AUC₂₄ over the first 24 h** is shown
   (`fittedAUC` with the regimen from the first dose), judged against 400–600 in words.
4. **The date could not be typed on desktop:** every segment re-rendered the panel.
   - `k82` now updates only the readout and the curve. Focus, the Tinkerer, the projection
     toggle and open sections are untouched.
   - The HD "Give at" date commits when the field is left: `focusout` was added to the delegated
     dispatcher, and SUITE 14's list changed accordingly. Focus goes where the user was heading.

**Minor fixes made:**
- a gap under an hour is given in minutes, never "0 h";
- daily times are wall-clock across a DST change;
- the clamp says "as of the calculation";
- the same regimen reads "Next dose".

**Rule 9:** 37.25 now expects the HD date to commit on `focusout`; 38.4's projection and k82
assertions were updated to the partial update.

**A one-off "canvas survives a resize" failure** in one browser run did not reproduce in three
further runs; it was recorded, not hidden.

**Tests and gates:**
- phase2d **392/392** (SUITE 38: the timing rules, the schedule, the readout, the wiring, the
  final-review cases);
- browser flows **63/63** (tomorrow's date typed segment by segment and "1200" read as 12:00);
- rendered contrast 0 AA failures;
- engine parity 0 differences: no engine function changed.

## D21 — Before the first level, the CrCl weight spread (2026-10-29, v3.10.0)

**Found.** A paired run against DoseMeRx, an obese adult with a low SCr and one dose, no level.
Both tools used the same model (DoseMeRx's 1-compartment model is Buelga 2005 on total body
weight), and the volumes agreed (0.98 L/kg TBW). The clearances did not: DoseMeRx 7.56 L/h,
this calculator 9.72. The difference is the CrCl:
- here, Cockcroft-Gault on AdjBW with the measured SCr gave 177 mL/min, limited to 150;
- DoseMeRx's 7.56 L/h back-solves to 116.7 mL/min (7.56 / 1.08 / 0.06);
- a 125 mL/min cap would give 8.10 L/h, so a cap at 125 does not explain it either.
DoseMeRx documents its CrCl rule for its 2-compartment model (AdjBW above 120% IBW, cap 150, the
same as this calculator's) and for its obese model, but not for its 1-compartment model. No
standard Cockcroft-Gault variant reproduces 116.7 exactly; the nearest is IBW with SCr floored
at 60 µmol/L (117.9). With one patient it cannot be identified.

**Decided (the user, 2026-10-29).**
- **The model and the cap stay.** Copying an undocumented DoseMeRx rule would be a constant
  without provenance (rule 1).
- **The uncertainty is shown instead.** Before the first level, AUC Precision lists the
  regimen's AUC₂₄ on IBW, AdjBW and TBW. Each row goes through the active model's own SCr rule,
  limits and clearance equation; AUC₂₄ is daily dose / CL, exact at steady state.
- **Weight rows only.** Rounded-SCr rows would explain gaps like this one, but they would put a
  number with no evidence behind it in front of the clinician (rule 4). One line says other
  tools may round a low SCr up.

**What it shows**, on the fictional patient in SUITE 39 (34 F, 165 cm, 118 kg, SCr 0.55),
recommended 1.5 g q8h:

| Weight | CrCl (mL/min) | Buelga CL (L/h) | AUC₂₄ |
|---|---|---|---|
| IBW 56.9 kg | 129 | 8.39 | 536 |
| **AdjBW 81.3 kg (used)** | 185 → 150 | 9.72 | 463 |
| TBW 118.0 kg | 268 → 150 | 9.72 | 463 |

**Rules** (`crclWeightSpread`, `crclSpreadNote`):
- **Shown when** the AdjBW rule is live (TBW > 120% IBW), before any level, with no manual CrCl
  at the fit, on Buelga or non-HD Goti. Hughes has its own fat-free-mass scale, and on dialysis
  Cockcroft-Gault does not estimate clearance, so it is hidden for Goti-HD and whenever HD
  sessions are logged. It is also hidden under the severe-renal hold, which gives no regimen.
  After a level the clearance estimates take over.
- **Tier:** caution when a weight puts the regimen outside 400–600 (Rybak 2020 Rec 1), judged
  on the AUC shown; otherwise info, under "All notes". No preference weight.
- **Augmented clearance:** when the rows straddle 130 mL/min (uncapped, measured SCr), the note
  names the weights it rests on. Not where the older-patient low-SCr rule applies (age above 65,
  SCr below 1.0), which already says Cockcroft-Gault may overstate clearance there.
- **SCr is named as used.** On Goti above 65 with a low SCr the rows use Goti's truncated SCr,
  and the note says so ("SCr read as 1.00 mg/dL (Goti 2018's rule above age 65; measured 0.60)")
  instead of "as measured".
- **Presentation only.** The dose is the AdjBW row's, unchanged.

**One renal note, not two (the user's review, 2026-10-29).** The user asked whether the results
were carrying too much. Measured on fictional obese cases before a level: one or two notes on
screen, eight collapsed sections, about 2.5 screens. The one real pile-up was this note: when the
weights moved the regimen out of range, it showed beside "Augmented renal clearance suspected".
That was two cautions about one CrCl, one saying "escalate" and the other "on IBW clearance is
lower". Now a renal advisory (augmented, high-from-low-creatinine, or low creatinine in an older
patient) carries the spread:
- the weights lead, then the advisory;
- the augmented-clearance actions sit under "If clearance is truly augmented:";
- the stricter tier wins;
- the advisory's "CrCl ≈ N" sentence is dropped, because the rows give it;
- its level advice replaces the closing line.
No advisory text was removed.

**Final review** (a fresh reviewer). Nothing Critical. The reviewer confirmed that the AdjBW row
equals the fit's prior bit for bit, across six patients on both models. Four Important findings,
each fixed with a test that failed first:
1. **The note listed a regimen under the severe-renal hold,** whose verdict is "no empiric
   maintenance regimen". It is now hidden there (39.9).
2. **The manual CrCl was read live at render time.** A redraw after unticking it (resize, phone
   rotation, theme) showed a note that contradicted the verdict. It is now read as it was at the
   fit, from `agCtx` (39.6, browser flow; the flow failed on the unfixed file).
3. **On Goti the note said "SCr as measured" while the rows used the truncated SCr.** It now
   names the SCr used (39.10).
4. **The augmented-clearance sentence went around the older-patient rule,** bringing back for
   that population the bedside problem the ARC rework fixed. It is held back there (39.10).

Three smaller fixes:
- in or out of range is judged on the AUC shown, never "400, outside 400–600" (39.11);
- the note is hidden when HD sessions are logged on a non-HD model (39.9);
- "a level settles it" overclaimed, and now reads "a level lets the fit estimate clearance from
  the patient rather than from a weight".
39.12 adds the reviewer's check: the used row against the fit's own CrCl readers.
**Rule 9:** 39.5 and 39.6 changed with the spec (the wording, the fit-time override).

**Deferred:**
- Near a band edge, `bayesDoseOptimizer`'s half-step grace can call an AUC in range that the
  note calls outside. The note judges the number it shows.
- `bayesInputFingerprint` does not include the CrCl override, so toggling it does not mark the
  AUC result stale. This predates D21.

**Tests and gates:**
- phase2d **404/404** (SUITE 39: the rows against an independent Cockcroft-Gault and against the
  fit's own CrCl readers, Goti's SCr rule, when it is hidden, the tier, the augmented-clearance
  split, the wording, the wiring, the merge, the final-review cases);
- browser flows **68/68** (the note on an obese patient typed in; one renal note on screen; gone
  with a manual CrCl, and not back on a redraw after unticking it; gone after a level);
- engine parity 0 differences against v3.9.0.

## D22 — The answer first: one screen, HD without a q-interval world, nothing said twice (2026-10-30, v3.11.0)

**Found.** The user asked whether the v3.10.0 results carried too much. A dual-agent critique
(`.impeccable/critique/2026-10-30T03-50-09Z__index-html.md`, 26/40) found the problem was
placement, not volume:
- the default result ran 2.5–3 screens on a desktop;
- the first-dose block (~230 px) sat between the trough and the confidence line, so confidence and
  the next step fell under the fold and the Print button covered them at 1280 × 800;
- on Goti-HD, "No dose now" sat above an open Regimens grid with q24h/q48h cells, a weight-based
  guideline regimen (1.25 g q48h, AUC 1250) and a q24h projection default.

**Chosen by the user** (from the critique's options, then a before/after mockup of the answer
column on a fictional one-level case): "Close grid, hide guideline", "Answer fits one screen" and
"Duplicates and empty rows". "Notes by relevance" and "Regimens closed by default" (for non-HD)
were not chosen and are not in this release. The user confirmed they read the first-dose time and
the level by then.

**What changed:**
- **Answer order:** regimen → AUC₂₄ → trough → confidence → Next → first dose (`firstBlock`, now
  outside the regimen box). At 1280 × 800 confidence and Next sit on the first screen, clear of
  the Print button (a browser check).
- **First dose, one line:** "Next dose 30 Oct 18:52 (was due 08:00) · then 18:52 and 06:52 daily ·
  level by then 6.7 mg/L · change". "change" (`k83`) opens the date and 24-hour time and puts the
  cursor in the date; `k82` still updates only the readouts and the curve.
- **First-day AUC₂₄ only when it leaves 400–600** (`firstDayAucHTML`), as a caution with "steady
  state unchanged". Within the band, the steady-state AUC already answers. This narrows D20, which
  showed it always; the user accepted it in the mockup.
- **On paper nothing is lost:** the printed first-dose block keeps the offset against the
  schedule, the level by then, the first-day AUC and the sentence on exposure.
- **AUC/MIC only when MIC ≠ 1.** At MIC 1 it repeated the AUC.
- **Goti-HD:** Regimens is closed and placed after Haemodialysis; the guideline comparison line and
  the "Project next doses" row are not drawn. The planned dose rows already try a post-HD dose, and
  the verdict reads them. No number changes.
- **Said once:**
  - the chart's summary paragraph is hidden (kept in the DOM for Copy summary); the canvas's
    accessible name carries it, so a screen reader no longer hears it twice;
  - the "Population estimate only" note is gone (the range, the confidence line and "0 levels" say
    it); its useful sentence, how one or two levels narrow the range, moved to Show the math's Range
    step.
- **Empty sections become one line** (`emptySectionsHTML`), placed where the first one stood:
  "Current regimen needs more maintenance doses to read a schedule. Fit vs measured needs a measured
  level." A section with something to show stays (Models with its model advice, for example).
- **"now" on the time axis** whenever it falls within `PROFILE_REACH_H` (72 h, the reach a planned
  session already had) after the curve's natural end. Before a level the tail used to stop hours
  short of now. A profile reopened days later keeps its shape. The curve and the strip now read one
  clock per redraw, so they cannot disagree about the axis.

**My calls, stated to the user before building:** the projection row is hidden on HD rather than
re-defaulted; the population note's narrowing sentence went to Show the math; print keeps the full
first-dose block. Two "Next" labels now sit one above the other ("Next" for the level advice, "Next
dose"); the user saw this in the mockup and accepted it.

**Not done:** notes chosen by relevance rather than severity; Regimens closed for non-HD answers;
one "Try a regimen" in place of three trial tools. These were the critique's other findings, and
the user left them out.

**Rule 9:**
- 38.3 and 38.5 now read the schedule offset, the first-day AUC and "exposure unchanged" from the
  printed block, where they still are; 38.5 also checks that an out-of-band first-day AUC is said on
  screen.
- The arrival test's call-shape match now includes the shared clock (`arrive, nowH`).
- The refusal guard's 600-character window was kept: the new lines were moved above it.

**Final review** (a fresh reviewer, on every gate plus its own probes at 1440, 1280 and 375 px):
no Critical or Important finding in the change. Fixed, each with a test that failed first (40.1,
40.2, browser flows):
1. **The first-day AUC was judged on the raw number but shown rounded:** 399.7 read "400, below
   400–600". It is now judged on the number shown, as D21 made the rule, on screen and in print.
2. **The first-day caution was not announced** when a time edit moved it out of the band. Its slot
   is now a live region that stays in the page, empty, until it has something to say.
3. **"change" had no subject for a screen reader.** Its name is now "Change the first dose time"
   (or "next dose").
4. **Three browser checks did not pin their claims.** The "now on the axis" check passed before about
   06:00 even without the change; it now runs on a fixed clock (today 23:00), and a probe confirms it
   fails on v3.10.0. "One line" now asserts one paragraph; a new check covers a k82 edit's first-day
   slot and "change" closing the editor.

**Deferred minors** (recorded, not fixed):
- A window resize or theme change re-renders the whole result. That closes an open first-dose editor
  and drops a half-typed time, though the committed time survives. The full re-render predates this
  release.
- Projected doses are spaced in absolute hours, so across a daylight-saving change they drift an hour
  from the first-dose line's wall-clock times. This dates from v3.9.0.

**Raised by the reviewer, folded in at the user's choice:** on Goti-HD the Models section said
"Suggested: Standard adult — Buelga 2005 (1-comp) is appropriate. (You are using Goti 2018.)". This
predated the release.
- **Cause:** `getModelRecommendation` was never told the patient is on dialysis. For the same
  reason, an obese HD patient was told to consider Hughes, and the one-level Cunio note called Buelga
  "often the more reliable choice".
- **Fix:** it now takes `onHD` (Goti-HD selected, or sessions logged). On dialysis it recommends
  Goti-HD ("the only model here that carries dialysis"), its banner suggests no other model, and the
  Cunio note keeps the identifiability point without the switch.
- **Off dialysis nothing changes.** The fix is advice only, never a dose; the function's return
  shape is unchanged, so engine parity stays at 0.
- **Tests:** SUITE 40.9, and a browser check that failed on the branch before the fix with the
  exact text above.

**Tests and gates:**
- phase2d **413/413** (SUITE 40: the one line and "change", the first-day AUC rule and the
  printed block, the answer order and AUC/MIC, k82/k83, the HD layout, said-once, the empty-section
  line, "now" on the axis, the HD model advice);
- browser flows **77/77** (the order measured on screen, one sentence with its controls closed,
  "change" focusing the date and closing again, the first-day slot after an edit, no AUC/MIC or
  visible summary, confidence and Next on the first screen at 1280 × 800, the HD layout typed in on
  a phone with its model advice, the empty-section line and "now" on a fixed clock before a level);
- rendered contrast: the new text 5.0–8.1:1, light and dark;
- engine parity 0 differences against v3.10.0; phase3 21/21; phase4 49/49; the comprehensive suite
  unchanged from v3.10.0.

## D23 — IV vancomycin for patients on peritoneal dialysis, dosed by level (2026-11-09, v3.12.0)

**Asked.** The user doses IV vancomycin for patients on PD from a pharmacy workstation and wanted a PD
module: "guidance and tool for what dose to give, when to redose, when to obtain levels, contingent on
PD schedule". IV, not IP. Not Bayesian; "dosing by levels is fine".

**Researched first.** The private report `…/Vancomycin /reports/Vancomycin peritoneal dialysis
dosing.md` (outside this repo) read the guidelines, the PK, the outcome cohorts and 15 public
institutional protocols.
- **Guidelines:** ISPD 2022 gives no IV vancomycin dose and drops ISPD 2016's "keep levels above
  15 mg/L" (2C).
- **Models:** the one adult PD population model (Hartinger 2023) is CAPD-only, intraperitoneal,
  single-centre and unvalidated. No APD model exists, no vendor documents one, and every public AUC
  programme routes PD to level-based dosing.
- **Kinetics:** on APD after IV dosing the half-life is 11.6 h on the cycler and 62.8 h off it
  (Manley 2001). Residual kidney function can carry 39–84% of clearance (Lam 2020).
- **Level timing:** a level drawn in the first day after a dose falls faster than later
  (Montañés-Pauls 2012). A level drawn on the cycler reads low (Lam 2020).

**Designed with the user** (spec `docs/superpowers/specs/2026-11-08-pd-iv-dosing-design.md`, plan
`docs/superpowers/plans/2026-11-08-pd-iv-dosing.md`):
- **The redose:** sized by where it puts the next level the pharmacist will draw, inside the goal they
  choose. The target-peak calculation, V × (peak − level now), is shown alongside, never as the answer.
  The user's own institution redoses to a target peak; a real case they brought showed a target-peak
  dose overshooting an SSTI goal at the next draw. That case is kept out of the repo; tests use
  fictional data.
- **The goal:** chosen per patient, from the presets 10–15 and 15–20 (Rybak 2009) or a custom range.
  No goal, no answer.
- **The decline:** measured from the patient's own levels, interval by interval, and shown as a range
  with the reason. The user's case could not be fitted by one half-life and one volume (a level within
  a day of a redose fell faster), so the tool never presents a single rate as certain.
- **PD stopped** (catheter out): in scope, the user's answer in the builder check. Drug from before the
  first IV dose means the tool asks for a level first.

**Built** (a fifth Trough-module mode, "Peritoneal dialysis"):
- **Engine** (pure, Node-tested):
  - `pdSessions` / `pdNominalSessions`: wall-clock cycler nights, held nights, nothing after PD stops.
  - `pdIntervals`: k per interval by bisection on the existing `predictConc1comp`, with V = 0.70
    (Bauer) or 0.90 L/kg (Matzke group III) × the load weight. Flags: early (< 24 h after a dose, a
    PREFERENCE), on-cycler, held-night, before-stop, prior-drug, unexplained-high/low.
  - `pdAnswer`:
    - refusals (HD, IP as well, no weight, no or bad goal, a level inside an infusion);
    - the load: 20 mg/kg, institutional (Northwestern 2026), capped at Rec 11's 3,000 mg or a lower
      local maximum;
    - the first level: the AM labs nearest 48 h, earlier with residual urine ≥ 100 mL/day;
    - the rows per 250 mg to `DOSE_MAX_PER_DOSE_MG`;
    - the pick: closest to the goal's middle, ties smaller; "closest, flagged" when out of reach;
    - above goal: no dose until the projection reaches the top;
    - the published APD/CAPD context, which never enters a row;
    - a draw on the cycler is flagged, and the verdict defers to it.
- **UI:**
  - The mode's own section. The PK model and trough target are hidden.
  - Course-table rows.
  - Local settings kept in the browser only (maximum single dose, target peak, AM-labs time).
  - The verdict by state, an SVG chart (levels, projected range, goal, cycler nights; CSS tokens),
    the options, the decline in words, and Copy summary.
  - Print through the existing Trough path.
- **AUC Precision:**
  - A "Patient on peritoneal dialysis" box refuses before anything is fitted, with a link to the mode.
  - The severe-renal advisory no longer sends PD to Goti.
  - Profiles carry the PD fields, and a PD profile ticks the box.

**Rulings** (from the plan ledger):
- "PD stopped" is a stop time on the schedule, not a fourth modality.
- Drug before the first dose with no level is guidance ("draw a level first"), not a refusal.
- With a level but no measured decline, a level below the goal gets a provisional dose that brings the
  peak to the goal's top.
- SUITE 19's clock-only test names the two recurring times of day (the cycler start and the AM-labs
  time) and proves that they become instants only calendar day by calendar day.

**Declined:**
- Intraperitoneal dosing.
- AUC or Bayesian output for PD.
- Hartinger 2023 as a prior (its typical V2 contradicts its own equation; no external validation).
- A dose uplift for residual function (ISPD 2016 and 2022 give none for vancomycin).

**Final review** (a fresh reviewer, all gates re-run plus its own probes): no flaw in the core
arithmetic, but two Critical paths would show a misleading answer. Fixed in one pass, each with a test
that failed first (41.16–41.27):
- **Critical:**
  - A dose started at the same minute as the last level was left out of the projection, so the tool
    recommended a second dose on top of it.
  - Above the goal, the expected level was quoted for a different morning from the one the draw was set
    for. The draw is now the first AM labs at which the projection reaches the goal's top, and every
    number is for that morning.
- **Important, and Minors re-graded by effect:**
  - The provisional path decided on NaN (k = 0). It now uses the search floor, and it floors to the step
    so it cannot pass the goal's top.
  - Two levels minutes apart counted as a decline. Intervals under 12 h are not used (PREFERENCE).
  - A give-at time in the past was accepted; it is now never before now.
  - The target-peak row offered 250 mg above the target.
  - A local maximum under 250 mg left a blank result.
  - A first level could be a time already past.
  - The closest pick ignored giving nothing.
  - An interval across the PD stop was unflagged; it is now `spans-stop`.
  - The heading asked for a level already drawn.
  - Print and Copy summary missed the schedule, the give-at time and the cycler caution. A "Schedule and
    course" section now carries them.
- **Pinned by new tests:** the before-stop caution, the held-night-ahead caution, and AM labs across
  DST were right but untested.
- **Standing rulings:** the 20 mg/kg load, the 24 h early cut-off and the 100 mL/day threshold stay
  as labelled institutional or preference values. Flagged intervals stay in the range with their flag.
  Ticking the PD box marks an earlier AUC result stale only at the next run (like the CrCl override).

**Not clinically validated.** The numbers follow from the patient's levels and stated sources; the tool
has not been validated against PD outcomes.

**Tests and gates:**
- phase2d **440/440** (SUITE 41: sessions, intervals and flags, prior drug, DST, the load, refusals,
  the range, the recommendation branches, the target-peak row, the context, the mode's wiring, the
  rendered answer and chart, the AUC refusal and profiles);
- browser flows **84/84** (the fictional CCPD patient typed in on a fixed clock: the answer, the early
  flag, the marked option, the cycler bands, the weight caution, print, goal 15–20, the IP refusal,
  AUC Precision's refusal and link, 375 px);
- engine parity 0 against v3.11.0; phase3 21/21; phase4 49/49; the comprehensive suite unchanged;
- rendered contrast of the new text 5.0–13.9:1, light and dark.

## Known gaps

- **Three near-duplicate dose-explorer tables** remain in the Trough-Based module
  (`index.html` ~5050, ~5389, ~5621), each `[8,12,24] × 9 doses`, classified on
  `troughMin`/`troughMax` — the trough band the Bayesian path deliberately abandoned as "a
  covert interval selector". They should collapse into one component consumed by both
  modules, banded on AUC. Not done in v3; it is a refactor, not a fix.
- **Finite-horizon exposure** is not offered. DoseMeRx's "over N days" view is arguably more
  relevant than steady state for the next 48 h in a patient whose renal function is moving.
- **Model-suitability advice** is not surfaced. The vendor guidance worth mirroring, with
  attribution: 1-comp for stable renal function and few or trough-only levels; 2-comp for
  unstable patients with ≥2 levels at different times, explicitly naming amputees, fluid
  overload, sepsis and vasopressors.

## D24 — The workstation: inputs beside the answer, local Enter, what bears on the dose in view (2026-11-10, v3.13.0)

**Asked.** `/impeccable` critique of the whole calculator (snapshot
`.impeccable/critique/2026-11-10T04-10-27Z__index-html.md`, 24/40). The user chose to fix all four
areas: workstation layout; Enter and regimen trials; what bears on the dose; the input panel and
leftovers. Two rulings came with it:
- **Model choice:** "You choose, mismatch flagged". The model is never switched for the clinician.
- **PD draw time:** "not too much attention to cycler ending for levels".

**Presentation only.** Engine parity against v3.12.0 (`3997992`): 225 calls, 0 differences. The one
engine-side change is in the PD mode, which parity does not cover. It is the user's ruling, and
SUITE 41 records it.

**Built.**
- **Workstation layout.** From 1001 px the input column sticks under the header, scrolls on its own and
  pins Calculate or Run at its foot. Its children never shrink: a fixed-height flex column collapsed the
  mode bar to nothing until `flex-shrink: 0`, a defect found by the browser flows, not by eye. A run moves
  the window only when the answer's top is off screen; it used to glide to the top for about a second.
- **Print** is "Print or save as PDF" among each answer's actions: Trough, PD and AUC. The floating pill
  covered "Show the math" and "Copy summary" at 1280 × 800.
- **The mode bar** wraps whole labels instead of breaking "Steady-state trough" over two lines.
- **Enter.** The global handler skips results and profiles. A field in a `[data-enter-scope]` presses
  its `[data-enter-default]`: Preview in Explore, Predict in "Try another regimen", Save for a profile.
  Before, Enter in a result field rebuilt the result, closing the section and losing the trial, and
  Enter in the profile name ran the calculation. The per-field `k58` is gone, so Predict runs once.
- **The Regimens pick** opens Explore and is announced. The picked cell takes the paper step, the word
  "trying" and `aria-pressed`. The old blue outline looked like the Recommended border.
- **The model.**
  - `markSuggestedModel` marks the suggested tile once weight and height are known.
  - `modelMismatchText` gives one line in the confidence slot and leads the Models gist, for population
    mismatches only: class-3 obesity off Hughes, or Hughes below BMI 40.
  - A level count or ICU suggesting Goti is not a mismatch. Dialysis keeps its own handling (D16).
- **Notes.** A note over `NOTE_CLAMP_CHARS` (300 characters) shows three lines and "Read the rest:
  <word>". The number is a preference (rule 8); print shows every note whole.
- **Regimens** opens closed, with the gist "N within 400–600 · recommended X". It was 745 px and about
  90 numbers open. The weight-based guideline regimen moved into Show the math, so the first screen no
  longer carries a third regimen.
- **The input column.**
  - Order: mode, patient, creatinine, course, target, then profiles, the same in both modules. AUC
    Precision's model now follows the patient it is chosen for.
  - Profiles sit at the foot. Between the patient and the creatinine they cost five Tab stops; at the
    top they pushed the patient below the fold.
  - The PD mode hides amputation, creatinine and the loading dose (`.not-pd`). A ticked HD box stays in
    view, because the refusal it causes must be undoable.
- **One time grammar.** The seven Trough datetime-local fields are now each a date and a 24-hour time
  with a read-back ("9 Nov 19:30"). `dtPairValue` composes them into the hidden input that keeps the old
  id, so `elapsedHours` reads what it always read; SUITE 19 is re-pointed, not loosened. Date inputs take
  the field style everywhere: the PD stop and give-at dates had shown the browser's white box since
  v3.12.0.
- **Clear all fields** is a text action at the top of each column, with Undo (`clearWithUndo`). It
  restores every field, row and toggle; the browser flows prove the restored AUC form gives the same
  answer.
- **No native `confirm()` remains.**
  - Clearing the comparison and deleting a profile offer Undo.
  - Saving with a stale fit saves without the fit and says so.
  - An empty profile is refused inline.
  - Rows added by hand take the focus.
- **Legibility.**
  - The dose and its unit never part ("Give 500 mg").
  - The PD chart is drawn at its shown width, so its 12 px text is 12 px on screen (it was 8–9 px).
  - Regimens trough figures are at 4.8:1 or better.
  - Blocked cells say "over limit" instead of fading to 2.2:1.
  - No 1–3 px radii and no 11 px text remain.
- **The PD draw (the user's ruling).**
  - The next draw reads "with AM labs" and no more.
  - The "Draw after the cycler" caution and the summary's cycler wording are gone.
  - `drawOnCycler` is still computed.
  - A level drawn on the cycler keeps its flag in "The decline".
  - This reverses a v3.12.0 choice.

**Rulings made in the build.**
- **Profiles at the foot, not the top:** the first build put them at the top, which pushed the patient
  below the fold at 1280 × 800. If wrong, it costs a move of one block.
- **Clearing the Trough form** first kept its old reach (every number field in both modules). The final
  review showed why that was wrong (below), so each module now clears and restores its own column.
- **The model mismatch** is said for population mismatches only, so two levels on Buelga is not called
  a mismatch. If wrong, it adds a line to more verdicts.

**Final review** (a fresh reviewer, 2026-11-10). One Critical, three Important, four Minor. Every
Critical and Important fix began with a test that failed first.
- **Critical: Undo after a profile load** restored patient A's fields while patient B's CrCl override
  stayed live behind an unticked box. The answer changed from 1 g q12h to 750 mg q24h.
  - Undo now re-derives the override, the weight basis and the amputation from the restored fields.
  - A profile load ends the Undo.
- **Important:**
  - A Trough Undo restored the AUC rows without their counters, so the next row had duplicate ids and the
    fit refused. Each module now snapshots its own column.
  - Serial SCr values (no ids) were lost. Row fields are now kept by position.
  - An alarm note's HOLD instruction was hidden behind "Read the rest". Alarms are never clamped.
- **Found by the review, already live in v3.12.0:** Clear left the CrCl override ticked, with its value
  box blanked, while every model kept the old value. The next patient got CrCl 30. Clearing now unticks
  it. This is the one behaviour fix in this release; it changes no calculation, only what Clear clears.
- **Minors, all fixed:**
  - After back or forward, the hidden instant is re-composed on `pageshow`.
  - A custom intended regimen shows after an AUC Undo.
  - The suggested tile follows ICU, levels and sessions.
  - A BMI just under 40 never reads "40.0".
  - Enter in the PRN fields calculates the PRN dose.
  - The `pageshow` and BMI-edge fixes were tested after the fix, not before.
- **Left as it was:** Clear does not untick amputation. That box stays visible, so nothing is hidden.

**Verified.**
- Unit suites: phase2d 458/458, phase3 21/21, phase4 49/49.
- Engine parity: 0 differences.
- Browser flows: 103/103, including 19 new D24 checks driven by real clicks and keys under the CSP.
- `impeccable detect`: 9 findings. The 7 low-contrast ones are dark-theme tokens measured against
  white; the rest are the stripes and em-dash advisories. The radius and 11 px findings are gone.

## D25 — Continue the current regimen: it enters the decision, and a change can never lower attainment (2026-11-13, v3.14.0)

**Reported.** On 1250 mg q12h, a one-level Buelga fit gave CL 4.58 L/h and t½ 9.3 h. That put AUC₂₄ at
546 mg·h/L and the trough at 14.9 mg/L: within 400–600, with 14 of 20 plausible AUCs in range. AUC
Precision recommended 1750 mg q24h at AUC₂₄ 382 instead, with a trough of 6.2 and 7 of 20, and labelled
it "Modestly below target". The user asked for an audit of the selection logic, a ranking that puts
target attainment and minimal change first, and a guarantee: never recommend lower attainment than the
current regimen unless safety requires it.

**Reproduced** against the shipped engine (scratch probe, not committed). Only a target box of about
400 gives 1750 mg q24h; the default 450 gives 1000 mg q12h (437). Four faults compounded:
- **One target number, symmetric distance.** `bayesDoseOptimizer` minimised |AUC₂₄ − target|. At 400,
  382 is 18 away and 437 is 37, so being below the band cost no more than being inside it.
- **The rounding grace decided band membership.** Half a 250 mg step, meant to keep the flags quiet,
  widened the Tier 2 filter. At CL 4.58 that was ±27 at q24h and ±82 at q8h, so 318–682 counted as
  "in band". Over a CL × target grid, 158 of 1,701 "in-band" answers sat outside 400–600.
- **The current regimen was never a candidate.** Only the steps beside the target were built, so 1250 mg
  q12h was not even evaluated at 400. AUC Precision had no "continue".
- **Uncertainty came after the ranking.** The 20-dot count was drawn for display only.
- **Not the cause:** the q24h preference. It only breaks exact ties; 1750 mg q24h won on distance.

**Scale.** Over in-range, safe current regimens (Buelga, 1–3 levels, CL 1.5–9 L/h, targets 400–600;
3,861 decisions):
- 31.2% recommended fewer in-range dots than continuing;
- 153 recommended an AUC below 400.

**The pasted guardrail was not enough.** `continue if inTarget and P_cur ≥ P_best` with attainment-first
ranking moves the reported case to 750 mg q8h: 15/20 against 14/20, with a trough of 15.6. One dot in
twenty is inside the estimate's resolution, and it costs an extra dose a day.

**The user's rulings (2026-11-13).**
- **Margin:** 2 of 20, `CONTINUE_MARGIN_DOTS`. It is a preference (rule 8).
- **First regimen:** the target box decides, inside a strict band.
- **Confidence rating:** does not gate continue versus change. *[Amended 2026-11-15: replaced by the user's
  ruling 3 of 2026-11-14. Low or Very low confidence now keeps an in-range, safe current regimen. See D26.]*

**Built.**
- **`evalRegimen`.** One regimen at steady state: exposure, trough, peak, hard rejects and flags. It is
  lifted unchanged out of `bayesDoseOptimizer` (parity 0 after the move alone) so the current regimen
  and every candidate are judged by one implementation (rule 2).
- **The strict band.** In `rankRegimenCandidates`, band membership is now exactly 400–600. The grace
  stays for flags only. The 158 out-of-band answers fall to 0.
- **`regimenDecision`.** Called by all three fit paths, it does three things in order:
  1. **Reads the current regimen** (`currentRegimenOf`), judged as a candidate with its charted infusion.
  2. **Continues** when that regimen is in 400–600 at the point estimate, is safe (no hard reject, trough
     below 20), and no admissible regimen beats it by 2 or more dots. *[Amended 2026-11-15 (D26, D-a): a
     dose-ceiling breach is no longer a hard reject for the current regimen. It is not recommendable, not
     unsafe.]*
  3. **Otherwise changes,** choosing from the whole admissible lattice (250 mg steps to 2 g, q8–48h):
     - set aside danger troughs while a safe option exists;
     - keep in-range AUCs while any exists;
     - require more dots than the current regimen, or the full margin when leaving an in-range one,
       unless the current regimen is unsafe;
     - among those within the margin of the best: the fewest interval steps from the current regimen,
       then the smallest change in daily dose, then the target box, then the ceiling yields, then
       `INTERVAL_PREFERENCE`.
- **`regimenActionHTML`.** "Continue the current regimen" or "Change from X" sits above the regimen,
  with the reason in 20-dot units below it. When the target box alone would choose otherwise, the reason
  names that choice. The same text goes into the print report, the screen-reader result and the summary.

**Rulings made in the build** (each with what it costs if wrong):
- **`possible_transition` is not a current regimen.** Detection grants it on one recent interval, so
  0, 7, 19, 22, 39 h reads "Q18H". Only `established`, or the clinician's override, counts. *If wrong:* a
  genuine order change one dose old gets the target-box answer, which is no worse than v3.13.0.
- **A change away from an in-range regimen must deliver the whole margin.** The sweep caught minimal
  change moving 750 mg q8h at 12/20 to 1000 mg q8h at 13/20. *If wrong:* a few edge regimens move one
  step further than the nearest neighbour.
- **Danger troughs are set aside before attainment ranks.** This matches the existing safety floor.
  *If wrong:* a regimen with a trough of 20 or more and more dots is passed over.
- **No current regimen on dialysis, or under the severe-renal hold.** Those answers have their own
  rules (D16, the hold). *If wrong:* nothing; their answers are not q-interval regimens.
- **A current regimen counts before any level.** Read from the prior, the never-worse rule still holds.
  *[Amended 2026-11-15 (D26, D-b, R17): it must have at least one given dose of the detected maintenance
  amount. Planned rows alone, or a given load before planned maintenance, are a start.]*
  *If wrong:* a patient on an in-range empiric regimen is told to continue and draw a level, instead of
  being moved toward the target box.
- **A safe out-of-range regimen with nothing better is continued with a warning.** An unsafe one with
  nothing admissible falls back to the refusal. *If wrong:* the warning is the only signal. *[Amended
  2026-11-15 (D26, R12): "nothing better" counted dots only, so at high clearance, where every regimen has
  0 of 20, 1 g q12h at AUC₂₄ 133 was continued at High confidence while 1.5 g q8h gave 299. An
  out-of-range regimen now changes to the admissible regimen nearest the band when that is nearer by more
  than half a 250 mg step. Only a genuine exposure tie continues.]*

**Measured after**, on the same grid as the Scale figures:
- Fewer in-range dots than continuing: 31.2% → **0**.
- Answers below 400: 153 → **0**.
- 51.5% continue. Changes from an in-range regimen sit at its edges (400–449 and 550–600); 149 of 214
  keep the interval.
- First regimens: 9.3% of answers change, from the strict band alone.
- Comprehensive scenario 6 dose attainment: unchanged at 75.2%.
- Engine parity against v3.13.0: 0 differences. Its 225 calls never reach a target-edge case or a
  current regimen, so the change is measured by the sweeps above and SUITE 43.

**Verified.**
- phase2d 478/478, including SUITE 43 (20 tests, each seen failing first); phase3 21/21; phase4 49/49.
- Comprehensive: scenarios 3 and 4 still fail by design.
- Browser flows 107/107: four new D25 checks under the CSP (continue at target 400; the screen-reader
  result; the print report; a below-range q24h that changes).

**The independent review (2026-11-13, a fresh reviewer on the strongest model).** Fixed, each test
seen failing first (SUITE 43.9, 43.10, 43.14–43.19):
- **The cap-bound alarm was lost** when a current regimen was continued or changed at high clearance.
  It was down to a caution. `capBoundFlag` now carries the alarm whatever the answer.
- **A safety change could name the current regimen,** differing only in infusion time (trough 20.05
  against 19.78). The current regimen's lattice twin is no longer a candidate.
- **Alternating doses continued their mean** ("1.125 g q12h"). They are no longer a current regimen.
- **A continued q72h (override) or q4h** fell back to q6h in Explore's selects. `regimenIntervalChoices`
  adds the interval.
- **A safety change still at a trough of 20 or more** now says so in its reason.
- **The Copy summary** says "Change from X to Y".
- **An uncomputable (NaN) trough** counted as safe; it now makes the regimen unjudgeable.
- **Two tests could not fail on what they named:** 43.10's dialysis gate and 43.9's two-compartment
  check. Both are tightened.
- **Ruled, not changed:** the override with a single charted dose is not a current regimen. That dose
  may be the load. The comment now says so.
- **Declined to judge (policy, for the user):**
  - continuing a 15–20 trough when a lower one exists;
  - deciding from the 0-level dots;
  - nearest-interval-first reaching q8h;
  - 19.9 counting as safe;
  - HD sessions logged under a non-HD model.

**Review focus (not covered by a test).**
- The 20 dots read the model's simulated width for its level count. A poor fit does not widen them; the
  confidence rating and the redraw advice carry that.
- A rising SCr or AKI is not read by the decision; the AKI note still shows.
- With a current regimen, the target box only breaks ties within the margin. The reason line names
  what it alone would give.

## D26 — The 2026-11-13 review's fixes: a hold at 20 mg/L, one set of ceilings, low confidence keeps an in-range regimen, profiles that cannot mix two patients (2026-11-15, v3.14.0)

**Asked.** v3.14.0 (D25) was held for a whole-calculator review on 2026-11-13 by four fresh reviewers. The
reports are in `docs/review/2026-11-13/`: engine, code, models and UI. Their finding numbers overlap, so
this record names the report: "engine C1", "code C1", "UI I2", "models I4". The plan is
`docs/superpowers/plans/2026-11-14-review-fixes-and-dialysis.md`, Release 1. This release is D25 and D26
together. The engine moves.

**The user's rulings (2026-11-13/14) that bind it.**
1. **Hold threshold:** 20 mg/L (`TROUGH_HIGH_MGL`). A fitted pre-dose concentration at or above it means
   "Hold".
2. **Trough module limits** are AUC Precision's: 2 g a dose, 4.5 g a day, AUC₂₄ 700, the
   augmented-clearance caution, and no empiric maintenance regimen at CrCl under 10 without a level.
3. **Low or Very low confidence protects an in-range, safe current regimen:** it is continued and the
   answer says to draw a level. Safety changes and changes from an out-of-range regimen still happen. This
   replaces D25's ruling that confidence does not gate the decision.
4. **Severe-renal advisory** (the plan's ruling 8): the guideline loading dose (Rybak 2020 Rec 11), then
   dose by measured level, with no stated interval.
5. **Earlier rulings stand:** a continue margin of 2 of 20 (`CONTINUE_MARGIN_DOTS`), and a first regimen
   from the target box inside a strict 400–600 band.

### What was fixed, and the tests that pin it

New unit tests are SUITE 44 in `phase2d_validation.cjs` (59 tests; 70 after the final review's fixes; 76 after wave 2). New browser checks are the `D26:`
checks in `docs/audit/browser-flows.cjs` (44 checks; 53 after the final review's fixes; 54 after wave 2, under the production CSP). Every fix began with a
test seen failing; the RED and GREEN output was kept in the release's working notes (not in this repository).

- **Code C1: saving a profile un-marked a stale result** (Task 1). `saveCurrentProfile` no longer assigns
  `bState.result` or `resultFingerprint`. "Saved without the fit" comes from `snapshot.dirty`. The
  `clearUndo()` call now follows the empty-label check, which also fixes code M17 (a refused save threw
  away a pending Undo).
  - Pinned by 44.1 and "D26: saving while stale keeps the stale mark".
- **Engine C1: a supratherapeutic patient was given a time for the next dose** (Task 2, ruling 1). The
  48 mg/L case read "First dose … level by then 43.3 mg/L", with no hold.
  - `firstDosePlan` now returns `hold`, `resumeH` and `holdNoTime`. The search runs from the unconstrained
    first-dose time in 0.25 h steps for up to 14 days (`HOLD_SEARCH_STEP_H`, `HOLD_SEARCH_MAX_H`, commented
    as search mechanics, not clinical constants).
  - The answer leads with "Hold: next dose not before <time>". With no time in 14 days it reads "recheck a
    level", draws no projection and gives no first-day AUC.
  - A chosen time is honoured, and is still a hold while it is at or above 20.
  - A planned dose at or above 20 is the dose held, and the resume time is searched on the fit without it
    (R5).
  - Copy summary, the announcement and print lead with the hold (engine E3).
  - The Trough level and two-level modes hold too. `troughHold` times the re-dose from the level itself
    through the one decay solver, `timeToDecayTo`.
  - Pinned by 44.2–44.5d, "D26: a 48 mg/L level gives Hold" (four checks), "D26: under a hold the
    projection is drawn with its note and key", and "D26: Trough level mode holds".
- **Engine C2: the Trough module recommended doses AUC Precision hard-rejects** (Task 3, ruling 2). The
  25 M at SCr 0.5 was given 2.5 g q8h (7.5 g a day).
  - `findOptimalDose` builds candidates from 250 mg to `DOSE_MAX_PER_DOSE_MG` and judges each through
    `evalRegimen(…, null)`, so the hard rejects have one implementation.
  - When nothing admissible lands in 400–600 the answer is a refusal, "No regimen recommended". It names
    every interval from q6h to q48h that works, with its regimen (R7). The cap-bound alarm is used only when
    none works (R8).
  - A current regimen over a limit leads with "Current regimen breaches a hard limit" at alarm tier,
    whatever the assessment says.
  - Explorer rows over a ceiling are marked `is-over`.
  - The two-level and random-level modes render the same refusal.
  - Pinned by 44.6–44.8g, "D26: Trough refuses 7.5 g a day", "D26: Trough shows the augmented-clearance
    caution", "D26: Trough random level renders the refusal with the cap-bound alarm", and the three
    "D26 review" checks (over-ceiling explorer row, a q24h refusal naming the intervals that work, a gap
    refusal).
- **Engine I1: severe renal impairment** (Task 3, ruling 2). At CrCl under 10 with no level the Trough
  module shows "No empiric maintenance regimen" with the severe-renal alarm note. This holds in initial mode
  and in steady-state mode with no level. The advisory now has one source, `severeRenalNote` and
  `SEVERE_RENAL`, which both modules read.
  - Pinned by 44.8 and "D26: Trough withholds at CrCl 6.5".
- **Models I4 and engine M5: the severe-renal advisory's numbers had no source** (Task 4, ruling 4). The
  advisory said "15–20 mg/kg, max 2 g", "24–48 h" and "q24h–q72h".
  - Rybak 2020 Rec 11 (B-II, printed p. 10) gives actual body weight and a maximum of 3,000 mg, and no
    mg/kg. Only that is shown: "actual body weight, at most 3 g" (from `HD_LOADING_MAX_MG` through
    `fmtDose`), then "draw a level … later doses follow measured levels, not a schedule".
  - The Trough copy never mentions the Bayesian fit.
  - The print line reads `SEVERE_RENAL.follow`.
  - `VERY_LOW_CRCL_THRESHOLD` (10) is not in Rybak 2020. The value is unchanged; a comment records its
    provenance as open.
  - Pinned by 44.9 and "D26 Task 4: the Trough severe-renal refusal names Rybak 2020 Rec 11".
- **Added Task 4b (R10): the same defect class, found by the Task 4 review.**
  - The Trough loading dose (`calcLoadingDose`) had no 3,000 mg cap, so a 130 kg patient was offered
    3.25 g beside an advisory saying "at most 3 g". It is now capped at `HD_LOADING_MAX_MG`, and the capped
    dose is modelled as given. The card says "Capped at the Rybak 2020 Rec 11 maximum of 3 g".
  - `arcAdviceListHTML` lost "q6h–q8h", "25–30 mg/kg, max 3 g" and "within 24–48 h". None had a paper
    behind it, and the 25–30 mg/kg traced only to a superseded institutional protocol.
  - The severe-renal note now says "Rybak 2020 sets no loading dose by renal function, and none for CrCl
    under 10 mL/min without dialysis" (R11).
  - Task 12a: the HD empiric table's caption wrote the maximum by hand ("at most 3,000 mg (Rec 11)"). It
    now reads `fmtDose(HD_LOADING_MAX_MG)`.
  - Pinned by 44.9a–44.9d and "D26: the Trough loading dose is capped at 3 g".
- **Engine I3: a level dated in the future was fitted** (Task 5). `runBayesian` refuses any level later
  than the analysis by more than one minute. The refusal names its row ("Level row 1: dated …, after the
  time of this analysis"). Planned dose rows are still allowed.
  - Pinned by 44.10, "D26: a level dated 30 h ahead is refused", and "D26: the same level dated in the past
    is fitted".
- **Engine I2, UI I3 and engine M1: the Next line contradicted the fit** (Task 6). Every one-level Buelga
  or Hughes fit read "a further level would add little", even beside a fit marked Low.
  - `nextLevelValue(…, fit)` takes the fit's state from `nextLevelFit(r, conf)`. A conflicted fit (Low or
    Very low, a level missed by 2 SD or more, or a second MAP solution) gives "A further level is
    recommended" and never reaches the precision branch.
  - Any cap-bound answer, whether continue, change or start, gives "Confirm the clearance with a level",
    worded for each (Task 6 and 6b reviews).
  - The Low line names the reason that set the rating (`confidenceLead`). Model disagreement names both
    AUCs. "This dose was generated from a fit the tool itself does not trust" is gone.
  - The Fit-vs-measured and Models panels point to the Next line and add no sentence of their own.
  - Pinned by 44.11–44.14b and 44.14f, with the coherence predicate `incoherent44` and its browser twin.
    The browser checks are "D26: the 76 M on Buelga never says both …", "D26: Low confidence names the
    model disagreement with both AUCs", and "D26 review: a cap-bound continue just under 400 …".
- **Added Task 6b (R12): a Critical D25 defect, found by the Task 6 review.** `regimenDecision` continued
  an out-of-band regimen as "no-better" whenever every admissible candidate had the same dots. At high
  clearance every regimen has 0 of 20: 1 g q12h at CL 15 (AUC₂₄ 133) was continued at High confidence while
  1.5 g q8h gives 299.
  - When the current regimen is out of band and safe, and the dots filter leaves nothing, the regimen whose
    AUC₂₄ is nearest the band (with dots never fewer) is chosen. It must be nearer by more than half a
    250 mg step (`roundingGraceAUC`, now the one helper for that grace).
  - A genuine exposure tie still continues.
  - The why line says "brings AUC₂₄ nearer the band, to 286" or "into the band".
  - Pinned by 44.14c–44.14f and "D26: a 0-of-20 regimen at high clearance is changed, not continued".
- **Engine I6: a two-level steady-state level later than the interval was accepted** (Task 7, R14).
  Volume came out 265 L. Now either level later than the interval plus `TROUGH_TIMING_WINDOW_H` (0.5 h, a
  preference, rule 8, now also the steady-state "observed trough" window) is refused. The message names
  both times and the interval, and says both levels must be drawn before the next dose. The first-dose
  basis still accepts late levels. No volume bound was added (D-d).
  - Pinned by 44.15 and three D26 checks: the refusal, no regimen or volume shown, and the first-dose basis
    accepted.
- **UI I2: "was due" was computed on the new interval** (Task 8, R1, R15, R16). A change from q24h read as
  a missed dose.
  - `dueH` is the last dose plus the interval of the regimen being given (`regimenBeingGiven(rec)`, the
    decision's own reading).
  - The parenthesis prints only when the first dose is now because that time has passed, and names a
    different interval: "(current q24h dose was due 13 Nov 08:00)".
  - "Next dose" against "First dose", and the printed offset, read the same regimen. A start has no
    schedule offset.
  - The default first dose is unchanged, `max(last + new interval, now)` (R1).
  - Pinned by 44.16 and 44.16a. 38.1, 38.3, 38.5 and 44.2 were re-pointed by R1 and R16, with every
    original assertion kept. Browser: "D26: on a change from q24h to q12h …".
- **UI I8 under ruling 3: a Low-confidence fit moved an in-range regimen** (Task 9). The Hughes case
  changed 1.5 g q12h (13 of 20) to 1.25 g (15 of 20) on a fit labelled untrusted.
  - The three fit paths store `decisionArgs`. `finalizeDecision(r, conf)` runs once, after the rating,
    when all of these hold: the answer is an attainment change, the current regimen is in band, and the
    rating is Low or Very low. It then re-decides with `protectInRange` and gives
    `continueReason: 'low-confidence'`.
  - The why line names the regimen set aside and the cause alone ("the models disagree by 32%"), and ends
    "Draw a level.".
  - Every reader reads the finalized answer: verdict, Next, Copy summary, announcement, print, the first
    dose, k82 and Regimens.
  - The confidence comment now states what the rating gates (rule 8).
  - Pinned by 44.17 (real Hughes Low), 44.17a (Goti, model agreement on the current daily dose), 44.18,
    44.19 (below-range, nearer-band, unsafe-trough and Task 2 safety changes still change), 44.20b, 44.22
    (idempotent), and "D26: Low confidence keeps an in-range regimen and asks for a level". 43.5 now also
    decides every case with protection, which strengthens it.
- **Engine M4 and D-b, R17: planned rows were "the current regimen"** (Task 9). `currentRegimenOf` needs
  at least one given dose of the detected maintenance amount from the schedule's opening dose. Planned
  rows alone, or a given load before planned maintenance, are a start.
  - Pinned by 44.20 and 44.20a.
- **Engine Decision 3, D-a: a charted dose above a ceiling** (Task 9). `doseCeilingBreaches` is the one
  check. For the current regimen a breach is *not recommendable*, not unsafe. A continue above a ceiling
  adds a caution naming it. Unsafe stays AUC₂₄ above 700 or a trough of 20 or more.
  - Pinned by 44.21.
- **Engine M2: "no admissible regimen puts more in range" when one did** (Task 9). The line now says the
  better regimens were set aside for a trough of 20 or more (`troughSetAside`).
  - Pinned by 44.21.
- **UI I4: nine of ten printed reports omitted "not clinically validated"** (Task 10). One constant,
  `DISCLAIMER_TEXT`, and one footer writer, `_prFooter`, serve every print path, including the empty
  ones. The two on-screen paragraphs carry the same sentence, pinned equal. The dead `.print-footer` is
  removed.
  - Pinned by 44.23 and six D26 print checks: Trough, AUC, HD, PD, an empty Trough and an empty AUC.
- **Engine I4, I5; code I2, I5, M1, M2: profiles** (Task 11, D-e, R18–R22).
  - `snapshotPatientCore(source)` reads the module on screen. A shared field that is filled in both
    columns with different values refuses the save. The refusal names each field with both values and
    offers one action, "Copy the <this module> values to <other module>" (`k99`), after which the user
    saves again (R19).
  - A save carries the other column's course (AUC doses, levels, SCr rows, HD sessions; or the Trough PD
    form) only when that column's demographics are filled and agree. Otherwise the status line says it
    was left out (R18, R22).
  - `dial` is stored and loaded only with Goti (R21).
  - `validProfile` checks every entry on read. Unreadable entries are kept and written back. Unparseable
    JSON is copied to `ainadara.profiles.v1.bak` (or a timestamped key) before anything is written, and
    the status line says so.
  - A load validates first, then clears both columns, and an empty core value clears its field.
  - `renderProfileList` uses `escHtml` on the label, date and id; the second escaper is gone.
  - Trough Clear resets the weight basis, amputation (engine M3, R20), the HD flag and the whole PD form
    (R22).
  - Pinned by 44.24–44.26c, with a fixture of profiles saved by v3.13.0 and before the core
    (`docs/audit/profile-fixtures-v3.13.0.json`), plus ten D26 browser checks: mixed patient, load clears
    the Trough column, both values and the copy action, delete one of three, dialysis profile, older
    profiles, `.bak`, Clear resets basis and amputation, the Trough-only HD profile, and the PD form.
- **Added Task 11b (R23): Clear blanked the PD local settings.** The next setting change then saved the
  blanks over the stored maximum dose, which removed the cap silently.
  - `resetForm` skips `pd-set-*`.
  - `savePdLocalSettings` never writes a blank or invalid value over a stored one, refills the field, and
    says why (`#pd-set-status`).
  - Pinned by 44.26d and "D26: Clear keeps the PD local settings".

**Not in this release (the plan places them):**
- In Release 2: code I1 (resize rebuilds the result), I3, I4, I6 and I7; models I1–I3; UI I1, I5, I6, I7
  and the UI minors; the rest of the code minors.
- In Release 3: engine I7 (CRRT and SLED).
- Engine M3 is partly done: Clear now resets the weight basis and amputation, but not "steady state: No"
  or the two-level basis. Those toggles are visible, and the decision is still open (engine Decision 7).

### Defaults taken in Release 1, each with what it costs if wrong

- **D-a.** A charted dose above 2 g, or above 4.5 g a day, is not recommendable but not unsafe. It does not
  by itself force a change. *If wrong:* a patient on 2.25 g q48h in range is continued with a caution
  instead of moved below the ceiling. At high clearance, an over-ceiling regimen below the band with
  nothing nearer is now continued as `no-better`, where before it changed for "safety".
- **D-b.** A schedule with no dose given is not a current regimen. R17 tightened this to a given
  maintenance dose. *If wrong:* an ordered but unstarted regimen gets "start" wording and the target box.
- **D-c.** The Trough module's CrCl is not capped at 150. No source for such a cap exists on its clearance
  equations; the ceilings and the augmented-clearance caution carry the safety. *If wrong:* the Trough
  readout shows a CrCl of 303 beside AUC Precision's 150. Both answers are now inside the same ceilings.
- **D-d.** A two-level volume gets no plausibility bound, because no sourced number exists. The interval
  guard is the fix. *If wrong:* an implausible volume from on-time levels is shown without comment.
- **D-e.** A profile save is refused when the two modules hold different values for a shared patient
  field. MIC counts, and so does a newly typed SCr in one column. *If wrong:* a same-patient follow-up
  needs one extra click (R19's copy action).
- **D-h.** The Trough module's own AKI check (`checkAKI`, code M4) is left as it is: it has no draw times to
  apply KDIGO's windows to. This is recorded as a known gap. *If wrong:* the Trough AKI banner can fire on a
  rise spread over weeks.

### Controller rulings R1–R24, each with what it costs if wrong

- **R1.** "Was due" moves to the current regimen's interval. The default first dose stays at
  `max(last + new interval, now)`. *If wrong:* on an interval change the default first dose stays keyed to
  the new interval, a one-line change.
- **R2.** 44.17/44.18 may pass a constructed rating into `finalizeDecision`. A browser check still drives a
  real Low fit. *If wrong:* that unit test is less end to end (44.17 uses a real Low fit in the end).
- **R3.** Implementers and reviewers ran on the strong model for clinical tasks. *If wrong:* tokens.
- **R4.** One subagent at a time. *If wrong:* time.
- **R5.** A planned dose at a fitted 20 mg/L or more is the dose held. The resume time is searched without
  it. *If wrong:* one rework of the planned-dose head line.
- **R6.** When the first planned dose is below 20, the hold is still judged at the new regimen's start,
  with the planned rows counted. *If wrong:* none found; it keeps the existing hold path.
- **R7.** A Trough refusal at the chosen interval names the intervals q6h–q48h that reach 400–600 within
  the ceilings. The specialist wording is kept only when none does. The initial-mode Next line does not ask
  for a level when nothing has been given. *If wrong:* extra text in the refusal.
- **R8.** With no working interval, initial mode keeps `capBoundFlag`'s "Confirm the clearance with a
  level before acting on it". *If wrong:* one sentence reworded.
- **R9.** The severe-renal advisory ships with no mg/kg figure. Rec 10's range is surfaced to the user (the
  open question below). *If wrong:* the pharmacist works out the mg/kg.
- **R10.** Task 4b was added for the uncapped Trough loading dose and the unsourced augmented-clearance
  figures. *If wrong:* one extra task.
- **R11.** "Rybak 2020 gives no mg/kg loading dose for CrCl under 10" over-reached. Rybak's mg/kg loads go
  by patient group (Rec 10, Rec 12), not renal function. The text now reads "sets no loading dose by renal
  function, and none for CrCl under 10 mL/min without dialysis". *If wrong:* one sentence.
- **R12.** Task 6b was added: the exposure tie-break for an out-of-band regimen. *If wrong:* an extra change
  on borderline ties.
- **R13.** Task 6b's tests are numbered 44.14c–e. *If wrong:* none.
- **R14.** "Later than the interval" means later than tau plus the module's trough-timing window (0.5 h).
  *If wrong:* a held-dose level drawn more than 30 min late is refused, and the user re-enters it on the
  first-dose basis.
- **R15.** "Was due" reads the decision's current regimen (`regimenBeingGiven`), not the Tinkerer's
  `bState.curRegimen`. *If wrong:* no "was due" on schedules the decision does not treat as current.
- **R16.** One reading of the current regimen per screen ("Next dose", the offset, "was due"). "Was due"
  prints only when the first dose is now, and names a different current interval. *If wrong:* no due time
  beside a future first dose.
- **R17.** A current regimen needs a given dose of the detected maintenance amount. *If wrong:* a patient
  whose only given dose is the load gets "start" wording.
- **R18.** A Trough save stores the AUC course only when the AUC demographics are filled and agree, and
  says so when it leaves it out. *If wrong:* a course is not saved from Trough when the AUC demographics
  are blank.
- **R19.** The D-e refusal names both values, leads with making them match, and offers one copy action.
  *If wrong:* one extra button.
- **R20.** Trough Clear resets the weight basis and amputation. *If wrong:* the pharmacist re-selects the
  basis after Clear.
- **R21.** `dial` is stored only with Goti, and a stored dial beside another model is ignored on load. *If
  wrong:* none found.
- **R22.** Clear empties the PD form, and an AUC save keeps the PD form only for the same patient. *If
  wrong:* a PD schedule is not saved from AUC when the Trough fields are blank.
- **R23.** Task 11b was added: Clear must not touch the PD local settings, and a blank never overwrites a
  stored one. *If wrong:* one small task.
- **R24.** Task 12 is split. 12a is the docs, the HD caption and the gate. Then come the final review on
  the strongest model, one fix wave, and 12b, the release mechanics; the user runs the production merge.
  *If wrong:* none.

### Engine parity against v3.13.0 (`edc5b53`)

`node docs/audit/engine-parity.cjs --ref edc5b53`: **225 calls, 72 differences.** The script prints the
first 40; the full list was taken with the print limit lifted. Every difference is a deliberate change:
- **`findOptimalDose`, 64 fields in 6 of its 16 calls (Task 3, engine C2, R7).** The ceilings now bind:
  - CL 4.2, V 60, q24h: 2,250 mg (AUC₂₄ 536, over 2 g) → 1,750 mg (417); the flag changes with it.
  - CL 9.7, V 55, q8h: 1,750 mg (5.25 g a day) → 1,500 mg (464).
  - CL 4.2 at q48h (3,500 mg), and CL 9.7 at q24h and q48h (4,000 mg), become cap-bound refusals. Each
    carries `refused`, `capBound`, `highest` (2 g), `tau`, `why`, `reason`, `others` (the intervals that
    work) and `highestAucAny`. The old dose, trough, peak, AUC and flag are gone.
  - CL 0.9, V 85, q8h: 250 mg at AUC₂₄ 833 (over 700) becomes a refusal ("every dose … breaches a hard
    limit"), naming q12h, q24h, q36h and q48h.
- **`calcLoadingDose`, 8 fields in all 4 of its calls (Task 4b).** These are the two additive fields,
  `capped: false` and `uncappedMg`. No dose changed, because the corpus never reaches 3,000 mg; 44.9a is
  the record of the cap.
- **No other function differs.** Tasks 2, 6, 6b, 8 and 9 change `firstDosePlan`, `regimenDecision`,
  `currentRegimenOf`, `finalizeDecision` and `nextLevelValue` with a fit. The parity corpus reaches none of
  them (`nextLevelValue` is called without a fit, which is unchanged). SUITE 44, SUITE 43 and the sweeps
  below are their record.

### Measured

- **Trough ceilings (Task 3).** On a grid of CL 0.3–20 × V 30/50/70/90 × q6–q48h × three infusion times,
  all 4,501 answers that were in band and within the ceilings before are identical. About 11,600 of 16,600
  calls now refuse, mostly extreme clearances, long intervals and lattice gaps. Each refusal names the
  intervals that work.
- **The tie-break (Task 6b).** In a `regimenDecision` differential of 77,760 calls against `066071e`,
  20,814 calls change from continue/no-better to change/attainment, every one to 1.5 g q8h, the highest
  admissible exposure. 920 more differ only in the no-better wording, and nothing else moved. A wider sweep
  found 145,296 changes: 145,287 to 1.5 g q8h and 9 from above the band. None changes against the
  direction of the band, lowers dots, or starts from an in-band or unsafe regimen. 5,499 genuine ties still
  continue. `evalRegimen` over 17,496 calls is unchanged by the grace refactor.
- **Ruling 3 (Task 9).** Over 2,592 fictional Hughes one-level fits on 1.5 g q12h, 339 were Low-confidence
  attainment changes from in range. All are now continued with "Draw a level".
- **Comprehensive scenario 6:** dose attainment unchanged at 75.2%.

### Verified (2026-11-15, Task 12a, branch head before the final review)

- `node phase2d_validation.cjs`: **537/537**.
- `node phase3_simulation.cjs`: **21/21**.
- `node phase4_regimen_validation.cjs`: **49/49**.
- `node phase2d_comprehensive_validation.cjs`: only scenarios 3 and 4 fail, by design. Those failures are
  scenario 3's MAE 344.2 against 260, and scenario 4's MAE 351.3 against 200, improvement 14.6 against 15
  and coverage 38.0% against 45%. Scenarios 1, 2, 5 and 6 pass.
- Engine parity against `edc5b53`: the 72 differences above.
- Browser flows under the CSP: **151/151**, 0 console problems.
- JS syntax check: OK.

### Recorded, not changed (for the final review and the user)

- **Hold eligibility differs between modules.** AUC Precision can hold on a prior-only fit, because its
  hold reads the fitted curve. The Trough module holds only on a measured level, because a population
  prediction is not a pre-dose level.
- **An interval change where only the opening dose of the new schedule is given counts as current.** A
  dose change needs a dose of the new amount (R17's exact dose match). The two cases are asymmetric.
- **A charted order change that has not started reads as a start**, for example old 1 g q12h given and new
  1.25 g only planned. No note says the charted change has not started.
- **An AUC re-save of a PD patient drops the PD form when the Trough column has no SCr.** The PD mode hides
  that field. This fails safe, and the status line says so.
- **Final-review candidates from the task reviews:**
  - The Trough hold can give a resume time before the due time.
  - Held planned rows are drawn on the curve when no projection is drawn.
  - The no-interval alarm quotes `highestAucAny` while the reason quotes the chosen interval's highest.
  - Refusals can name q6h, which the two-level and random-level selects do not offer.
  - `fmtDT` omits the year, so a level mistyped a year ahead is refused with a date that looks current.
  - The confidence line can hold two em dashes, and the cap-bound continue detail sentence is ungrammatical.
  - The Copy summary carries neither "Draw a level" nor the ceiling caution.
  - A capped 3 g load runs at 16.7 mg/min beside the infusion-rate caution (the clinical reviewer's list).
  - The qualitative augmented-clearance prose is unsourced.
  - There is no control to remove a stored PD cap, since a blank keeps it.
  - The ledger lists the smaller code-health items.

### The final review's fixes (2026-11-15, rulings R25–R27)

A whole-branch review of `edc5b53..73a1936` on the most capable model found one Critical and six
Important issues, mostly about the new Hold, and named the deferred minors. All were fixed in one wave,
each test-first. The new unit tests are SUITE 44.27–44.36 (11 tests). The new browser checks are the nine
`D26: … final review` checks. The RED and GREEN runs were kept in the release's working notes (not in this repository).

**The rulings.**
- **R25:** fix now with the safe minimum for the three questions the user owns (I1, I2, I6). Those
  questions are listed below.
- **R26:** fix the deferred minors before merge, and strip the scratch paths from the review reports.
- **R27:** scrub the institution acronym, protocol filename and local paths from the two HD plan documents
  in the current files. Rewriting git history is the user's call.

**What changed, and what pins each change.**
- **C1 (Critical): a Hold sat beside "A further level would add little".** The case was a fictional 70 M,
  CrCl 8, on Goti, one 2 g dose, with flat levels of 52, 51 and 50.2 mg/L over three days. It got a
  Moderate fit and "Hold: next dose not before …", with "Next: A further level would add little". Six of
  nine hold scenarios reached that precision branch.
  - `nextLevelFit(r, conf, plan)` now reads the finalized first-dose plan.
  - Under any hold, the Next line is the hold's own instruction, "Recheck a level before the next dose",
    ahead of every other branch.
  - Copy summary and the announcement say it too.
  - A first-dose time chosen through `k82` can make or clear a hold. The Next line and the further-level
    panel follow it (`#b-next`, `#b-voi`, `bayesNextStep`).
  - Two pairs join the coherence predicates in both suites: "Hold" with "would add little", and "Hold" with
    "Give a … loading dose".
  - Pinned by 44.27, the Review Focus 1 browser regression, and the chosen-time browser check.
- **I1 (minimum): a newer measured level of 20 or more was not reflected when the fit read it lower.** A
  fictional 70 M, CrCl 8, had levels of 35, 30.3 and 26.2 mg/L. The fit read the 26.2 as 19.5. The answer
  was "250 mg q48h, first dose now", with no hold and High confidence.
  - With no hold, the newest level measured after the last given dose leads the answer in the alarm tone
    (`answerHeadHTML`, `measuredHighSentence`). It does so only when the level is at or above 20 mg/L and
    the fit reads it lower.
  - The alarm names the level and its time, the fitted value, and "recheck a level before the next dose".
  - It shows on screen, in print, in Copy summary and in the announcement. The Next line says the same.
  - When the Hold fires is unchanged (ruling 1).
  - A time chosen past the fitted resume time clears the hold but not this alarm.
  - Pinned by 44.28 and the I1 browser check.
- **I2: "Recheck a level" could not be reached on real anuric fits.**
  - `HOLD_SEARCH_MAX_H` (now the literal 336, 14 days, unchanged) is labelled a PREFERENCE (rule 8). It is
    how far the fitted curve is trusted to time a dose.
  - A refusal now leads with "Hold: recheck a level before the next dose" when either reading is at or
    above 20 (`noSolutionHold`). The two readings are the fitted level at the next dose's due time and the
    newest level measured after the last dose. This shows on screen, in print, in the summary and in the
    announcement.
  - 44.4 now runs a real anuric fit that reaches this hold. The CL 0.05 case stays as an extra unit case.
  - Pinned by 44.4, 44.29, 44.29a and the I2 browser check.
- **I3: a Trough "not before" time could fall before the due time.** The case was 20.5 mg/L at 08:36 on
  q8h from 01:00, which read "not before 08:49" against a 09:00 due time.
  - With a measured level, `troughHold` carries that level down the fitted decline to the due time. Below
    20 there is no hold.
  - Pinned by 44.30 and the I3 browser check.
- **I4: random-level mode never held.**
  - It now calls `troughHold` from the level, its time and the fitted Kel.
  - The dose is due at the interval the patient is on (steady state), or at the interval chosen after a
    first dose.
  - The verdict, the refusal and the announcement carry the hold.
  - Pinned by 44.31 and the I4 browser check.
- **I5: the severe-renal note contradicted a Hold.**
  - Once a dose is given or a level exists, its first bullet is "No further dose until a level is drawn",
    with no loading-dose sentence. The Rec 11 basis and maximum go with the loading dose.
  - The clamp sentence shows only when a clamp happened. It no longer says "used 8 mL/min, not the actual
    8". It gives one decimal when the whole numbers agree.
  - The pre-dose wording is unchanged, so 44.9–44.9d still hold.
  - Pinned by 44.32 and the I5 browser check.
- **I6 (minimum): an over-ceiling continue read differently in the two modules.**
  - The AUC answer now leads with the ceiling caution, in the caution tone, naming the limit, before the
    action and the why line (`ceilingCautionText`).
  - Copy summary and the announcement carry it.
  - The action chosen is unchanged.
  - Pinned by 44.33. 44.21 still passes unchanged.
- **R26 minors:**
  - Copy summary and the announcement say "Draw a level." on a low-confidence continue (44.34).
  - The cap-bound detail is one sentence: "Confirm the clearance with a level before considering a dose
    beyond the ceiling or another agent" (44.35).
  - The future-level refusal gives the year (`fmtDT(…, true)`), pinned by 44.36 and a browser check.
- **Hygiene (R26, R27):**
  - The scratch paths, which contained the OS username, are gone from the 2026-11-13 engine and UI reports.
  - The HD plan documents say "the user's institutional protocol (private)" and use placeholder paths.
  - The README no longer names the protocol folder.
  - `phase4_regimen_validation.cjs` reads `index.html` beside itself, not an absolute local path.
  - Three `.impeccable/critique` logs record `index.html` relatively.
  - A repository-wide `git grep` for the username, the acronym and the folder name now finds nothing.

**Tests re-pointed, not weakened (rule 9).**
- 44.9 matched `severeRenalNote(crclTrue, cappingNote, 'auc')` literally. The call gained a fourth argument
  (`dosed`), so the regex accepts it. The assertion still requires the AUC wording.
- 44.4's hand-built fixture is now the extra unit case, beside the real fit the review asked for.
- `fit44` was moved above 44.2, and now also records the announcement and Copy summary. When no regimen
  is detected it reads model agreement on the recommended daily dose, as the render does.
- `trough44` takes the random-level sub-mode.

**Engine parity:** 0 differences against `73a1936`, and still 72 against `edc5b53`. The 225-call corpus
reaches none of these paths. The units and browser checks above are the record.

**Verified (2026-11-15, after the fix wave):**
- Unit tests 548/548; phase3 21/21; phase4 49/49.
- In the comprehensive suite only scenarios 3 and 4 fail, by design, with the figures above.
- Browser flows under the CSP 160/160, with 0 console problems.
- The JS syntax check passes.

### Questions for the user from the final review (R25) — answered 2026-11-15 (U1–U3, wave 2 below)

1. **Should a measured level hold?** The Hold fires on the fitted pre-dose level only (ruling 1). The I1
   alarm says a newer measured level the fit reads lower, but it does not hold the dose or move it.
2. **The hold horizon (`HOLD_SEARCH_MAX_H`, 14 days, a preference).** Past it the answer is "recheck a
   level", with no time.
3. **D-a, how the modules read an over-ceiling current regimen.** AUC Precision continues it, with the
   caution leading. The Trough module calls it a breach at alarm tier. Which reading should both use?

### Wave 2: the user's rulings U1–U4 and the re-review's residuals (2026-11-15)

The re-review of the fix wave confirmed C1, I2, I3, I6 and deferred items 1–4. It found three Important
breakages and an archive file the grep had missed:
- The I1 alarm fired on routine peaks.
- `troughHold` extrapolated upward for a level drawn after the due time.
- The severe-renal verdict and Next line still said "Give one loading dose" while the note said "No further
  dose until a level is drawn".
- `archive/v0-march-2026-superseded.html` still named the institution.

The user then ruled on the three open questions. These rulings replace ruling 1's "fitted level only", the
default status of D-a, and R25's stop-gaps. Every change began with a test seen failing. RED and GREEN are
in `t8/w2-*`.

- **U1: the Hold reads the fitted OR the measured level.**
  - **The rule.** The Hold also fires on the newest level drawn after the last given dose and after the
    distribution phase, carried down the fitted terminal slope to the time the dose would go in, when that
    is ≥ `TROUGH_HIGH_MGL`. The carry uses `measuredHoldLevel` and `fittedTerminalRate` (β for a
    two-compartment fit, CL/V for a one-compartment fit).
  - **The resume time** is the later of the two crossings below 20, on the same 0.25 h grid.
  - **The hold line names its basis.** For example: "The measured 26.2 mg/L at 15 Nov 09:00, carried down
    the fitted slope, is 26.0 mg/L at 15 Nov 10:00 …".
  - **No new constant: "after the distribution phase" reuses the code's existing definitions.**
    - `interpretLevelTiming` must not class the level 'during_infusion' or 'immediate_post_infusion'.
      Immediate means under 0.5 h after the infusion ended, the level-timing narrative's own boundary.
    - For a two-compartment fit, the level must also fall after the model's own redistribution window,
      counted from the end of the infusion. That window is `hdRedistributionWindowH`:
      `HD_POSTSESSION_HALF_LIVES` (3) × ln2/α, D15's "drug is still returning from the tissues". It is
      about 5–6 h on Goti.
    - A one-compartment model has no distribution phase to read, so its window is 0.
  - **The I1 alarm is removed:** `measuredHigh`, `measuredHighSentence` and its head line.
  - **The refusal's measured branch** uses the same rule.
  - **Pinned by:**
    - 44.28: the I1 case, a 70 M with CrCl 8 on Goti and levels of 35, 30.3 and 26.2 mg/L. It now holds
      with a resume time about 44 h later, on the measured basis.
    - 44.28a: the re-reviewer's peak cases hold neither on Buelga nor on Goti. These are troughs of 10–17
      with peaks of 25–40, an hour after a 1.25 g q12h infusion. Neither do the augmented-clearance peaks
      (20.5–26), and a level of 30 drawn during the infusion holds on neither basis.
    - Browser: "D26: final review (U1) …", plus a routine-peak browser check.
  - *[Amended 2026-11-15 (D27, the user's rulings U5 and U6a): on Goti, not on dialysis, a reading on the fitted
    basis alone is a caution, not a Hold; and in AUC Precision a Hold whose only measured basis is a level drawn
    after the course's first dose and before the second is a caution, not a Hold.]*
- **U2: the hold horizon is 72 h from the due time** (`HOLD_SEARCH_MAX_H = 72`, still a PREFERENCE under
  rule 8, parsed by the harness).
  - Past it the answer is "Hold: recheck a level before the next dose", with no clock time on any surface:
    the head, the why line, the readout, print, Copy summary, the announcement and the refusal.
  - The Trough module's closed-form cutoff uses the same constant.
  - The anuric flat-levels patient (52, 51, 50.2) is now a hold with no time.
  - Pinned by 44.37 (a 60 h crossing gives a time; an 80 h one gives "recheck"; the Trough cutoff falls
    between 71 and 73 h), 44.27 and the browser checks.
  - *[Amended 2026-11-15 (D27, R51, R54): the 72 h counts from the later of the due time and now, or from the
    planned dose, in both modules, and every surface names the origin used ("72 h from now" once the due time has
    passed).]*
- **U3: an over-ceiling current regimen is continued with caution in both modules.**
  - AUC Precision is unchanged; D-a is now the user's ruling.
  - **The Trough module** now reads it the same way when the only hard fails are the dose ceilings:
    - In range and safe, it reads "Continue current regimen", with the caution leading the verdict.
      The caution is `ceilingCautionOf`, one wording shared with AUC Precision.
    - Out of range, the assessment stands at caution tier, and never with "increase" wording.
    - The announcement and the curve summary carry the caution.
  - AUC₂₄ above 700, or a trough of 20 or more, stays alarm tier.
  - Pinned by 44.38 (2 g q8h at CL 11 reads the same in both modules) and the re-pointed 44.8c and 44.8d.
- **U4: the superseded March build is deleted.**
  - It named the institution and transcribed its guideline table and notes. Nothing linked to it, so it was
    deleted rather than scrubbed.
  - README, CLAUDE.md and the review manifest no longer list it. History is untouched.
  - A repository-wide case-insensitive `git grep` for the institution's name, its acronyms and the username
    returns no hits in tracked files.
- **N2:** `troughHold` judges at the later of the due time and the draw. A level drawn after the due time is
  its own reading, and below 20 it is no hold. The sentence then says "drawn … h after the last dose
  started, after the … h due time". Pinned by 44.39.
- **N3:** once a dose has been given, the severe-renal verdict, Next line and print say "No further dose until
  a level is drawn" (`SEVERE_RENAL.followDosed`/`nextDosed`, `severeRenalFollow`/`Next`). Before any dose
  they keep the loading dose. The coherence predicates in both suites gain "No further dose until a level"
  with "Give … loading dose", matched case-insensitively. Pinned by 44.40.
- **N4:** the refusal's Next line now reads "Confirm the inputs; if they are right, seek specialist guidance."
  Pinned by 44.41.

**Re-pointed, not weakened (rule 9):**
- 44.27: the C1 patient is now a hold with no time (U2).
- 44.28: U1 replaces the I1 alarm.
- 44.29a: the value is 72 h (U2).
- 44.8c and 44.8d: Task 3's "never continue / alarm" was the default the user overruled in U3.
- 44.9: the verdict and print read `severeRenalFollow`, which equals `SEVERE_RENAL.follow` before any dose.
- 44.29's unit: a measured level holds only when it is post-distribution and carried down the fitted slope.
- The browser checks for C1, I1 and the chosen time. The chosen-time check now uses the I1 patient, whose
  hold has a resume time.

**Parity:** 0 differences against `871234c`, and still 72 against `edc5b53`.

**Wave 2 label fix (the wave-2 re-review; U1–U4 and N2–N4 were confirmed).**
- **The defect.** On the C1 patient's no-time hold, set on both bases, the first-dose readout showed
  `holdPre`, the higher of the two (49.9 mg/L, the carried measured level). It labelled that number
  "fitted level" on screen and "Fitted level" in print.
- **The label now follows the value.** When the carried level is the higher, the readout says "measured
  level, carried down the fitted slope," followed by the number.
- **"Level by then" on a timed hold whose time the carried measured level set.** It showed the fitted 14.9
  mg/L. It now shows the carried value (19.99 mg/L) and names both: "(measured, carried down the fitted
  slope; fitted 14.9)". This uses `plan.preCarried`.
- **Pinned by** new assertions in 44.27 and 44.28 and in the C1 browser check. "Fitted level 49.9" never
  appears on screen or in print.
- **Rule 8 in CLAUDE.md** now lists the current preferences instead of "exactly two".

**Verified:**
- unit 554/554; phase3 21/21; phase4 49/49;
- in the comprehensive suite only scenarios 3 and 4 fail, by design;
- flows 161/161 with 0 console problems;
- the JS syntax check passes.

### Open question for the user

**Should the severe-renal advisory show a loading range for CrCl under 10 mL/min without dialysis, and
which one?** It now shows none (R9, R11): only Rec 11's basis (actual body weight) and maximum (3,000 mg),
then measured levels. Rybak 2020 sets its mg/kg loading doses by patient group, not by renal function, and
does not address this group. The two sourced options are:
- **Rec 10** (B-II, printed p. 10): 20–35 mg/kg may be considered in critically ill patients with suspected
  or documented serious MRSA infection.
- **Rec 12** (B-II, printed p. 11): 20–25 mg/kg actual body weight, at most 3,000 mg, may be considered in
  obese adults with serious infections.

Either would be shown with its population named, beside Rec 11's maximum. Neither is shown until the user
rules.

## D27 — Release 2: tests that can fail, the review's model and UI findings, and two Hold cautions (2026-11-15, v3.15.0)

**Asked.** Release 2 of `docs/superpowers/plans/2026-11-14-review-fixes-and-dialysis.md`: the findings of the
2026-11-13 review (`docs/review/2026-11-13/`) that D26 placed here ("Not in this release"), and the minors the
Release 1 reviews deferred (R32). As in D26, a finding is named by its report: "code I4", "models I2", "UI M3".
Branch `v3.15.0-tests-ui-hughes`, cut from the released v3.14.0 (`b410477`). The engine moves: the MAP fit's
starts (Task 17), the uncertainty row a fit reads (Task 19), one ln 2 (Task 21), and the Hold (Tasks 21b–21d).
Every number below comes from a committed probe and its output under `docs/audit/` (each named where it is used),
from the unit test or browser check named beside it, or from a command run for this record; commits are named where
they matter. The final whole-branch review's fix wave (after `3032fbd`) is recorded under "The final review's fix wave".

**The user's rulings (2026-11-15) that bind it.**
- **U5:** on Goti, not on dialysis, a fitted pre-dose level of 20 mg/L or more with no measured basis is a
  caution ("consider a level before giving"), not a Hold. The regimen answer stands. Measured-level Holds (U1)
  and Buelga and Hughes fitted Holds are unchanged.
- **U6:** a measured-basis Hold whose only basis is a level drawn in the first interval after a loading dose is
  a caution, not a Hold, as U5. The regimen answer stands; measured Holds from later levels stay Holds.
- **U6a** (replaces U6's trigger, which needed a loading-dose definition the app does not have for one given
  dose): U6 keys on "the only measured basis is a level drawn after the course's first dose and before the
  second", whether or not the first dose was a load. No new field.
- **U7** (after the final review, bounds U6a): the caution applies only to a level drawn within 12 h of the start of
  the first dose, the window the hold-rate probe measured. A later level before the second dose is an ordinary
  measured basis (a Hold at 20 or more). The 12 h is a PREFERENCE (rule 8).

### What was fixed, and the tests that pin it

New unit tests are SUITE 45 in `phase2d_validation.cjs` (66 tests: 45.1–45.3, 45.4a–e, 45.5–45.62) and one
SUITE 28 test; the suite runs 621, pinned by `EXPECTED_TOTAL`. New browser checks are the 62 `D27:` checks in
`docs/audit/browser-flows.cjs` (161 → 223). The mutation gate holds 63 mutants. Every fix began with a test
seen failing on the commit before it.

**Tests that can fail (Tasks 13, 14, 16).**
- **Code I3, I7, M15, M16: rule 6 for Hughes, a pinned count, time zones** (Task 13). `harness_constants.cjs`
  parses `HUGHES_CRCL_EXP`, `OMEGA2_CL/VC/VP_HUGHES` and `SIGMA_PROP/ADD_HUGHES`; the hand copies in
  `phase2d_validation.cjs` and `phase3_simulation.cjs` are gone. `num()` is anchored to the start of a line,
  case-sensitive. The suite's summary exits 1 unless `pass + fail === EXPECTED_TOTAL`; `phase3` (21) and
  `phase4` (49) gained the same pin (Task 16). SUITE 21's 76 M case read its date stamps as local time and failed
  under `TZ=Pacific/Auckland` across the New Zealand clock change; it reads them as UTC now.
  - Pinned by 45.1: a fictional 45 M, 140 kg, 175 cm, two levels on 2 g q12h; posterior CL 4.4300 L/h ± 0.002.
    Doubling any of the five variability constants fails it (the smallest margin, `OMEGA2_VC_HUGHES`, moves CL
    by 0.0067).
- **Code I4 and I5: mutants no suite killed** (Task 14). `docs/audit/mutation.cjs` applies one textual mutation
  at a time to `index.html` in memory (a `--require` preload; the file is never written), runs `phase2d`,
  `phase3` and `phase4`, and prints `killed` or `SURVIVED` per mutant.
  - It refuses to start (exit 2) when a mutant's text is not found exactly once, when the unmutated baseline
    fails, or when a selection is empty. A suite that times out is `TIMEOUT`, not a kill. Exit 0 only when every
    mutant is killed.
  - Task 14's list was 39 mutants: five of the Hughes variability constants (code I3), the code report's I4 table rows
    1–18 and its parity-only rows (the four guideline cut-points as four mutants), the five I5 profile and state
    mutants, and two that prove the rewritten tests. Before the new tests 11 of 39 were killed; after, 39 of 39.
  - SUITE 45.5–45.34 test one behaviour each: Cockcroft-Gault, the CrCl override, Devine IBW, AdjBW, the Goti SCr
    floor at 65 and 66, a mid-infusion concentration, KDIGO's 48 h window, `checkAKI`, the guideline comparison's
    dose and cut-points, the PD load cap, the SCr entry minimum, each `evalRegimen` hard reject and flag, the six
    D25 branches, the fit fingerprint, a stale fit saved as `staleFit`, profile delete and Undo, and the override
    range. Three tests the code report found could not fail were rewritten as behaviour tests (SUITE 14's inline
    handler detector, the stale target and MIC, the stale serial SCr and override).
  - Later tasks added T19-1 to T19-5 (the early row), U5-a to U5-g and U6-a to U6-i; the final review's fix wave
    retargeted U5-c, U6-e and U6-f to the rewritten `holdBasisOf` and added R59-a, U7-a, I1-a and M-a: **63 mutants,
    all killed**. Mutants whose target text a task moved were retargeted, never dropped (R31), with one exception:
    U6-i targeted R57's fitted-basis clause, whose code R59 made unreachable and the fix wave removed; 45.57 pins the
    same case under R59. (The fix wave's first gate run found U6-c surviving: R59 had made 45.55's early-second-dose
    fixture a Hold on both bases whatever the second-dose rule said; a fixture with the fitted level under 20 kills it.)
- **Code I6: no CI** (Task 16). `.github/workflows/test.yml` runs on push and pull request with
  `permissions: contents: read`, actions pinned by commit SHA, Node 22 and no install step: the syntax check,
  `phase2d`, `phase2d` under `TZ=Pacific/Auckland`, `phase3`, `phase4` and the mutation gate. Its first run on
  GitHub is part of the release mechanics.

**Code I1, UI M9: a resize or theme change rebuilt the result** (Task 15). `redrawAllCanvases` no longer calls
`renderBayesianResults`: it repaints the profile curve and strip, the Tinkerer preview (`_tinkSSRedraw`), the
Trough graphs and the comparison. Open sections, a typed dose, the focus and the announcer survive.
- Pinned by a new SUITE 28 test (the redraw never calls the render) and "D27: resize and a theme change keep the
  result's state", "D27: the canvas is still drawn after the redraw" and "D27: a soft keyboard (375 px, height
  only) …". SUITE 28's assertion that the redraw reads the stored render arguments described the removed
  mechanism; its store assertions stay.

**Models I1: the Hughes fit never started on the peripheral volume** (Task 17).
- `mapFit(fn, dim, omega2CL, omega2V, maxIter, omega2Vp)`: for a three-parameter fit with a finite `omega2Vp` it
  adds four starts after the existing five, `[0,0,±√ω²Vp]` and `[0,0,±2√ω²Vp]` (R39). The four Goti and Hughes
  call sites (`runBayesian` and `modelAgreement`) pass their own model's constant. Buelga is untouched. The
  multiples 1 and 2 are search mechanics, not clinical constants.
- The evidence is under "Measured" below. Fit time rises about 1.6–1.8×, at most about 15 ms a run.
- Pinned by 45.2: seven missed Hughes cases, each with its 27-start reference recomputed in the test, reach the
  lower minimum within 1e-4 and clearance within 0.01 L/h; a source check that all four call sites pass their own
  model's `OMEGA2_VP_*`.

**Models I3 and M1: Hughes outside the population it was built in; the Hughes comments** (Task 18).
- `modelMismatchText` checks every covariate of Hughes 2024 Table 1 (p. 578, development dataset, Range column)
  and says the ones outside it in one sentence in the confidence slot, at caution tier: "Hughes 2024 was built in
  patients with CrCl on fat-free mass 13–255 mL/min; this patient's CrCl on fat-free mass (307 mL/min) is above
  that range." The twelve bounds are sourced constants (`HUGHES_MIN/MAX_*`) parsed by the harness. The values
  checked are the ones the fit used (`r.goti.hughesCov`: weight, height, age, SCr as measured, CrCl on FFM). A
  value is shown at its usual precision and gains decimals until it lies outside the bound, so a value never
  reads as one the patient does not have (R43). Nothing is capped or altered (rule 4).
- The Models gist's "Suggested:" names a model only when the model in use mismatches (`modelSuggestedName`).
- Comments: the Hughes header puts FFM/70 on Vc and Vp only (CL scales by CrCl on FFM, Q has no FFM term); the
  residual error cites Table 3 (15.6% + 1.2 mg/L) and records that Table 2 prints 16.8% proportional (D-g). R42:
  the Hughes and Goti ω² constants cite their tables.
- Pinned by 45.3 and three "D27: Hughes out-of-population line" checks (one covariate, four covariates in one
  sentence with no "Suggested", an in-range patient with none). 42.5 was reworded to the new sentence at the same
  strictness.

**Models I2: the uncertainty band was too narrow for early levels, and the decision counted dots from it**
(Task 19).
- `AUC_UNCERTAINTY` gains early rows for each model at one, two and three levels, simulated after a loading dose
  (table under "Measured").
- **One test chooses the row** (rule 2). `earlyLevelFractions` is the fraction of steady state each level reached
  at the fitted terminal half-life, counted from the first dose, below the model's `SS_FRACTION_EARLY`.
  `latestLevelEarly` reads it for the most recent level (R47). The Early level note uses the same test.
- **One row per fit.** `fitUncertaintyRow(r)`, stored on `decisionArgs.row`, feeds the dots, the "likely" range,
  the chart band, `regimenDecision` and `finalizeDecision`, the Next line, Show the math, print and the forest
  plot.
- **The note quotes the band:** "The range and the 20 plausible AUCs use the band simulated for levels drawn
  before steady state, −26% / +36%, wider than the −18% / +28% simulated for steady-state troughs." When the
  latest level is steady: "The most recent level was drawn at steady state, so the range uses the band simulated
  for steady-state troughs, …".
- **The Next line** quotes the narrowing for a further level drawn at steady state, and names the time from which
  that holds (`steadyFromH`).
- **`SS_FRACTION_EARLY = { buelga: 0.925, goti: 0.775, hughes: 0.575 }`** is a PREFERENCE (rule 8) that can change
  a dose. `SS_FRACTION_NOTE` (0.9) is back to wording only, for the Trough module's "three doses is not steady
  state" caution.
- Pinned by 45.4a–e (the rows are wider; one row per fit through `runBayesian`; a reported flip is the early-row
  answer; the latest level decides; `steadyFromH` inverts the test) and "D27: an early level reads the early band
  …". The 44.17 and 44.17a fixtures still read steady and are unchanged.

**UI and accessibility** (Tasks 20a and 20b, one commit per item, each with a check that failed first).
- **UI I1:** from 1001 px the input column's `scroll-padding-bottom` is the pinned footer's measured height
  (`--actions-h`, set by `actionsFooterInit`), so a focused field is never behind it.
- **UI I5:** PD announces its answer once per run (`announceResult`), not again on resize.
- **UI I6:** the steady-state chart's measured-level label uses the band label's clear-place scan, which now also
  avoids the level label's own rectangle (R49).
- **UI I7:** the PD chart has a "mg/L" caption, a top tick at or above the highest drawn value (the goal's upper
  label gives way when they collide), 10 px legend swatches with a hairline, and the projection named ("Projected:
  decline before the dose, then with 500 mg").
- **UI M1:** every focus ring is `--terracotta-ink`, light and dark.
- **UI M3, notation:** "h" not "hr", "Kel … h⁻¹", a space before every unit, "q12h" in prose, "AUC₂₄" in every
  shown sentence, a whole-number SCr printed as "1.0". Engine strings are converted at display time (`userNotation`,
  `proseFreq`), so engine parity sees no change.
- **UI M2, M4–M8, M10–M14:** "consistent schedule" for regimen detection's confidence, on screen and in print;
  AUC/MIC in the Trough verdict only when MIC ≠ 1; HD table row heads on one line; "141 mg·h/L higher"; the
  first-day caution and "steady state unchanged" as separate clauses; " provisional " spaced in print; no smooth
  scrolling under reduced motion; 44 px targets at 375 px (the projection fields, "N more notes"); legend swatches
  that match what is drawn (Regimens "Below band", the Trough Peak and Trough keys); the PD gist "9 choices, each
  if given now".
- **Profiles:** "Delete all profiles" (`k100`) with Undo removes the store, unreadable entries included, never the
  `.bak` copy (the status line says it is kept); each row shows its age ("saved today", "saved 3 days ago").
- Pinned by 31 `D27:` checks (9 in Task 20a, 22 in Task 20b); four `formatElapsed` assertions in `phase2d` moved
  to the spaced form.

**Code health** (Task 21).
- **Code M6:** dead code removed (`extrapolateTrough`, the dead `halfLife`, `k50`, `k53`–`k56`, `showResultTab`, the
  `.result-tab*` and Continue Course CSS, the empty banners). SUITE 18's orphan list names all of them.
- **Code M3:** one `LN2 = Math.LN2` and one `halfLife(k)`; 21 half-life sites go through it. 0.693 was 0.0212% below
  ln 2. Pinned by 45.35.
- **Code M5:** the 250 mg step reads `MATRIX_DOSE_STEP` everywhere; `MATRIX_DOSE_MAX` (a copy of
  `DOSE_MAX_PER_DOSE_MG`) is gone; every dose field's maximum reads `INPUT_LIMITS.dose` (100–4000 mg), applied to
  static markup in Init (`applyDoseFieldLimits`). Both tinkerers refuse outside it in words (`tinkerDoseRefusal`):
  "Enter a dose of 100–4000 mg to try." `computeGuidelineDose`'s 2,500 mg cap and CrCl cut-points 90/50/30/15
  have no source and are labelled PREFERENCE (`GUIDELINE_DOSE_CAP_MG`, `GUIDELINE_INTERVAL_BY_CRCL`); it returns
  `capped`, and the comparison line says "capped at 2.5 g (this tool's limit for the comparison)" and "interval
  by CrCl N mL/min on this tool's cut-points". Pinned by 45.36, 45.43, 45.44.
- **Code M11, M12, M13, M18:** `__runAction` is the one runner for delegated handlers and date-and-time pairs, own
  keys only (`Object.hasOwn`). A handler that throws shows one line, `#action-status`, with Dismiss (`k101`):
  `"Undo" did not finish. What is on screen may be incomplete: check it before relying on it.` Copy summary always
  returns to its label and prefixes a stale result with "Inputs changed since this result — recalculate before
  relying on this summary." `firstDosePlan`'s first-day loop is bounded. Pinned by 45.37–45.42, 45.45.
- **Code M8:** `serve-csp.py` binds 127.0.0.1.
- **Code M7:** stale facts in CLAUDE.md, PRODUCT.md (workstation first) and the README. `_tinkSSRedraw` is cleared
  by `resetBayesian` (45.41).
- Browser: the `D27:` checks for Copy summary, the static dose fields, the tinkerer refusal, an inherited
  `data-onclick` name and the failed-action line.

**Release 1 carry-overs a clinician reads** (Task 21b, R32).
- **A held planned dose was drawn as given.** Under a Hold on a planned dose, a refusal's Hold, or the
  severe-renal "No further dose until a level is drawn" once a dose is given (R52), every planned row is left out
  of the curve's simulated concentration and marked on the strip as held: a dashed caution-tone outline, the drawn
  caution icon and the word "held" (`heldPlannedDoses`, `profileCourseDoses`). The axis is unchanged. Print says
  "The planned dose held by the answer is not drawn." Pinned by 45.46, 45.52 and three checks.
- **The Trough "not before" time.** A level that has fallen to 20 mg/L by now is no Hold; otherwise "not before" is
  the later of the fall and the due time (R52, R54). Now is read in one place, `calculationNowH()`. Pinned by
  45.47.
- **The horizon is named from the origin counted** (R51): "until 72 h after the next dose is due", "72 h after the
  planned dose", or "72 h from now" once the due time has passed, on the hold line, readout, projection note, Copy
  summary and announcement (`holdHorizonText`). Pinned by 45.48 and 45.51.
- **Trough refusals** name only the intervals the two-level and random-level selects offer
  (`TROUGH_LEVEL_INTERVALS_H`, q8h–q48h), and the no-interval alarm names the regimen it quotes ("The highest
  admissible regimen, 1.5 g IV q8h, falls short at AUC₂₄ 357."). `findOptimalDose` returns `highestAny`. Pinned
  by 45.49 and two checks.
- **Test validity:** 45.4b's `steadyFromH` check is unconditional; 45.50 proves the `trough44` helper calculates at
  the interval passed.
- **Focus:** Delete all profiles, a row's Delete and Clear all fields move focus to their Undo; Undo moves it to
  the status line saying what came back ("Restored all 2 saved profiles.", "Form restored.").

**The Hold cautions** (Tasks 21c and 21d; U5, U6a; the final review's fix wave: R59, U7, R60).
- **U5** (`fittedOnlyCaution`: Goti and not dialysis). A reading at or above 20 on the fitted basis alone is not a
  Hold. It leads the verdict as one caution line, `.vx-ceiling-head.vx-fitted-caution.tone-caution` with the drawn
  caution icon, in the `#b-hold` slot: "Caution: the fitted level when the next dose is due (16 Nov 07:30) is
  29.3 mg/L, at or above 20 mg/L on the fit alone; no level drawn since the last dose confirms it. Draw a level
  before giving the next dose." The first dose is timed as usual and a planned row stays given. On a refusal the same
  reading is a caution above "No regimen recommended" ("… before any further dose").
- **U6a, bounded by U7** (`firstIntervalLevel`). In AUC Precision, a Hold whose only measured basis is a level drawn
  after the course's first given dose, within `FIRST_INTERVAL_CAUTION_H` (12 h) of its start, and before the second
  is the same caution line. "Before the second" is the second dose if given, else the first planned row, else the
  first dose plus the answered regimen's interval (never a projected one). Wording: "Caution: the measured 40.0 mg/L
  at 15 Nov 09:00, drawn after the first dose and before the second, carried down the fitted slope, is 27.2 mg/L when
  the next dose is due (…), at or above 20 mg/L. Repeat the level before giving the next dose."
- **R59: both readings hold.** When the fitted level and the carried measured level are both at or above 20 at the
  time judged, it is a Hold on both bases on every model, Goti and a first-interval level included; the Hold line
  names both. U5 and U6a each rule on one uncorroborated reading; neither speaks for two that agree. The final
  review's reproduction (Goti, CrCl 25, 70 kg, 2 g at 0 h, 1 g planned at 12 h and 24 h, 45 mg/L at 11.5 h, now
  11.75 h) read a caution and gave both planned doses, where Buelga held them; it now holds both on Goti, Buelga and
  Hughes (45.59, "D27 (R59) …"). Goti's `fitted-first` caution is gone. Buelga and Hughes held these readings before
  too (R55, on the fitted basis); they now hold on both bases and name the level. R57's clause (a fitted-basis Hold
  naming the first-interval level that sets its resume time) could no longer arise: a fitted-basis Hold now means the
  carried level was under 20 when held, and it only falls. Its code and mutant went; 45.57 pins the reviewer's case
  as a Hold on both bases that names the level and keeps the later crossing.
- **R60: one instruction per caution, everywhere.** `holdCautionWords(kind, refusal)` holds the words: U5 "Draw a
  level before giving the next dose", U6a "Repeat the level before giving the next dose", and "… before any further
  dose" beside a refusal, on the caution line, the Next line (`refusalNextLine` on a refusal), the further-level panel
  (tagged "Caution"), Copy summary and the announcement. The panel's detail is worded by the kind (final review I1:
  one fixed sentence about the fitted level, true only for U5, carried "the user's ruling U5" onto the screen). No
  ruling id or ledger reference is in a user-facing string (45.61 scans the script's string literals).
- **The minors.** A refusal's caution draws its planned rows as held, as its Hold does (`heldPlannedDoses`). With
  "Project next doses" on, the projection note repeats the caution after the projected AUC₂₄ (`projectionNoteText`).
  The early uncertainty text says "simulated for levels drawn before steady state" (it also said "after a loading
  dose", untrue for an unloaded course; the simulation design stays in the code comment). SUITE 45's fixture
  asserts read `TROUGH_HIGH_MGL` through the harness (rule 6).
- **One mapping:** `holdBasisOf(fitted, carried, gotiFitted, firstLevel)` returns the basis (`both`, `fitted`,
  `measured`) or the kind of caution (`fitted`, `first-level`) for both `firstDosePlan` and `noSolutionHold`.
- **What still holds:** a measured basis from a later level, on every model, including a level before the second
  dose but more than 12 h after the first (U7); both readings at 20 or more (R59); a refusal with nothing planned
  (R56); Goti-HD (R53); the Trough module.
- Pinned by 45.53–45.57 and 45.59–45.62, "D27 (U5) …", "D27 (U6a) …", "D27 (U7) …" and "D27 (R59) …", and mutants
  U5-a to U5-g, U6-a to U6-h, R59-a, U7-a, I1-a and M-a.

### Controller rulings R30–R60, each with what it costs if wrong

- **R30.** Every task that adds or removes a unit test bumps `EXPECTED_TOTAL` in the same commit. *If wrong:* none
  (mechanical).
- **R31.** Task 21 re-runs the mutation gate and retargets any mutant whose text it moved; none is dropped. *If
  wrong:* a silently dropped mutant.
- **R32.** Task 21b added for the Release 1 carry-overs a clinician reads. *If wrong:* a few small commits the user
  may consider out of scope.
- **R33.** Goti's fitted-hold rate is not changed in Release 2; a probe reports it so the user can rule (they did:
  U5). *If wrong:* the false-hold rate persists one more release.
- **R34.** The guideline comparison's cap and cut-points stay pinned as shipped in Task 14; Task 21 owns their
  provenance. *If wrong:* none.
- **R35.** The code report's browser-only mutants (Print no-op, Undo no-op, unescaped label, during-infusion, AUC
  hard reject, override ignored) stay out of the Node mutation script; the browser flows cover each behaviour.
  *If wrong:* a browser-only regression goes uncaught by the mutation gate (the flows remain the gate).
- **R36.** The mutation gate joins CLAUDE.md's test table and the release gate. *If wrong:* none (documentation).
- **R37.** Three Minors re-graded Important: rule-6 literals in SUITE 45, an empty `--only` exiting 0, a timeout
  counted as a kill. *If wrong:* one small extra round.
- **R38.** CLAUDE.md's syntax one-liner gains `process.exit(1)` (it exited 0 on a broken script). *If wrong:* none.
- **R39.** The ±2 SD Vp starts are kept beyond the plan's ±1 SD: ±1 SD alone left one miss. *If wrong:* about
  15 ms a fit, revertible.
- **R40.** A Hughes regimen whose AUC₂₄ leaves 400–600 because the fit now reaches the lower minimum is the fix
  working; more "two solutions fit" flags lowering confidence are honest. *If wrong:* a Hughes answer shifts
  without the user seeing why (this record is the mitigation).
- **R41.** The Task 17 probe's reference was widened to 125 starts with a held-out seed before its "0 after" was
  quoted here. *If wrong:* one round.
- **R42.** The ω² table citations for Goti and Hughes are added in Task 18. *If wrong:* none.
- **R43.** A displayed clinical number must be true: 255.2 is never shown as 256. *If wrong:* none.
- **R44.** Spec over plan: the Hughes line covers every Table 1 covariate (SCr, age and height too), not only
  CrCl, weight and BMI. *If wrong:* an extra caution case the user may find noisy.
- **R45.** A per-model early-level threshold, calibrated so every simulated design is covered 75–85%, rather than a
  model-based accumulation ratio (a loaded patient would read steady within hours). *If wrong:* a further
  preference weight the user may prefer replaced by a per-fit interval later.
- **R46.** Goti-HD reads the Goti rows by the same test; neither row was simulated on HD. *If wrong:* HD dots and
  likely range wider than calibrated.
- **R47.** A fit reads the early row when its most recent level is early. *If wrong:* a course whose latest level
  is early after steady earlier levels (only with doses held) reads the wide row.
- **R48.** Task 20 split into 20a and 20b. *If wrong:* none.
- **R49.** A chart label overlapping another label is Important (a label must avoid what is drawn). *If wrong:*
  none.
- **R50.** The five additive `capped` parity entries are accepted, as D26's additive `calcLoadingDose` fields were.
  *If wrong:* none.
- **R51.** The hold horizon counts 72 h from the later of the due time and now, or from the planned dose, and the
  words name the origin used. Counting from a due time already passed would empty the window and turn D26's
  pinned I1 case (44.28) into "recheck". *If wrong:* the user meant strictly due + 72 h, and a long-overdue held
  dose would say "recheck a level" sooner.
- **R52.** The severe-renal "No further dose" path draws planned rows as held, and a Hold whose resume time is at or
  before now is no Hold. *If wrong:* none.
- **R53.** U5 applies to non-HD Goti only; Goti-HD keeps its D16/D17 pre-HD rules. *If wrong:* Goti-HD fitted holds
  keep firing (HD has its own hold).
- **R54.** The Trough no-time "recheck a level" horizon counts from the later of due and now, and a fall to 20 at or
  before now is no hold, as in AUC Precision. *If wrong:* the Trough module holds slightly less conservatively when
  long overdue.
- **R55.** U6 applies in AUC Precision to every model, Goti-HD excluded, the Trough module unchanged. When the
  fitted basis also fires, Buelga and Hughes hold on the fitted basis; Goti gives the caution (U5 with U6). *If
  wrong:* the user meant both modules, or Goti-HD too. (Its second sentence is superseded by R59.)
- **R56.** A refusal with nothing planned has no second-dose time, so its measured Hold stands (D26's anuric
  refusal, 44.4 and 44.29). *If wrong:* an anuric patient with one post-first-dose level gets a Hold rather than a
  caution (the safe direction).
- **R57.** A fitted-basis Hold keeps the later crossing as its resume time and names the first-interval level when
  that level sets it. *If wrong:* a slightly longer hold line. (Under R59 those readings hold on both bases and the
  level is named as a basis; the later crossing stands.)
- **R58.** Task 22 split as R24: 22a (version, this record, the docs, the gate), the final review, one fix wave,
  then 22b, the release mechanics; the user runs the production merge. *If wrong:* none.
- **R59** (the final review's C1; replaces R55's Goti half). The fitted and the carried measured level both at 20
  or more is a Hold on every model (basis both), Goti and a first-interval level included. *If wrong:* Goti holds
  slightly more often than the user's U5 intended.
- **R60** (the final review's I1 and I3). The caution's wording unified: U5 "no level drawn since the last dose
  confirms it … Draw a level before giving the next dose."; U6a "Repeat the level before giving the next dose.";
  refusals "… before any further dose"; no ruling numbers in user-facing text. *If wrong:* wording only.

### Measured

**The MAP starts (Task 17; `docs/audit/probe-map-starts.cjs`).** Hughes and Goti, four designs (one steady-state
trough, a peak and trough, three troughs, two levels after a load) × two regimen policies, n = 1,500 per design:
10,500 distinct fits per model per seed (the after-load design is the same under both policies). A fit "missed"
when a 125-start reference ({−2,−1,0,+1,+2} SD on CL, Vc and Vp) found an objective lower by more than 1e-6.
- Hughes, the five starts of v3.14.0: **7 missed** on seed 20261113 and **6** on held-out seed 31415. The fitted
  clearance was up to 49.3% from the lower minimum's. The shipped nine starts: **0 and 0**, and they never beat the
  reference.
- Goti: 0 missed before and after on both seeds; its "two solutions" flags are identical before and after.
- Hughes "two solutions fit" flags rise from 0 to 7 and 8 per 10,500 fits (at most 3 per 1,500 in a design).
- **The parity corpus's Hughes case** (fixture 1: fictional F 48 y, 198.1 kg, SCr 1.99, 2.5 g q24h, peak 44.13,
  trough 6.37 mg/L): CL 4.673 → 3.185 L/h, Vp 49.7 → 556.3 L. The current regimen's AUC₂₄ reads 535 → 785, and the
  advice changes from 750 mg q8h (AUC₂₄ 481) to 1500 mg q24h (471), with the two-solutions note and confidence
  capped at Low (R40).
- **The lower minima the fit now adopts sit at extreme Vp:** eta Vp 2.06 (fixture 1, 556.3 L) and 1.85 (fixture 6,
  324.4 L), 8× and 6× the typical value. They are MAP-correct, not necessarily more plausible: the review found the
  lower minimum nearer the truth about half the time. The note discloses the other solution.

**The Hughes ranges (Task 18).** Hughes 2024 Table 1, p. 578, development dataset (n = 83), Range: CrCl on
fat-free mass 13.0–255 mL/min, weight 91.6–218 kg, BMI 40–70.3, height 122–190 cm, age 24.2–89.3 years, SCr
0.40–2.51 mg/dL. The review's patient (25 M, 200 kg, 185 cm, SCr 0.5) has CrCl on FFM 306.8, shown as 307.

**The early band (Task 19; `docs/audit/uncertainty-by-model.cjs --early`, outputs in `docs/audit/task19/`).**
Seeds 7, 11 and 23 at n = 1,500 each, held-out seed 31; one load of 25 mg/kg (at most 3,000 mg) then 1 g q12h.
The early rows (10th and 90th percentiles of true/estimated AUC₂₄, as −lo / +hi):

| Model | 1 level | 2 levels | 3 levels | Steady-state rows (1 / 2 / 3) |
|---|---|---|---|---|
| Buelga | −29 / +38% | −26 / +38% | −21 / +28% | −21/+23, −18/+18, −17/+18 |
| Goti | −38 / +59% | −38 / +58% | −34 / +55% | −24/+50, −21/+40, −19/+40 |
| Hughes | −26 / +36% | −24 / +36% | −23 / +33% | −18/+28, −17/+26, −17/+25 |

- **Coverage of each early row in its own design:** 79.4–80.5% on the pooled seeds, which is in-sample (the rows are
  those seeds' percentiles); 77.9–81.9% on the held-out seed, which is the evidence. In the review, Hughes early
  designs on the old row were covered 64.7–68.0%.
- **Under the app's own choice of row** at the chosen thresholds, every criterion design (one, two and three levels
  after a load; two after a load then a steady-state trough; one, two and three steady-state troughs; a trough
  before dose 4; troughs before doses 3 and 4) is covered **76.0–83.9% pooled and 76.3–83.3% held-out**. The
  admissible thresholds were Buelga 0.85–0.95, Goti 0.775–0.85 and Hughes 0.525–0.775; each chosen value is the one
  whose worst design is nearest 80%. A first trough before dose 4 is covered 80.9–83.3%, against 69.7–71.1% on the
  steady-state row alone. The mixed course read 88.8–91.7% on the early row before R47, 76.0–81.3% now. Two
  unloaded designs, reported and not tuned to, cover 76.9–82.5%.
- **Decision flips** (`--decisions`; the steady-state row, the answer before D27, against the app's row on the same
  fit, each patient on 1 g q12h): **9,669 of 148,500** answers differ (11 designs × 4,500 × 3 models): 6,700 change
  to a different change, 2,814 change to continue, 155 continue to change. A change with fewer in-range dots than
  continuing ("never worse") occurs 0 times. The all-early grid (`docs/audit/probe-early-band-decisions.cjs`, every
  fit read as early) differs on 9,267 of 47,376.
- Example (fictional, Hughes, trough before dose 4): CL 3.53 L/h, AUC₂₄ 566. On the steady-state row the current
  regimen is 12/20 and 1.75 g q24h gives 15/20, so it changed; on the early row it is 11/20 and nothing gives two
  more, so it is continued.

**The Hold (Tasks 21b–21d; `docs/audit/probe-hold-rate.cjs`, outputs `docs/audit/task21b/probe-hold-rate.txt`, seed
2111, and `probe-hold-rate-seed31.txt`, held-out).** n = 1,000 per cell; each model's own prior and residual error;
fitted through the shipped `mapFit` → `regimenDecision` → `firstDosePlan` or `noSolutionHold`; "true" is the
patient's own level at the time held. Fired is a share of patients; true and false are shares of the Holds fired.

| Model | Design | Holds before U5 (true / false) | Under U5 + U6a: Holds (false) | Cautions (false) |
|---|---|---|---|---|
| Buelga | steady-state trough | 24.3% (77.4 / 22.6%) | unchanged | 0 |
| Buelga | trough and peak | 26.2% (75.6 / 24.4%) | unchanged | 0 |
| Buelga | one level after the load | 12 (5 / 7) | 4 (2) | 8 (5) |
| Buelga | two levels after the load | 6 (1 / 5) | 1 (1) | 5 (4) |
| Goti | steady-state trough | 49.5% (77.8 / 22.2%) | 44.5% (18.2% false) | 50 (29) |
| Goti | trough and peak | 49.4% (79.4 / 20.6%) | 43.9% (18.0% false) | 55 (23) |
| Goti | one level after the load | 7 (0 / 7) | 0 | 7 (7) |
| Goti | two levels after the load | 6 (0 / 6) | 0 | 6 (6) |
| Hughes | steady-state trough | 20.0% (74.5 / 25.5%) | unchanged | 0 |
| Hughes | trough and peak | 19.9% (72.9 / 27.1%) | unchanged | 0 |
| Hughes | one level after the load | 7 (1 / 6) | 2 (1) | 5 (5) |
| Hughes | two levels after the load | 23 (4 / 19) | 2 (1) | 21 (18) |

- The Goti steady-state cautions are U5's; the after-load cautions are U6a's. On steady-state designs the false
  Holds are mostly near misses: a true level under 15 in 1.0–5.0% of Holds. Missed Holds (true ≥ 20, no Hold) are
  3.0–9.0% of patients there.
- The cautions include real highs: on Goti 21 of 50 (one trough) and 32 of 55 (trough and peak) had a true level of
  20 or more, which is why the line asks for a level rather than saying nothing.
- An unloaded first dose (1 g, one level 2–11 h after it) reached 20 mg/L at the next dose in 0 of 1,000 patients per
  model, so U6a rarely meets that case.
- The remaining after-load Holds are R55's fitted-basis Holds and measured Holds whose level falls after the first
  dose plus the answered interval (for example a level at 8–11.5 h on a q8h answer).
- Held-out seed 31 agrees: Goti steady-state Holds 49.7% → 45.9% (false 20.1% → 16.6%) and 48.1% → 43.1% (18.3% →
  17.2%); after the load, Buelga 9 → 4 and 4 → 1, Goti 10 → 0 and 10 → 0, Hughes 2 → 0 and 17 → 2.
- Not modelled: `finalizeDecision` (ruling 3), dialysis, planned rows (but for the late designs below) and chosen
  times.

**R59 and U7 in the probe (the final review's fix wave; both seeds regenerated).** The last columns of the outputs are
now the shipped rule (U5, U6a bounded by U7, R59), and a new column counts the U7 Holds: a measured level alone, drawn
in the first interval more than 12 h after the first dose (a U6a caution before U7).
- **Designs whose levels fall within 12 h of the first dose** (load-one 6–10 h, load-two about 3.5–4.5 h and 11.5 h,
  dose-one 2–11 h) and the steady-state designs: every table cell is identical to the earlier output on both seeds,
  and the U7 column is 0 everywhere, except the cells R59 moves. There a Goti `fitted-first` caution is now a Hold:
  seed 2111 Goti load-two (U6 cautions 6 → 5, Holds 0 → 1, a false one); seed 31 Goti load-one (10 → 9, 0 → 1, true)
  and load-two (10 → 9, 0 → 1, true).
- **The late-first-interval designs** (the final review's recommendation; `late-q24`: a 25 mg/kg load at 0 h, 1 g
  planned at 24 h, one trough-timed level at 23.5 h, now 23.75 h, SCr 1.5–3.0 mg/dL; `late-q48`: 1 g planned at 48 h,
  the level at 47.5 h, now 47.75 h, SCr 2.5–5.0; judged at the planned dose). n = 1,000 per cell:

  | Model | Design | Holds (false) | of which U7 Holds (false) | Seed 31: Holds (false); U7 (false) |
  |---|---|---|---|---|
  | Buelga | late-q24 | 35 (24) | 21 (20) | 55 (40); 34 (29) |
  | Buelga | late-q48 | 28 (19) | 12 (10) | 26 (15); 13 (10) |
  | Goti | late-q24 | 52 (40) | 42 (36) | 56 (36); 43 (31) |
  | Goti | late-q48 | 30 (27) | 26 (24) | 23 (20); 20 (19) |
  | Hughes | late-q24 | 78 (48) | 50 (39) | 80 (49); 53 (41) |
  | Hughes | late-q48 | 59 (32) | 30 (22) | 48 (31); 22 (15) |

  (Goti's Holds exclude its U5 cautions: 9 and 12 on seed 2111, 3 and 4 on seed 31.) **U7's Holds here are mostly
  false: 68–95% of them on either seed**, a true level under 20 at the planned dose. Many are near misses (a true level
  under 15 in 0–41% of each cell's Holds; the outputs' "false, true < 15" column), and the prevalence of a true level
  of 20 or more at that dose is low (2–6% of patients), so a single level's residual error decides many of them.
  U7 is the user's ruling and is shipped as ruled; these figures are recorded for the user (see "Open questions").

**The guideline comparison's numbers (Task 21).** A search of the repository's documents, the clinical
instructions and the local literature found no source for the 2,500 mg cap or the CrCl cut-points 90/50/30/15 (the
instructions' own table differs; Goti 2018's only 2,500 mg is a loading nomogram maximum). Both are now
PREFERENCE. The cap binds from 175 kg (15 × 175 = 2,625, rounded to 2,750); 174 kg gives 2,500.

### Engine parity against v3.14.0 (`b410477`)

`node docs/audit/engine-parity.cjs --ref b410477`: **225 calls, 23 differences**, all deliberate:
- **`mapFit`, 12 entries (Task 17).**
  - `mapFit.1` (Goti, one level) eta 0/1/2: 0.1315961262 → 0.1315961402, −0.0492413041 → −0.0492413124,
    0.0183551087 → 0.0183551258. `mapFit.4` (Goti, two levels) eta 0/1/2: 0.1865996642 → 0.1865996689,
    −0.3119150186 → −0.3119149743, 0.0148630951 → 0.0148630904. A Vp start reached the same minimum about 1e-15
    lower in objective; clearance moves in the eighth significant figure. Optimiser noise, no clinical effect.
  - `mapFit.5` (Hughes, a battery case added in Task 17) eta Vp −0.2376764369 → −0.2376764280: the same minimum.
  - `mapFit.6` (the corpus Hughes fixture 1, added in Task 17) eta CL 0.7096 → 0.3263, eta Vc −0.1589 → −0.1486,
    eta Vp −0.3550 → 2.0599, objective 16.7789 → 16.6612, and `alternative` null → the old minimum (dObj 0.118, CL
    ratio 1.467). The lower minimum, with the second solution disclosed.
- **`solveTwoLevelsPK.t12`, 2 entries (Task 21, one ln 2):** 7.998301306688413 → 8 for the first-dose and
  steady-state bases. The Trough module's half-lives rise by 0.0212%, so a t½ shown to one decimal can move 0.1 h
  at a rounding edge (8.2483 h read "8.2", now 8.2500 reads "8.3"). No dose, interval, hold or level time reads
  these values.
- **`computeGuidelineDose().capped`, 5 additive entries (Task 21, R50):** undefined → false for each battery patient
  (the heaviest, 130 kg, gives 1,950 mg). No existing value moved.
- **`findOptimalDose().highestAny`, 4 additive entries (Task 21b):** CL 4.2, V 60, q48h → 2 g q36h (AUC₂₄ 317.5);
  CL 9.7, V 55, q24h and q48h → 2 g q18h (274.9); CL 0.9, V 85, q8h → null. The regimen behind `highestAucAny`, so
  the alarm can name it. `highestAucAny` and the reason text are unchanged.
- **Not in the corpus:** `runBayesian`, `regimenDecision` with a row, `firstDosePlan`, `noSolutionHold`,
  `holdBasisOf`, `firstIntervalLevel`, `troughHold`, `nextLevelValue` with a fit. SUITE 45, the probes above and the
  browser checks are their record. No other task changed the count (each task report's parity run). The final
  review's fix wave reads 0 differences against `3032fbd` and the same 23 against `b410477`.

### Verified (2026-11-15, Task 22a, branch head before the final review)

- `node phase2d_validation.cjs`: **617/617**, and 617/617 under `TZ=Pacific/Auckland`.
- `node phase3_simulation.cjs`: **21/21**. `node phase4_regimen_validation.cjs`: **49/49**.
- `node phase2d_comprehensive_validation.cjs`: only scenarios 3 and 4 fail, by design, with D26's figures: scenario
  3's MAE 344.2 against 260; scenario 4's MAE 351.3 against 200, improvement 14.6 against 15 and coverage 38.0%
  against 45%. Scenario 6's dose attainment is unchanged at 75.2%.
- `node docs/audit/mutation.cjs`: **60 of 60 killed**, exit 0.
- Browser flows under the CSP: **221/221**, 0 console problems.
- Engine parity against `b410477`: the 23 differences above.
- JS syntax check: OK.

### Verified after the final review's fix wave (2026-11-15)

- JS syntax check: OK. `node phase2d_validation.cjs`: **621/621**, and 621/621 under `TZ=Pacific/Auckland`.
- `node phase3_simulation.cjs`: **21/21**. `node phase4_regimen_validation.cjs`: **49/49**.
- `node phase2d_comprehensive_validation.cjs`: only scenarios 3 and 4 fail, by design, with the same figures (344.2;
  351.3, 14.6, 38.0%); scenario 6 75.2%.
- `node docs/audit/mutation.cjs`: **63 of 63 killed**, exit 0.
- Browser flows under the CSP, run alone: **223/223**, 0 console problems.
- Engine parity: 23 against `b410477` (the list above), 0 against `3032fbd`.

### Known limits (recorded, not changed)

- **Haemodialysis was not simulated.** Neither the steady-state nor the early uncertainty rows were simulated on
  haemodialysis; Goti-HD reads the Goti rows by the same test at Goti's threshold, and on dialysis the long fitted
  half-life puts most recent levels on the early rows (R46). The hold-rate probe simulated no dialysis, which is
  why U5 and U6a exclude Goti-HD (R53, R55).
- **U6a depends on the course being entered completely.** With only the latest dose entered, a high level after it
  reads as a first-interval level and gives the caution, not a Hold.
- **U6a's reach depends on the answered interval.** On short intervals fewer levels count as before the second
  dose. On long ones (q24h–q48h) it used to cover levels drawn late in the first interval, beyond the probe's
  evidence; U7 bounds it to 12 h after the first dose (the final review's I2).
- **Age is entered in whole years.** A 24-year-old is flagged as below Hughes' 24.2 (the strict, cautious
  direction).
- **The ω² Vp constants** differ from ln(CV² + 1) in the fourth decimal (Hughes 0.4974 against 0.4976, Goti 0.2824
  against 0.2822): within the papers' printed precision, not changed.
- **`SS_FRACTION_EARLY`'s Goti value, 0.775,** sits at the lower edge of its admissible range, and Goti-HD inherits
  it.
- **The early fit's Next line** computes its headline gain for a steady next level; only the detail names the time
  from which that holds.
- **The forest plot** applies the active fit's early flag to every model's row; each model's own half-life could
  disagree. Presentation only.
- **A refusal with a projection** can time a Hold where `noSolutionHold` says "recheck" (pre-existing). (R57's why
  line, which said "sooner" without checking a same-step crossing, went with R59.)
- **Under a caution, a short projected interval** draws doses from now while the carried level is still 20 or more;
  the projection note now repeats the caution beside them.
- **Wording and display:** the PD goal band's top edge is unlabelled when the top tick takes its place (the goal is
  in the sub-line); print shows a whole-number SCr with one decimal ("1.0" for a typed "1"); engine flag strings keep hyphen ranges
  ("400-600"); announcements and aria-labels keep "AUC24" (spoken text); the failure line on a programmatic
  date-and-time path names the hidden host; the shared Undo slot is cleared by any run, save or load (D24).
- **Code:** `Object.hasOwn` needs Safari 15.4, Chrome 93 or Firefox 92 or later; `hdRedistributionWindowH` moved
  by one unit in the last place when ln 2 was unified (no practical effect); `actionsFooterInit` has no fallback
  without `ResizeObserver`; CI's Node 22 needs a manual bump when it leaves LTS.
- **Tests:** a few local-time date fixtures remain in `phase2d` (they pass in three time zones); the mutation
  script's timeout and empty-selection paths are checked by hand, not by a test of the script; the browser theme
  check inks only the profile canvas.
- **For the clinical reviewer:** the comparison line's 15 mg/kg and its "ASHP/IDSA 2020" attribution could not be
  checked locally (Rybak 2020 is not in `Literature/`). Both are display only.
- **The Trough tinkerer** now refuses 4,001–6,000 mg, which it used to accept, and the AUC Tinkerer's spinner maximum
  is 4,000 (was 4,500), as every dose field (`INPUT_LIMITS.dose`). It is a what-if tool, never a recommendation.

### Open questions for the user

1. **Should a Hughes out-of-population line also lower the confidence rating?** Shipped: the line only.
2. **Should an in-range regimen judged on the early row get ruling 3's protection?** On the least informative data,
   near the band's edge, the early row turns some continues into changes (155 of 148,500 simulated answers).
3. **U7's late first-interval Holds are mostly false in the probe** (68–95% of them in the late-q24 and late-q48
   designs; "Measured" above). Shipped as ruled: a Hold. Should a level drawn more than 12 h after
   the first dose and before the second keep U7's Hold, or would the user rather see the probe's figures change the
   window?

The two questions the probe raised during this release were answered by the user on 2026-11-15: Goti's fitted-only
Hold (U5) and the measured Hold from a level drawn soon after the first dose (U6, U6a, bounded by U7 after the final
review).

## D28 — Release 3: dialysis. One renal-replacement selector, CRRT and hybrid references, a level-based CRRT answer, and a haemodialysis reading from your settings (2026-11-17, v3.16.0)

**Asked.** Release 3 of `docs/superpowers/plans/2026-11-14-review-fixes-and-dialysis.md`, detailed in
`docs/superpowers/plans/2026-11-16-release-3-dialysis.md` (Tasks 23–30). The source is a dialysis research report
the user commissioned, which lives outside this public repository. Branch `v3.16.0-dialysis`, cut from the released
v3.15.0 (`bcee5dd`). Every number below comes from the unit test, browser check or mutant named beside it, from a
committed script under `docs/audit/`, or from a command run for this record.

**Not clinically validated.** Nothing in this release has been validated clinically. Passing tests, a hand-checked
row and a verified citation show that the code does what it says; they do not show that what it says is right for a
patient. Every answer here is advisory and needs a clinician's review.

**What was wrong.** Three gaps in v3.15.0, read from the code path:
1. **A CRRT patient was fitted silently as an ordinary patient.** There was no CRRT input in either module. The only
   statement was one sentence inside the very-low-clearance advisory, which appeared only when Cockcroft–Gault was
   under 10 mL/min. Above that threshold a patient on CRRT was fitted on a creatinine-derived clearance with no
   warning. On CRRT, creatinine is itself removed by the circuit, so that clearance describes the machine as much as
   the patient.
2. **A hybrid session (SLED or PIRRT) could only be typed as haemodialysis.** A session row had a start and a length of
   0.5–12 h and no type. A hybrid session of 12 h or less therefore received the whole intermittent-haemodialysis
   answer: a prior built on high-flux intermittent dialysis, the Rec 13 table and the 15–20 mg/L pre-dialysis target.
   None of the three has a source for hybrid therapy. A longer session could not be entered at all.
3. **Daily and extra sessions passed without comment.** The schedule generator offers "every N days" down to N = 1.
   Goti's dialysis covariate is a yes/no flag, and Rybak 2020 Rec 13's maintenance doses are for thrice-weekly
   administration. A daily course was fitted with no caution.

**Smaller findings acted on.** The pre-dialysis target cited Hui 2019's introduction rather than the guideline (now
Rybak 2020 Rec 14, C-III; Task 29). The guideline comparison's 15 mg/kg had no recommendation number (now Rec 1, A-II; R105).
The weight-based tables had a 3,000 mg cap and no local maximum, unlike PD (U10). The README's "Not implemented" list
did not match `CLAUDE.md`'s (Task 29 reconciles them, and 46.83 compares the two).

### The user's rulings that bind it

From 2026-11-14 (the master plan's rulings 5–7):
- **5.** CRRT is a guard, then the guideline reference, then a level-based answer. No Bayesian model.
- **6.** Hybrid therapy is a guard and the reference only. Sessions may run to 24 h.
- **7.** The Trough module gains a level-based haemodialysis reading driven only by browser-stored settings, shown
  beside the model's answer.

From 2026-11-16:
- **U8.** The D-j defaults stand. No dialyser or therapy descriptor. More than three haemodialysis sessions in any seven
  days is a caution only. A fit across a change of modality is refused and the course restarts. The pre-dialysis
  target stays 15–20 mg/L. One five-way selector replaces the checkboxes.
- **U9.** The CRRT goal is the PD presets (10–15, 15–20, custom), with nothing preselected and one goal control for both
  modes.
- **U10.** The CRRT and hybrid tables take a browser-only local maximum dose. The cap is the lower of
  `HD_LOADING_MAX_MG` and the local maximum, and the table says which applied.
- **U11.** The haemodialysis reading's hold level is a fourth local setting. No setting, no reading.

### What changed, task by task, and the tests that pin it

New unit tests are SUITE 46 in `phase2d_validation.cjs` (46.1–46.91, 91 tests; `EXPECTED_TOTAL` 621 → 712). New
browser checks are the 39 `D28:` checks in `docs/audit/browser-flows.cjs` (223 → 262). The mutation gate gained 57
mutants, R3-23-1 to R3-29-9 (63 → 120). Each task's new behaviour began with tests seen failing on the commit before
it. Three tests could not fail first, by design: 46.44 is a parity guard (P4); 46.64's failing evidence is mutant
R3-27-11; and 46.79 pins a case that was already right beside its fix, 46.78. The final review's fix wave added 46.92–46.98, R3-F-1 to
R3-F-7 and four browser checks (719, 127 and 266; see "The final review and its fix wave" below).

**Task 23 — one renal-replacement selector** (`20b313c`, fix round `ec06c4f`).
- `RRT_KINDS = ['none','ihd','hybrid','crrt','pd']`. One `<select>`, "Renal replacement", in each column's patient
  section (None; Intermittent haemodialysis; Hybrid (SLED / PIRRT); CRRT; Peritoneal dialysis). It replaces `#t-hd`,
  `#b-dial` and `#b-pd`. `setRrt(kind)` is the one writer: both selects, `state.rrt` and `bState.rrt` (always equal),
  the Trough mode and the AUC tile.
- `bState.dial` is derived, `=== (rrt === 'ihd')`, so `gotiPopPK(…, dial)` and every engine reader are unchanged.
- Routing. **AUC Precision:** CRRT refuses before anything is fitted ("On CRRT — no model here describes it"), with a
  button to Trough-based · CRRT. Hybrid refuses the haemodialysis answer. On haemodialysis, any tile but Goti 2018 · HD
  refuses ("only Goti 2018 · HD carries dialysis"), with a button selecting it. PD keeps its refusal. **Trough
  module:** each kind has its own mode. While `rrt` is not None the four creatinine-based mode buttons are
  `aria-disabled`, with one line: "Not used on <modality>. Set Renal replacement to None to use it."
- Profiles: `core.rrt` is saved (and `core.hd` for older readers). A profile without it maps through `rrtOf` (a PD form
  → pd; `core.hd` or `demographics.dial` → ihd; else none). `validProfile` refuses an unknown `core.rrt`, never
  repairing it. Either Clear sets None.
- Fix round (review Important 1, Review Focus 1): an AUC refusal is removed when the selector or the tile changes.
  R74: a legacy profile carrying both a PD form and a haemodialysis flag is refused on load.
- Pinned by 46.1–46.14, mutants R3-23-1 to R3-23-6, and 11 `D28:` checks (each kind follows across the columns; CRRT
  and hybrid refused under every tile; the unavailable buttons; Review Focus 2's Buelga profile on haemodialysis loads
  to the refusal; 375 px).

**Task 24 — typed session rows, hybrid sessions to 24 h, the sessions-per-week caution** (`b7a897e`).
- Each session row carries `type ∈ {ihd, hybrid}`, defaulting to the renal replacement in force.
  `INPUT_LIMITS.hybridHours` is 0.5–24 h beside `hdHours` (0.5–12, unchanged).
- A haemodialysis row over 12 h is refused with the words "prolonged therapy: set Renal replacement to Hybrid (SLED /
  PIRRT)". A row typed for one modality under another is a blocking error naming the row.
- `parseBayesSessions(rrt)` is the one reader of the rows (R75). The hybrid refusal reads them so the reference can name
  each session's end; nothing is fitted.
- `HD_SESSIONS_PER_WEEK_CAUTION = 3` (sourced: Rybak 2020 Rec 13, B-II; the caution's instruction is Rec 14's B-II
  sentence). `sessionsPerWeekMax` counts session starts in any seven calendar days (R77). On Goti-HD, more than three
  is one caution that cites Rec 13 and Rec 14 and says it changes no number.
- Pinned by 46.15–46.24 (46.20 proves every number is identical with the caution suppressed), R3-24-1 to R3-24-7 and
  five `D28:` checks.

**Task 25 — guideline references for CRRT and hybrid therapy, and the local maximum** (`6223308`).
- Twelve constants from the verified table below. `doseCapOf` and `cappedWeightDose` are the one cap rule and the one
  rounding, which PD's load now calls too (byte-identical, 46.29).
- `rrtReferenceDoses(kind, kg, localMax)` returns `null` for a weight missing or outside `INPUT_LIMITS.weight`, and the
  screen says "No guideline reference without a weight" (Review Focus 5). `rrtReferenceHTML` shows each cell with its
  mg/kg, marks a capped cell, and names the cap that applied: "at most 3 g (Rybak 2020, Rec 11)" or "(your setting)".
- CRRT: the table applies at an effluent of 20–25 mL/kg/h. An entered rate is said as mL/kg/h and inside or outside;
  outside, "the guideline gives no figure for this rate; the dose is not scaled". Then "First level within 24 h; later
  doses and the interval follow levels", and the footer "AUC-targeted work since 2020 supports lower daily maintenance
  than this table".
- Hybrid: grade B-III; the load without waiting for the session to end; maintenance "after each session ends, or in its
  final 60–90 min"; levels guide every later dose; a level during a session or within 2 h of its end reads falsely
  low; "No pre-session target has been validated for hybrid therapy". No 15–20 band appears on a hybrid screen (R81).
- `vanco.rrt.local` holds the local maximum (R63). A Clear control removes it, and a Clear is added to PD's settings
  (a deferred Release 1 item).
- The session section's copy under hybrid is its own ("Hybrid sessions", "Session N", a hint that nothing is fitted or
  charted). Under Task 24 it read as haemodialysis, which `CLAUDE.md` forbids implying.
- Pinned by 46.25–46.38, R3-25-1 to R3-25-12 and six `D28:` checks. Fictional 70 kg: CRRT loads 1,500 and 1,750 mg,
  maintenance 500 and 750 mg q12h; hybrid maintenance 1,000 mg; 140 kg caps the 25 mg/kg load at 3,000 mg.

**Task 26 — one interval solver and one goal pick, shared; PD unchanged** (`ed28fd2`).
- `solveIntervalK`, `pickGoalStep` and `peakEquationDose` were extracted from PD. PD, CRRT and the haemodialysis
  reading call them (rule 2). `PD_K_FLOOR` (1e-4, a search bound, not a clinical constant) names the old
  `PD_K_SEARCH[0]` (R86).
- 46.44 is a parity guard (P4): 58 `pdAnswer`/`pdIntervals` calls, digests generated from the released `bcee5dd`. It
  passes before and after by design. Its scripts are in `docs/audit/pd-parity/` (R87: 9 significant digits, so a last
  bit on another Node version cannot fail it falsely).
- Pinned by 46.39–46.44 and R3-26-1 to R3-26-3. SUITE 41 (PD) passes unchanged.

**Task 27 — a level-based CRRT answer, Trough-based · CRRT** (`e8dad7f`, fix round `c35e618`).
- Form: modality; circuit runs (start, and stop or blank while running); effluent rows (from, mL/h, optional modality);
  residual urine band (recorded and printed only); volume basis (nothing preselected, R62); the goal (U9, P2); doses,
  levels, give-at and next draw.
- `crrtAnswer` reads the decline between this patient's own levels, level to level (R90). An interval is used only when
  one circuit run covers it at one rate and modality and neither level was drawn within `POST_DISTRIBUTION_MIN_H`
  (1 h, Rybak 2020 Rec 2a, A-II; R105) of an infusion's end.
- The projection holds only while the circuit runs as it did when the decline was measured: one run must cover from the
  end of the last used interval to the next draw (R91 revised), with no setting change since. Otherwise the answer is
  "Draw a level: the circuit stopped at … since the decline was measured" (Review Focus 3), or the rate or modality
  that changed.
- Rows run from 0 to the lower of `DOSE_MAX_PER_DOSE_MG` and the local maximum, in 250 mg steps, each with the expected
  level at the next draw as a range. The pick is `pickGoalStep`. No AUC is reported (R61). No creatinine, CrCl, model or
  effluent scaling: 46.57 reads the function text. Every answer prints the modality and effluent as recorded.
- States: the reference (no level), a named refusal, `need-level`, `dose`, `no-dose`. Refused by name: no weight, no
  goal, no basis, no circuit start, no modality, no effluent rate (R89), a level inside an infusion, the next level too
  soon, overlapping runs (R93), a level dated in the future (R94) and a run that stops before it starts (R95b).
- Fix round: the reviewer's I1 (overlapping or open runs crossed an unrecorded stop), I2 (a stop and restart between the
  measured decline and the starting level still dosed), I3 (a future level was projected) and I4 (the mixed-setting
  guard was untested).
- Pinned by 46.45–46.64, R3-27-1 to R3-27-11 and seven `D28:` checks (a full course by keyboard to a dose; a stop an
  hour ago gives "Draw a level"; print; 375 px). The decline row was hand-checked by the reviewer (k 0.030081 h⁻¹, every
  row within 1e-4 mg/L).

**Task 28 — a peak-equation haemodialysis reading from your settings, Trough-based · HD** (`c47b804`, fix round
`fd36711`).
- Four settings on `vanco.hd.local`: fraction remaining after the session (between 0 and 1), target peak, volume per kg
  and hold level. They are validated, a blank keeps the stored value, and a Clear removes them. **The repository ships
  no value for any of them** (46.73 reads `hdLocalSettings` and `hdReading` and allows no digit but 0 and 1).
- `hdReading`: post = pre × fraction; V = volume per kg × weight; dose = `peakEquationDose(V, peak, post, cap)`; a hold
  at or above the hold level. The cap is the lower of 2 g and the shared local maximum (R99).
- Refused: a level drawn at or after the session's start, before the previous session ended, or within
  `RRT_NO_SAMPLE_AFTER_SESSION_H` (2 h) of its end (R67); a future level (R96); session times that disagree. With no
  previous session entered it reads, with a caution that the 2 h check was not made.
- The screen keeps the existing pointer to Goti 2018 · HD first in every state. The reading is titled "Peak-equation
  reading (your settings)", says it is not a model's answer and sits beside Goti-HD, never instead of it, and marks every
  setting "(your setting)". It has Print but no Copy summary, and its form is not saved in profiles (R97).
- Fix round (I1): a zero dose is worded by its cause, the estimate at or above the target, or a top-up under 125 mg that
  rounds to no dose.
- Pinned by 46.65–46.79, R3-28-1 to R3-28-9 and eight `D28:` checks. Fixture settings (0.65, 25, 0.7 L/kg, 25),
  labelled as fictional, live in the test files only (R98): pre 18 mg/L at 80 kg gives post 11.7, V 56 L, 750 mg.

**Task 29 — citations, notes and the not-implemented lists** (`33fd6c9`, R101 `ee1321b`).
- The pre-dialysis target cites Rybak 2020 Rec 14 (C-III); Hui 2019 is context, not the source. The sessions caution's
  comment gives Rec 14's monitoring sentence its own grade, B-II (R80). The guideline comparison's 15 mg/kg cites Rec 1
  (A-II; R105); its 2,500 mg cap and CrCl cut-points stay PREFERENCE.
- `severeRenalNote`'s "CRRT is not modelled here" became one line pointing to the selector.
- R83: `CRRT_FIRST_LEVEL_WITHIN_H` and `RRT_NO_SAMPLE_AFTER_SESSION_H` say "guideline text, not separately graded".
- R84 and R101: a local maximum (CRRT, hybrid, HD and PD) must lie in 250–4,000 mg, at least one dispensing step and
  within `INPUT_LIMITS.dose`. Outside it nothing is stored and the status line says why.
- R95a and R100: one constant, `FUTURE_LEVEL_TOLERANCE_H` (one minute, D26), read through one helper, `levelAfterNow`,
  by AUC Precision, CRRT and the haemodialysis reading.
- Pinned by 46.80–46.90, R3-29-1 to R3-29-9 and two `D28:` checks.

**Task 30 — the release.** `APP_VERSION` 3.16.0, the header and print header (SUITE 36), pinned by 46.91, which failed
first (711 of 712) and passed after the bump. 42.15, 43.12 and 45.58 accept the successor, as 42.15 and 43.12 did for
v3.15.0.

### Controller rulings, each with what it costs if wrong

Planning (P1–P5):
- **P1.** Task 23's AUC refusals render an empty `data-rrt-reference` slot that Task 25 fills. *If wrong:* one extra
  edit in Task 25.
- **P2.** U9's "one goal control" is one implementation (one builder and one handler, by mode), with the goal value held
  per mode, so a PD goal never silently becomes a CRRT goal. *If wrong:* the user re-enters a goal once.
- **P3.** Tests and browser checks naming the removed ids were rewritten to drive the selector, each listed in the Task
  23 report with its assertion kept. *If wrong:* a weakened assertion slips through (the reviewer checked each).
- **P4.** 46.44 is a parity guard that passes before and after by design, not a TDD test. *If wrong:* none.
- **P5.** 46.43 checks the pick comparison and `PD_K_SEARCH` by function text, not whole-file counts. *If wrong:* none.

During the build (R61–R102):
- **R61.** The CRRT answer reports no AUC in v3.16.0. The master plan allowed one only with a patient-measured volume,
  whose solver is deferred. *If wrong:* the user wanted a CRRT AUC this release; it can be added later.
- **R62.** The CRRT volume basis is PD's two shipped bases (Bauer 0.70 L/kg, Matzke group III 0.90 L/kg), nothing
  preselected; no CRRT-specific volume is sourced. *If wrong:* one more required click.
- **R63.** The CRRT and hybrid local maximum lives in `vanco.rrt.local`; PD keeps `vanco.pd.local`. *If wrong:* two
  settings where one would do.
- **R64.** While renal replacement is not None, the creatinine-based mode buttons are shown unavailable with a reason,
  and the selector is never reset silently. *If wrong:* an extra step to leave a modality.
- **R65.** `CRRT_NEXT_DRAW_DEFAULT_H = 24`, a PREFERENCE (rule 8), editable. *If wrong:* a different default pick.
- **R66.** The CRRT `distribution` flag is under 1 h after an infusion ends (Rec 2a, R105). *If wrong:* a usable level
  excluded, or an early one used.
- **R67.** The haemodialysis reading's sampling exclusion is `RRT_NO_SAMPLE_AFTER_SESSION_H` (2 h, the guideline text),
  not `hdRedistributionWindowH`, which needs a fit the Trough module lacks. *If wrong:* a level 2–3 h after a session
  is used.
- **R68.** Hybrid sessions stay in AUC Precision's session table, typed, so the reference can name each end; no hybrid
  answer is fitted. *If wrong:* unused input.
- **R69.** The more-than-three-sessions caution moved into Task 24, which reads typed sessions. *If wrong:* none.
- **R70.** Leaving `ihd` for any kind moves the Goti-HD tile to Goti; choosing `ihd` selects Goti-HD; a profile load
  restores its saved tile (so Review Focus 2 still refuses on Buelga). *If wrong:* a tile change the user did not
  expect.
- **R71.** 44.26b and its browser twin now expect `bState.dial` true for a `core.hd` profile under Buelga (R21 had it
  false); the load is refused before any fit, which is the safety R21 bought. The reviewer judged it not a weakening.
  *If wrong:* a weakened R21 check.
- **R72.** AUC refusals, the PD one included, clear `bState.result`, so a refused run never leaves an earlier fit current
  for print or a save. *If wrong:* none found.
- **R73.** The CRRT, hybrid and haemodialysis modes hide the creatinine and loading blocks (the PD `.not-pd` pattern), in
  Tasks 25, 27 and 28. *If wrong:* creatinine visible on a dialysis screen for a task's span.
- **R74.** A legacy profile with both a PD form and a haemodialysis flag, and no `core.rrt`, is refused on load and left
  untouched. The plan's mapping order would have read it silently as PD and given a dose; v3.15.0 gave it no answer.
  *If wrong:* the user re-saves one contradictory profile.
- **R75.** One `parseBayesSessions(rrt)` reads the rows for the course parse and the hybrid refusal; CRRT parses
  nothing. *If wrong:* none.
- **R76.** Task 24's tests take the next free SUITE 46 numbers. *If wrong:* none.
- **R77.** "Any seven days" counts calendar days, not 168 h, so a shifted thrice-weekly start or a clock change raises
  no false caution. *If wrong:* a fourth session a few hours past day 7 is missed by the caution (no number changes).
- **R78.** A row typed hybrid under None is a blocking error too. *If wrong:* one extra correction.
- **R79.** A partly typed session row marks a shown result stale. *If wrong:* an extra re-run.
- **R80.** The sessions caution's comment gives Rec 14's monitoring sentence its grade, B-II; C-III belongs to the
  15–20 mg/L target. *If wrong:* none (one comment).
- **R81.** The Trough hybrid mode also hides the PK-model and trough-target block, which shows "severe infections
  15–20". *If wrong:* none.
- **R82.** Printing AUC Precision under a CRRT or hybrid refusal prints the reference with the disclaimer; other
  refusals still print "Nothing to print yet". *If wrong:* a printed page the user did not expect.
- **R83.** `CRRT_FIRST_LEVEL_WITHIN_H` and `RRT_NO_SAMPLE_AFTER_SESSION_H` carry no grade; the guideline grades neither
  sentence. *If wrong:* none.
- **R84.** A local maximum must lie within `INPUT_LIMITS.dose`; outside it nothing is stored and the line says so (a
  g-for-mg slip, "2", would otherwise cap every cell at 2 mg). *If wrong:* one refused entry.
- **R85.** `solveIntervalK` takes an optional `why` argument for PD's unexplained-high and -low flags. *If wrong:* a
  slightly wider signature than planned.
- **R86.** `PD_K_FLOOR` names the solver's lower bound, so `PD_K_SEARCH` is read only in the solver. *If wrong:* two
  names for one bound.
- **R87.** The PD parity guard rounds to 9 significant digits, commits its scripts under `docs/audit/pd-parity/`,
  restores the time zone by assignment, and checks `crrtAnswer` unconditionally. *If wrong:* a little more test code.
- **R88.** With no level, the CRRT answer is the reference, shown before the goal and basis refusals; nothing is
  computed without a level. *If wrong:* a missing goal is named only once a level exists.
- **R89.** Three added CRRT refusals: modality missing, effluent missing, next level too soon. *If wrong:* more required
  fields.
- **R90.** CRRT intervals run level to level only; there is no field for drug given before the first recorded dose, so a
  rate needs two levels. *If wrong:* one more level before the first answer.
- **R91, as first ruled.** The projection had to lie inside one running interval from the last level to the next draw,
  stricter than the plan's give-at span.
- **R91, revised (the reviewer's I2).** One recorded run must cover from the **end of the last used interval** to the
  next draw, the same span the effluent and modality check reads. The first version let a stop and restart inside an
  excluded later interval through: the levels on either side of it were not used, yet the projection started from the
  last level as if the circuit had run throughout. The engine's contract is "the circuit still runs as it did when the
  decline was measured". *If wrong:* "Draw a level" more often.
- **R92.** The reference footer's "AUC-targeted work since 2020 supports lower daily maintenance" stays: R61 bars
  reporting a patient AUC, not mentioning the literature. *If wrong:* one sentence.
- **R93.** Circuit runs are checked against each other; a run that starts before the previous run's stop, or while it
  has none, is refused by name. An unrecorded stop is never read as continuous running. *If wrong:* one more field.
- **R94.** A CRRT level dated after now, beyond one minute, is refused by name, as AUC Precision does. *If wrong:* none.
- **R95.** (a) One named future-level tolerance; (b) a run whose stop is at or before its start is refused by name.
  *If wrong:* none.
- **R96.** The haemodialysis reading refuses a future level as R94 does. *If wrong:* none.
- **R97.** The haemodialysis reading's form is not saved in profiles and has Print but no Copy summary; it is a one-off
  reading. *If wrong:* four fields re-entered after a profile load.
- **R98.** The fictional fixture settings may appear in the test files, labelled; "the repository ships no value" means
  `index.html`. *If wrong:* none.
- **R99.** The shared local maximum is also editable from the haemodialysis settings; its Clear says it clears it for
  CRRT, hybrid and haemodialysis. *If wrong:* none.
- **R100.** AUC Precision and CRRT read the tolerance through `levelAfterNow`, not the constant spelled at each site.
  *If wrong:* none.
- **R101.** A local maximum must also be at least one dispensing step (250 mg), so a weight-based table can never cap at
  a non-dispensable 100–249 mg. *If wrong:* one refused entry.
- **R102.** A PD maximum stored by v3.15.0 outside the new bounds is still read, never dropped silently: a low one falls
  under "Local maximum ignored", a high one under the 3 g cap. *If wrong:* none.

### The guideline values, verified

Rybak MJ et al., Am J Health-Syst Pharm 2020;77:835–864, read in full text on 2026-11-16. The controller read the
guideline PDF locally (it is held in the project's literature folder, outside this public repository, because it is a
third-party paper), and verified each phrase quoted below against it. This closes D27's note that Rybak 2020 was not
available locally.

| Constant or use | Value | Source and grade |
|---|---|---|
| Guideline comparison (existing) | 15 mg/kg actual body weight, the lower end of 15–20 mg/kg q8–12h, normal renal function | Rec 1 (second sentence), A-II; Table 2 item 9 |
| `HD_LOADING_MAX_MG` (existing) | at most 3,000 mg | Rec 11, B-II |
| `HD_SESSIONS_PER_WEEK_CAUTION` | 3 | Rec 13, B-II: maintenance doses footnoted "thrice-weekly dose administration" |
| `HD_PREDIALYSIS_MIN/MAX` (existing, re-cited) | 15 / 20 mg/L | Rec 14, C-III |
| Monitoring drives dosing (the caution's instruction) | — | Rec 14, B-II |
| `HYBRID_LOAD_MG_PER_KG_MIN/MAX` | 20 / 25 mg/kg actual body weight | Rec 15, B-III |
| `HYBRID_MAINT_MG_PER_KG` | 15 mg/kg after the session ends or in its final 60–90 min | Rec 15, B-III |
| `RRT_NO_SAMPLE_AFTER_SESSION_H` | 2 h: levels during or within 2 h of a session's end "will be artificially low" | hybrid text, not separately graded |
| `CRRT_LOAD_MG_PER_KG_MIN/MAX` | 20 / 25 mg/kg actual body weight | Rec 16, B-II |
| `CRRT_MAINT_MG_PER_KG_MIN/MAX` | 7.5 / 10 mg/kg | Rec 16, B-II |
| `CRRT_MAINT_INTERVAL_H` | 12 ("every 12 hours") | Rec 16, B-II |
| `CRRT_EFFLUENT_MIN/MAX_ML_KG_H` | 20 / 25 mL/kg/h ("KDIGO-recommended effluent rates") | Rec 16, B-II |
| `CRRT_FIRST_LEVEL_WITHIN_H` | 24 ("within the first 24 hours") | Rec 16 text, not separately graded |
| `POST_DISTRIBUTION_MIN_H` | 1 h: the post-distributional peak "1 to 2 hours after infusion" | Rec 2a, A-II; Table 2 item 8a |

`harness_constants.cjs` parses every one (rule 6). 46.25 checks each source comment names Rybak 2020 and its
recommendation.

### Declined, and why

- **A Bayesian CRRT prior (the user's ruling 5).** The report's candidate was Tong 2026 (Ther Drug Monit), the only CRRT
  model with a complete stochastic specification, a large sample and a held-out test. It was declined because:
  - it is vendor-authored and has had no independent evaluation;
  - its renal clearance carries an eGFR term, a creatinine-based input that the circuit itself distorts;
  - removing its CRRT clearance while the circuit is off needs the parked event engine;
  - it would put this tool beyond what the user's practice does for CRRT.

  Ulldemolins 2026 (Crit Care) was declined as well. Its covariate forms and reference intensity are in a supplement
  not read, so it cannot be coded faithfully. Its published evaluation erred badly in patients who still passed urine
  (+81.9% in 27 patients, nearly half with 500 mL/day or more). Either would have been a fitted answer the user did not
  ask for.
- **Scaling a dose from the effluent rate.** Measured extracorporeal clearance rises less than proportionally with
  effluent, so "effluent × a sieving coefficient" overstates it at high flows. The guideline gives figures only at
  20–25 mL/kg/h. The reference says where an entered rate lies and changes no cell (46.30). The April design brief's
  unsourced CRRT numbers stay unrevived.
- **AUC in CRRT (R61).** It would need a volume measured from this patient's own rise; that solver is deferred.
- **A level-based hybrid answer (ruling 6).** The hybrid literature covers about 250 patients, of whom about 43 distinct
  patients underlie the three published models, and one B-III recommendation; no pre-session target has been
  validated. The reference names each session's end; levels decide
  every later dose.
- **Session-aware haemodialysis modelling.** Goti-HD averages dialysis and stays the model (D15). The session-clearance
  engine stays parked off `main`.
- **A dialyser or therapy descriptor (U8).** D16's decision for permeability stands. The caution about more than three
  sessions is the only new HD wording.
- **Continuous infusion.** It is still not implemented; the guideline accepts it as an alternative.

### The haemodialysis reading ships no value

The reading's form, a fraction of the pre-dialysis level remaining after the session, a volume per kilogram, a target
peak and a hold level, is a common protocol shape. Its numbers are protocol choices with no single published source, so
they are the user's own numbers, entered in the user's browser (`vanco.hd.local`) and never shipped. With any one
missing there is no reading, and the refusal names what is missing (Review Focus 4, 46.65). The reading sits beside
Goti 2018 · HD and never replaces it.

The research report also compared this tool with institutional protocols. That comparison stays outside this
repository, and nothing from it is in the code, the tests or this record. In general terms: the public protocols the
report read disagree with one another on these numbers, and cap a dose at 2 g where the guideline's loading maximum is
3,000 mg. That is why the reading takes all four numbers from the user, and why the CRRT and hybrid tables take a local
maximum (U10).

### Engine parity against v3.15.0 (`bcee5dd`)

`node docs/audit/engine-parity.cjs --ref bcee5dd`: **225 calls compared, 0 differences.** Every task's report recorded 0,
and the release head (Task 30) reads 0. The cause is structural: the corpus calls the non-dialysis engine (fits, the
optimiser, the guideline comparison, regimen detection), and Release 3 left every non-dialysis path's output unchanged
(the plan's architecture). `bState.dial` is derived from the selector with the same meaning, so `gotiPopPK` sees the same
flag. The corpus reaches no dialysis path: `crrtAnswer`, `hdReading`, `rrtReferenceDoses` and the PD solver are outside
it. Their record is SUITE 46 and the PD parity guard (46.44, 58 calls against `bcee5dd` through
`docs/audit/pd-parity/`).

### Verified (2026-11-17, Task 30a, branch head before the final review)

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **712/712**. Also 712/712 under `TZ=Pacific/Auckland` and under `TZ=UTC`.
- `node phase3_simulation.cjs`: **21/21**. `node phase4_regimen_validation.cjs`: **49/49**.
- `node phase2d_comprehensive_validation.cjs`: only scenarios 3 and 4 fail, by design, with D26's and D27's figures:
  scenario 3's MAE 344.2 against 260; scenario 4's MAE 351.3 against 200, improvement 14.6 against 15 and coverage
  38.0% against 45%. Scenario 6's dose attainment is unchanged at 75.2%.
- `node docs/audit/mutation.cjs`: **120 of 120 killed**, exit 0.
- Browser flows under the CSP, run alone: **262/262**, 0 console problems.
- Engine parity against `bcee5dd`: 0 differences.

### The final review and its fix wave (2026-11-17, rulings R103–R111)

The final whole-branch review (`bcee5dd..e3a7cbc`, 14 commits) returned "merge with fixes": one Critical, three
Important and eight minor findings. It overturned no ruling, found Review Focus 1–5 holding end to end, and found the
public-repository hygiene clean. One fix wave answered it. Every fix began with a SUITE 46 test seen failing on
`e3a7cbc`; every behaviour change has a mutant the test kills.

**C1 — a CRRT level repeated within an hour or two changed the dose, up to double (R103).** Task 27's plan read
"too-short: flag only", so `crrtIntervals` pushed `too-short` after it had decided whether the interval was excluded. An
interval of any length, zero included, was used for the rate. PD has excluded the same case since D23 ("assay rounding,
not a decline; not used"). The reviewer's case (fictional): 70 kg, Bauer, goal 15–20 mg/L, 1.5 g given 40 h ago, levels
22 mg/L 30 h ago and 14 mg/L 6 h ago. With no other level the pick is 750 mg. An extra 12.9 mg/L 1 h after the 14 gave
1.5 g; 13.6 mg/L 30 min after gave 1.25 g; the 14 entered twice at the same minute gave 500 mg.
- **Fixed:** an interval under `PD_MIN_INTERVAL_H` (12 h, the same constant and the same PREFERENCE, no new number) is
  excluded, with PD's words. Two levels at the same minute are refused by name ("Two levels at the same time", naming
  the time and both values), the rule `parseBayesCourse` applies to AUC Precision's levels. The "Draw a level" sentence
  now names a too-short interval among its reasons.
- **Pinned by** 46.92 (the reviewer's three variants: 750 mg each, or the named refusal), 46.54 (its last clause
  reversed: rule 9 asks why, and the why is the reviewer's numbers above), mutants R3-F-1 ("flag only" restored),
  R3-F-2 (no duplicate refusal) and R3-F-7 (the reason dropped from the sentence), and one browser check (a level an
  hour after the second changes no dose).

**I1 — haemodialysis rows under Renal replacement None were read as haemodialysis (R104).** Under None,
`parseBayesSessions` fell back to haemodialysis, so haemodialysis-typed rows were accepted where hybrid rows were a
blocking error (R78). The reviewer reproduced it by real clicks: AUC Precision on Goti-HD with two sessions answered
"750 mg IV after HD"; "Clear all fields" in the Trough column set both columns to None and moved the tile to plain Goti,
keeping the sessions; Run then gave "750 mg IV q48h · AUC₂₄ 549 · Within target", a dialysis patient fitted off
dialysis.
- **Fixed:** under any kind but haemodialysis or hybrid, every session row is a blocking error naming the row and the
  selector: "HD session row 1 is typed haemodialysis while Renal replacement is None." A row saved before D28, with no
  type, is the same.
- **Pinned by** 46.93 (the parse, then the real `clearWithUndo('trough')`, the sex chosen again and a run: refused, no
  regimen; on `e3a7cbc` the same steps print 750 mg IV q48h), mutant R3-F-3 (R3-24-2's find string gained the new
  clause), and one browser check by real clicks. SUITE 34.1, 34.2 and 35.22 parsed haemodialysis sessions with the
  shared state left at None; their setup now says the patient is on haemodialysis, their assertions unchanged.

**I2 — two citations used Table 2 item numbers, 8a and 9, as recommendation numbers (R105).** The project cites Rybak 2020's section-summary numbers
(`HD_LOADING_MAX_MG`'s note: Table 2 prints Recs 10 and 11 as item 12). The controller verified the text: the
post-distributional peak "at 1 to 2 hours after infusion" is **Rec 2a** (A-II, Table 2 item 8a), and "15 to 20 mg/kg
(based on actual body weight) administered every 8 to 12 hours … normal renal function" is **Rec 1**, its second
sentence (A-II, Table 2 item 9). Re-cited in `index.html` (`POST_DISTRIBUTION_MIN_H`, the CRRT "How this works", the
guideline comparison and `computeGuidelineDose`), `CLAUDE.md`, the README history row and this record, with the source
tests moved: 46.81 now reads Rec 1, and 46.94 checks Rec 2a on screen and that no Table 2 number is cited as a
recommendation in those four files. Values and grades are unchanged; R66's ruling stands under its new number.

**I3 — the Trough placeholder promised CrCl and an AUC₂₄ regimen on dialysis screens (R106).** Off None the result area
read "Population PK — CrCl, clearance, volume, half-life · A maintenance regimen against an AUC₂₄ of 400–600 mg·h/L",
since D23 on PD too. `setCalcMode` now writes a lead and list per mode (`RESULTS_PLACEHOLDER`,
`syncResultsPlaceholder`): PD, CRRT, haemodialysis and hybrid each say what they give and promise neither; None is the
shipped text, held equal to the markup by 46.95. Pinned by 46.95, mutant R3-F-4 and one browser check (CRRT).

**Minors fixed in the wave.**
- The CRRT "Draw a level" sentence printed "(unexplained-high)": `CRRT_FLAG_WORDS` had no entry for it (the table
  words it with the volume). Every flag `crrtIntervals` can set now has words. 46.96, mutant R3-F-5.
- **R107:** with one level the CRRT answer is "Draw a level" and now also shows the Rec 16 reference under its lead, so
  "Until two levels … the guideline's reference follows" is true. Sourced content, no new number. 46.97, mutant
  R3-F-6, one browser check.
- Changing the course Modality select rewrites every interval's modality, so no change is ever seen. The select now
  carries a hint: "A later change goes on an effluent rate row, with the time it changed: changing it here rewrites
  every interval, so the change is not seen." No behaviour change. 46.98 and the CRRT browser check.

**Counts.** SUITE 46 gains 46.92–46.98 (`EXPECTED_TOTAL` 712 → 719). The mutation gate gains R3-F-1 to R3-F-7
(120 → 127). The browser flows gain four `D28` checks (262 → 266). `harness_constants.cjs` now parses
`PD_MIN_INTERVAL_H` (rule 6).

**Controller rulings from the final review, each with what it costs if wrong.**
- **R103 (C1, a plan defect in Task 27).** CRRT excludes an interval under `PD_MIN_INTERVAL_H`, as PD does, and refuses
  same-minute duplicate levels by name: a recheck within assay imprecision must never double a dose. *If wrong:* "Draw
  a level" when CRRT levels are under 12 h apart; the user may later rule a shorter CRRT spacing as a stated
  PREFERENCE.
- **R104 (I1).** A haemodialysis-typed row under None is a blocking error naming the row and the selector, as R78 does
  for hybrid rows. The cross-column Clear (either module's reset sets None) otherwise lets Goti fit a dialysis patient
  off dialysis. *If wrong:* one more error to clear.
- **R105 (I2).** Cite Rec 2a (the post-distributional peak, A-II) and Rec 1 (15–20 mg/kg q8–12h, A-II), noting the
  Table 2 item, everywhere. The earlier R66 and the Task 29 verification of the 15 mg/kg read the Table 2 lines. Recs 11–16 are
  section-summary numbers and stand. *If wrong:* none.
- **R106 (I3).** The Trough result placeholder is mode-specific off None: no CrCl and no AUC₂₄ promise on CRRT, hybrid,
  haemodialysis or PD. *If wrong:* none.
- **R107 (minor).** The CRRT one-level "Draw a level" state also shows the Rec 16 reference. *If wrong:* a longer
  screen.
- **R108.** The README's "Live · v3.16.0" stays: the user merges the hub PR the same day, and it is flipped back if
  not. *If wrong:* a status line a few hours early.
- **R109 (declined to judge).** No age limit on a CRRT starting level, and no limit on how long before the session the
  haemodialysis level was drawn. The plan gates on recorded changes only. Recorded as open questions below, not built.
  *If wrong:* a stale level projected (the "One interval" note and the level's date are on screen).
- **R110 (declined to judge).** A planned future dose row counts in the CRRT projection without saying so, as in PD
  since D23. Recorded as a known limit. *If wrong:* an unexpected dose total if a plan is entered.
- **R111 (declined to judge).** These stand as the user's rulings or as recorded: the midpoint pick (U9, D23), the CRRT
  volume bases (R62), the 2009 presets as a CRRT goal (U9); the "Declined" figures above come from the report's public
  literature section, with no workplace content; the AJHP numbering rests on the advance-article PDF; a stale AUC result
  that prints or copies after a selector change is D25's existing stale behaviour. *If wrong:* as stated for each.

**Engine parity after the wave.** `node docs/audit/engine-parity.cjs --ref bcee5dd`: 225 calls, 0 differences. The
fixes touch `crrtAnswer`, `crrtIntervals`, `parseBayesSessions` (under None only), the CRRT screen and the placeholder;
the corpus reaches none of them on a changed path.

### Verified after the final review's fix wave (2026-11-17)

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **719/719**. Also 719/719 under `TZ=Pacific/Auckland` and under `TZ=UTC`.
- `node phase3_simulation.cjs`: **21/21**. `node phase4_regimen_validation.cjs`: **49/49**.
- `node phase2d_comprehensive_validation.cjs`: only scenarios 3 and 4 fail, by design, with the same figures as before
  the wave (scenario 3's MAE 344.2 against 260; scenario 4's MAE 351.3 against 200, improvement 14.6 against 15 and
  coverage 38.0% against 45%; scenario 6's dose attainment 75.2%).
- `node docs/audit/mutation.cjs`: **127 of 127 killed**, exit 0.
- Browser flows under the CSP, run alone: **266/266**, 0 console problems.
- Engine parity against `bcee5dd`: 225 calls, 0 differences.
- The seven new tests and the two moved ones (46.54, 46.81) fail on `e3a7cbc` (710 of 719); on `e3a7cbc` 46.93's
  steps answer "750 mg IV q48h", the reviewer's finding.

### Open questions for the user (R109)

*Answered 2026-11-18 (D31): the user's rulings U16 (the haemodialysis window, 24 h), U17 (a CRRT starting level, 72 h)
and U18 (CRRT levels under 12 h apart, unchanged). The questions are kept as they were asked.*

- **A CRRT starting level has no age limit.** The answer projects from the newest usable level however old it is,
  provided the circuit and its setting are recorded unchanged since. Should a level older than some span be refused
  or flagged? Any span would be a PREFERENCE (rule 8) for the user to set.
- **The haemodialysis reading has no limit on how long before the session the pre-dialysis level was drawn.** It
  refuses a level during a session or within 2 h of the previous one's end, but a level drawn a day before the session
  is read as pre-dialysis. Should there be a limit?

### Known limits (recorded, not changed)

From the reviews' deferred minors, where they describe what ships:
- **Haemodialysis reading.**
  - The form (level and session times) is not saved in profiles, and there is no Copy summary (R97).
  - A level at or above the hold level with no weight reads "Weight now missing" rather than "Hold the dose", though
    the hold needs no weight.
  - The announcement says "no dose" without its cause.
  - The "Local maximum ignored" caution is a third copy of the wording and has no HD test.
- **The local maximum.**
  - A maximum that is not a multiple of 250 mg (for example 1,100) is stored and can appear as a reference cell, marked
    "your setting".
  - The Rec 13 haemodialysis table does not read the local maximum; it keeps its own spelling of the 3,000 mg cap.
  - A value stored by v3.15.0 outside 250–4,000 mg is still read (R102).
- **CRRT.**
  - **Found at the final review and fixed (C1, R103):** levels under 12 h apart were flagged "too-short" and still used
    for the rate, so a recheck an hour after a level could double the dose, and a level entered twice changed it too.
    Such an interval is now excluded, as in PD, and same-minute duplicates are refused by name. What remains is the
    ruling's cost: CRRT levels under 12 h apart give "Draw a level"; a shorter CRRT spacing would be the user's
    PREFERENCE to set.
  - A level under 12 h after the one before it is excluded from the rate (R103) but is still the projection's starting
    point when it is the newest level not drawn while an infusion was distributing: the decline measured earlier is
    carried on from it.
  - A rate needs two levels (R90). With one level the answer is "Draw a level", with the Rec 16 reference (R107).
  - A planned future dose row counts in the projection without saying so, as in PD since D23 (R110).
  - The options capped by the local maximum do not say "your setting" in the answer (PD the same).
  - A starting level has no age limit (R109, an open question below).
  - A run's stop exactly at the next draw counts as covering it.
  - The overlap and backwards-run messages number runs in order of start; the form numbers them by row.
  - The future-level refusal prints a date where the other messages print a clock time.
  - "Next level too soon" has no unit test or mutant.
  - At 375 px the circuit start date is clipped and the row modality select reads "Modality as …".
  - Residual urine is recorded and printed only; it drives nothing, because no sourced CRRT wording exists for it.
- **Hybrid.**
  - A session line reads "the maintenance dose is due then" for a session already ended.
  - A kept session-error summary would print with the reference.
  - The reference slot keeps the weight it was drawn for, if the weight changes and the local maximum then changes.
- **Selector and resets.**
  - Trough Clear moves the AUC tile from Goti-HD to Goti.
  - Trough Undo restores haemodialysis with Buelga as Goti-HD.
  - AUC Clear wipes a Trough PD answer that Undo cannot restore.
  - A refused profile load drops a pending "Form cleared — Undo".
  - A refused both-flags profile stays listed with no hint that it can only be deleted.
  - There is no announcement on a renal-replacement refusal.
  - Since R104 a run after a Trough Clear is refused while haemodialysis session rows remain, naming each row; the rows
    are not removed for the user.
  - Under CRRT, hybrid and PD the AUC column still shows its CrCl readout and the suggested-model mark.
  - The AUC column's CRRT or hybrid reference keeps the weight it was drawn for when the weight changes, with no stale
    mark.
  - Refusal headings for missing input or a data check ("Choose a goal range", "Drawn during the session") use the
    alarm hue, carried from PD's D23 grammar, where DESIGN.md reserves alarm for top-tier safety. Moving them to ink
    across PD, CRRT, haemodialysis and the generic Trough refusal is deferred to after the release; "No regimen
    recommended" and Hold keep alarm.
  - The AUC CRRT refusal says "nothing was parsed or fitted"; the session rows are not parsed, but the words could be
    "nothing was fitted".
  - The "creatinine modes not used" line appears twice in the hybrid, CRRT and HD modes.
- **Sessions.**
  - On Goti-HD a type mismatch shows under the lead "Some rows are incomplete".
  - The caution's signal word says "three" while the threshold is a constant.
  - An empty row type is read as haemodialysis.
  - The schedule generator gives no prolonged-therapy hint for a 14 h haemodialysis length.
- **Code and tests.**
  - `setRrt` and `clearBayesRrtRefusal` swallow display errors in empty `catch` blocks.
  - `state.hdLast` is written and never read.
  - `PD_K_FLOOR` is parsed by the harness but read by no suite.
  - The PD parity fixtures exist twice (`fixtures58.json` and the test's inline copy), with nothing asserting that they
    are equal.
  - The generator under hybrid, R78 and two R84 browser checks have no RED run of their own.
- **Not clinically validated.** The CRRT answer, the references and the haemodialysis reading have been checked against
  the guideline and by hand; none has been compared with patient outcomes. Institutional acceptance needs a clinical
  reviewer.

### v3.16.1 — the after-release follow-ups (2026-11-17)

A patch with no engine change (parity against v3.16.0, `be3c4dd`: 0 differences). Not clinically validated.

- **Refusal headings in ink.** The deferred item above, done. A refusal for a missing input or a data check in PD
  ("Choose a goal range", "Weight now missing"), CRRT ("Circuit runs overlap", "A level is dated in the future") and
  the haemodialysis reading ("Drawn during the session", "Too soon after the previous session") now takes
  `vx-regimen-refuse`: the display face at 1.75rem in ink. Nothing in them says a dose is unsafe; they say an answer
  cannot be computed from what was entered. `vx-regimen-hold` (alarm) stays on the Trough and AUC Precision safety
  refusals, "No regimen recommended" and "No empiric maintenance regimen", and the Hold line is unchanged. The
  "generic Trough refusal" named above turned out to carry only those two safety words, so it keeps alarm.
  Pinned by 46.99 (PD, CRRT and HD headings ink; both Trough words alarm; the class's colour is `--ink`), mutants
  R3-P-1 to R3-P-5, and one browser check that compares the computed colour with `--ink`.
- **Live browser runs read 0 console problems.** `attributeInjected` counted Cloudflare's injected inline script on the
  last document only, and one context ("two-level-late") did not call it, so a check that reloaded or navigated left
  refusals unattributed (25 against the live v3.16.0). `watch` now reads each served main-frame document and counts its
  copies (`cfServed`), and every context attributes. A refusal beyond the copies served still counts as a problem.
  Against the live v3.16.0: 266/266, 0 console problems, 30 copies attributed.
- **The how-to screenshots** are regenerated from v3.16.1, so they show the Renal replacement selector, not the
  removed checkboxes.
- **Tests.** Unit 720/720 (Auckland and UTC too); the version pins 42.15, 43.12 and 45.58 accept a patch number, and
  46.91 pins 3.16.1. Mutation gate 132/132. Browser 267/267, 0 console problems.

## D29 — Hughes as a comparator from BMI 39, and the way back from a locked Trough tab (2026-11-17, v3.17.0)

Not clinically validated. No engine change: parity against v3.16.1 (`93e22fe`), 225 calls, 0 differences.

### The audit that led here

The user asked for an implementation audit of a fictional patient: 41 years, female, 119 kg, 172.7 cm (BMI 39.9),
SCr 0.7, no dialysis, no level. Cockcroft-Gault on adjusted body weight (85.9 kg) gives 143.4 mL/min. The priors:

| Model | CL (L/h) | Daily dose for AUC₂₄ 500 |
|---|---|---|
| Goti 2018: 4.5 × (143.4/120)^0.8; Vc 58.4 × 119/70 = 99.3; Vp 38.4; Q 6.5 | 5.19 | 2.6 g |
| Hughes 2024: FFM 59.6 kg (Janmahasatian), CrCl on FFM 99.5; 5.09 × (99.5/100)^0.887 | 5.07 | 2.5 g |
| Buelga 2005: 1.08 × 143.4 × 0.06 | 9.29 | 4.6 g |

- Every model is implemented as published: Goti's equations, its 150 mL/min truncation (Methods) and its
  SCr floor (2019 erratum, age over 65) match `gotiPopPK`/`getGotiCrCl`; Hughes's nlmixr2 column, with no allometric
  term on CL (removed by the authors), matches `hughesPopPK`; k10, k12, k21 and the terminal half-life (Goti 19.8 h,
  Hughes 19.0 h) follow from the parameters exactly.
- Goti and Hughes, built independently, agree within 3% on clearance (5.19 and 5.07 L/h; v3.18.0 corrected the
  first figures, 5.18 and 9.27, which were computed at CrCl 143, not 143.4). Buelga is the outlier: a haematological-
  malignancy population (mean 65 kg, CLCR 89 ± 39), clearance linear in CrCl and above it (1.08 × CrCl). The long
  half-lives come mostly from volume (Goti's Vc linear in total weight; Hughes's Vc and Vp on FFM), which moves the
  interval and the trough, not AUC₂₄ at steady state.
- Goti's clearance cannot exceed 4.5 × (150/120)^0.8 = 5.38 L/h off dialysis, whatever the CrCl: a structural
  ceiling, worth knowing for augmented clearance.
- Verdict recorded: plausible and expected model behaviour, not an implementation error; Buelga's prior is the one
  that risks overexposure for this patient (about 4.5 g/day, the ceiling). An early level settles it.

### The rulings

- **U12 (the user):** offer Hughes 2024 as a comparator from BMI 39 ("39.9 to, let's even say, 39").
  `HUGHES_COMPARATOR_MIN_BMI = 39`, PREFERENCE (rule 8).
- **R113 (controller): a comparator is shown, never counted.** Between 39 and 40 the Hughes row is fitted to the same
  course and levels, drawn in the table and the forest plot as "· comparator", with a note saying why, and left
  out of the spread, the AUC range, `ag.n`, the "x of n" lead and the confidence sentence. Counting it would let a
  model outside its validated population move a confidence label, and through ruling 3 (Low confidence keeps an
  in-range regimen) a decision. Cost if wrong: the user may want it counted; that is one filter to remove, and a
  clinical decision for the user. At 40 and above, or with Hughes in use, it is a peer as before. Goti stays the
  recommendation; the BMI 30–40 advice still says Hughes is not recommended and, from 39, that it is shown.
- **R114 (controller): the way back from a locked Trough tab.** The user's report: after pressing Peritoneal dialysis
  the creatinine-based tabs showed a not-allowed cursor and could not be reached except through the selector further
  down or Clear all fields. Pressing the PD tab sets Renal replacement to PD (D28, one writer); R64 keeps the
  creatinine tabs locked so a dialysis patient is never moved back to a creatinine regimen by a stray click. Kept:
  a press still changes nothing. Added: the press puts one action into the line under the tabs, focused, "Set
  Renal replacement to None and open <tab>" (`k113`), which sets None in both modules and opens the tab pressed. The
  not-allowed cursor is gone, since the press does something. Declined: letting the tab reset renal replacement by
  itself (R64's reason stands). Cost if wrong: one extra press to leave PD.

### Tests

SUITE 47: 47.1 the constant and its PREFERENCE comment; 47.2–47.4 the comparator below 40, none below 39, a peer
from 40 and when in use; 47.5 the advice; 47.6 the version; 47.7 the confidence sentence names counted priors only;
47.8 the locked-tab line and `k113`. Mutants R4-H-1–5 and R4-P-1–3 (140/140). Browser: the audit patient's Models
panel, and the PD way back by pointer and keyboard (270/270, 0 console problems). Unit 728/728 (Auckland, UTC too).

## D30 — Every model before the first level, and Crass 2018 for obese adults (2026-11-17, v3.18.0)

Not clinically validated. No engine change: parity against v3.17.0 (`5ef43b3`), 225 calls, 0 differences.

The user's concern: "I just don't want to underdose obese patients due to the models." Two of the three options
offered were chosen (U13): compare the models before a level, and add Crass 2018. The third, showing Rybak 2020
Rec 12's 20–25 mg/kg loading range, the user declined (U15, 2026-11-17).

### Before a level

- With no level, AUC Precision's Models panel now compares every applicable model's population estimate for the
  patient on the same course (`priorComparisonHTML`): CL, the AUC₂₄ each predicts on the regimen, and the daily dose
  each gives for the middle of the target. The forest plot draws each model's own simulated range with no level.
- **R115: display only.** One `modelAgreement` call serves both cases (`agRun`): with a level it is `agAll`, which
  confidence reads as before; without one it is `agPrior`, which only the Models panel reads. The confidence label
  stays "Population estimate", and the decision, summary and print are unchanged. Cost if wrong: none to a dose.
- With no level every row is the model's population clearance exactly (the MAP fit with no data returns η = 0).

### Crass 2018

- Crass RL, Dunn R, Hong J, Krop LC, Pai MP, J Antimicrob Chemother 2018;73:3081–6 (doi 10.1093/jac/dky310), the
  model Rybak 2020 names in its obesity section. 346 obese adults (BMI 30.1–85.7), IDMS creatinine, a
  one-compartment nonparametric model. CL = 9.656 − 0.078·age − 2.009·SCr + 1.09·(male) + 0.04·TBW^0.75 (Table 2
  footnote), no dose below 0.5 L/h; excluded CrCl < 30 on adjusted weight. Verified against the publisher's full
  text and the PDF the user obtained (kept private in `Literature/`, with a source note).
- **R116: before a level only, counted, no bar.** It is shown for BMI ≥ 30 off dialysis, with CrCl ≥ 30 on
  adjusted weight, counted in the before-a-level spread (it is inside its own population), with no simulated
  band and a note saying why. It is never fitted to a level: the text gives no parametric between-subject
  variance or residual error (its support points are in supplementary tables), so a MAP fit would approximate
  the model. Cost if wrong: a Bayesian Crass fit could be added from Tables S2–S5 if the user obtains them.
- **R117:** below 0.5 L/h the paper gives no dose, so there is no row, and one note says so. A covariate outside
  its ranges (age 19–88, 69.6–293.6 kg, 132.1–198.1 cm, SCr 0.3–2.5, BMI 30.1–85.7) is named on its row.
- For the audit patient (41 F, 119 kg, 172.7 cm, SCr 0.7): Crass 6.49 L/h, 3.2 g/day for AUC₂₄ 500, between
  Goti/Hughes (2.6/2.5) and Buelga (4.6), and close to Rybak 2020's "approximately 6 L/h" for obese adults.

### Tests

SUITE 48 (48.1–48.9): population rows exact; the before-a-level body; display only (`agPrior` read by the Models
panel alone); the version; the Crass constants and their tables; the equation; the row, its exclusions, the 0.5 L/h
note and the out-of-range note. Mutants R5-1–R5-8. One browser check of the audit patient before a level.

### v3.18.1 — two presentation fixes found on the v3.18.0 screen (2026-11-17)

- The forest plot's label column was fixed at 150 units, so "Hughes 2-comp · FFM · comparator" (32 characters at
  12 px) ran off the left edge. The column now fits the longest label (about 6.6 px a character, plus 10) and the
  viewBox grows with it, so the plot area keeps its 354 width. The accessible label names the comparator too.
- The BMI 30–40 advice read "…NOT recommended here; At BMI 39.9…": the v3.17.0 clause now starts in lower case.
- 48.10 and mutant R5-9; one browser check that no label's box starts left of 0. Unit 738/738, mutation 149/149,
  browser 272/272, parity against v3.18.0 (`74d366c`) 0.

### v3.18.2 — the Crass supplement, and the user's ruling U14 (2026-11-17)

- The user obtained Crass 2018's supplementary data. Table S2 gives each of Vc and the five clearance coefficients
  as a per-patient random parameter (mean, SD, %CV, variance, median; skewed: θcon mean 8.688, median 9.656; θwt
  mean 0.073, median 0.040), Table S3 their 6 × 6 covariance, Tables S4–S5 the base model. Neither the paper nor the
  supplement publishes a residual-error model; only the assay's inter-day CV (< 5%) is stated.
- **U14 (the user):** Crass stays a before-a-level comparison only. A fit to a level would rest on a borrowed
  residual error and a Gaussian approximation of a nonparametric prior. Declined: a fitted comparator, and a
  selectable dosing model.
- v3.18.0's note said the published model "gives no between-subject variance to fit a level with". That was wrong
  once the supplement was read: the note now says neither the paper nor its supplement publishes the residual-error
  model a fit needs. 48.7 asserts the corrected reason. No engine change; parity against v3.18.1 (`9e334ce`) 0.

### U15 — the Rec 12 loading range, declined (2026-11-17)

The user declined showing Rybak 2020 Rec 12's 20–25 mg/kg actual-body-weight loading range for obese patients ("nah
no need"). Loading doses stay as they are: every one capped at Rec 11's 3,000 mg, with no mg/kg range shown. This
closes the question left open since Release 1 (R11).

## D31 — The dialysis rulings: the pre-HD window, the CRRT level age and spacing (2026-11-18, v3.19.0)

Not clinically validated. The user answered D28's open questions (R109) on 2026-11-18: the haemodialysis level is
drawn with the morning labs, about 03:00–05:00, and the session's time of day is not fixed; for the two CRRT
questions, follow the institutions' protocols more closely. The two protocols were read from the private extract
outside this repository; no protocol text, table or name enters it. What they agree on, in general terms: the pre-HD
level is the one drawn with the morning labs before that day's session; a CRRT trough is drawn before a dose, so two
troughs are at least one interval apart (the shortest CRRT interval either gives is q12h), and while in range one is
rechecked every 3 days (one protocol; the other gives no interval).

### The rulings

- **U16: "pre-HD" means within 24 h before a session (`HD_PRE_LABEL_H` 12 → 24, still a PREFERENCE).** At 12 h a
  04:00 level before a 17:00 session (13 h) read "interdialytic". The label decides three things in AUC Precision on
  Goti-HD: the one-time "measured pre-HD level above 20: no dose now, recheck" (D17), the 15–20 in-range check, and
  which SCr is the pre-dialysis reading (`hdPreDialysisScr`, D19). All three now read the morning level as pre-HD. 24 h
  takes any morning level before any session the same day and no level from the morning before. The size of what
  the wider window ignores: on Goti-HD's population at CrCl 10 and 70 kg the terminal half-life is about 100 h, so 12
  extra hours is about 7% of the level; residual function shortens it.
- **U16, the Trough haemodialysis reading:** a level drawn more than `HD_PRE_LABEL_H` before the session start is
  refused, "Not a pre-dialysis level", naming the gap, the window and the morning labs. One constant for both modules
  (rule 2). Exactly 24 h is read.
- **U17: a CRRT starting level more than 72 h old is not projected from (`CRRT_LEVEL_MAX_AGE_H`, a PREFERENCE).** The
  answer is "Draw a level", naming the level's age, with the measured decline kept and the Rec 16 reference shown as
  it is with one level (R107). The age is the starting level's (the newest not drawn while an infusion was
  distributing) at the time of the analysis. It can withhold a dose answer, never size one.
- **U18: CRRT levels under 12 h apart stay unused (R103 stands).** Both protocols draw CRRT troughs at least one q12h
  interval apart, so a pair closer than `PD_MIN_INTERVAL_H` is a recheck, not a decline. No code change.

### Tests

- SUITE 49 (49.1–49.7): the window at 13, 23.9 and 24.1 h; the one-time hold at the same three; the morning SCr used
  as measured; the reading at 13 h and exactly 24 h and refused at 24.5 h; CRRT at 1 h, exactly 72 h and 72.1 h, with
  the reference on screen; U18's 11 h pair; the version. Against v3.18.2 with only the new constant's name added,
  49.1–49.5 and 49.7 fail; 49.6 passes, as a ruling that changes nothing should. `EXPECTED_TOTAL` 745.
- Mutants R6-1–R6-6 (the window back to 12 h; the reading's check removed or made `>=`; the CRRT age check removed;
  the reference dropped; 96 h): all killed. 156 of 156.
- One browser check: a 04:00 level before a 17:00 session reads; one drawn 28 h before is refused. 273 of 273.
- Engine parity against v3.18.2 (`0e81a23`): 225 calls, 0 differences. The corpus reaches no dialysis path; SUITE 49
  is the record. Also: phase2d 745/745 under `TZ=Pacific/Auckland` and `TZ=UTC`; phase3 21/21; phase4 49/49; the
  comprehensive suite fails only scenarios 3 and 4, by design. Mutant R3-F-6 now removes only the one-level clause of the
  line that also takes the stale level.


## D32 — The DoseMeRx comparison: the AUC dose ceiling and the course figure (2026-11-23, v3.20.0)

Not clinically validated. The user compared three of their patients with DoseMeRx and sent the comparison. It is kept
privately outside this repository: no demographics, dates or identifiers from it enter the repo. The tests use the
model figures only, on fictional timings. What the comparison showed:

- **A standard adult on Buelga with one level.** The calculator's fit is DoseMeRx's individualized Buelga fit to three
  figures (CL 5.45 L/h, V 79.1 L, objective 0.92; 1.25 g q12h, AUC₂₄ 458 against DoseMeRx's 461). DoseMeRx's earlier
  1.75 g q24h was its population answer, which it labels as not individualized. The calculator's "1.75 g q24h is below
  target" agrees with DoseMeRx's own individualized fit (1750 / 5.45 = 321). Their CrCl differs from the EMR's
  (72 against 61) on the Cockcroft-Gault weight. The calculator uses actual weight up to 120% of ideal; the EMR reading
  matches ideal weight. With a level, the prior's CrCl moves the answer little.
- **A low-clearance adult on Buelga with two levels.** CL 1.28 L/h against DoseMeRx's 1.21 L/h (6%). DoseMeRx's
  "AUC₂₄ 429" for 500 mg q24h x 3 is not steady state. It is the last interval of its 3-dose course, with the drug
  already on board. Reproduced on its parameters: 428.9 mg·h/L, peak 25.7, trough 11.7, against its printed 428.84 /
  25.74 / 11.78. At steady state that regimen is 413 on its fit and 391 on ours, so it straddles the band's floor.
- **Class 3 obesity (BMI > 40) with two levels after one dose.** A model difference, not an error. The user's
  institution uses DoseMeRx's "Adult Obese (Enhanced)" model, a 1-compartment model with hospital-updated priors,
  published as a 2019 IDWeek poster with no peer-reviewed parametric model to implement. Its fit gives CL 4.95 L/h. This
  calculator uses Hughes 2024 (2-compartment), which reproduces both levels within 0.7 SD at CL 3.77 L/h and reads part
  of the early decline as distribution. The calculator already says so: Models "42% spread across 3", Moderate
  confidence, "the answer depends on which model is right". What it could not do was offer DoseMeRx's 2.25 g q24h at
  all: the per-dose ceiling was 2 g.

### The rulings

- **U19 (the user): AUC Precision's per-dose ceiling is 2,500 mg (`AUC_DOSE_MAX_PER_DOSE_MG`).** It is the user's
  protocol maximum (loading 25 mg/kg, at most 2,500 mg). Rybak 2020 sets no per-dose limit. It bounds the optimiser's
  candidates, the decision lattice, the exposure matrix and the charted-regimen check. 4.5 g a day and AUC₂₄ 700 still
  bind, and the cap-bound alarm quotes 2,500. The Trough module keeps 2 g (its AUC Precision limits, D26).
  `doseCeilingBreaches`, `evalRegimen`, `capBoundFlag` and `exposureMatrix` take the ceiling as an argument, and the 2 g
  default is the Trough module's. The explorer's short words read the ceiling from the breach text.
- **U20 (the user): the Dose Tinkerer shows the course figure (`courseFinalIntervalExposure`).** This is the AUC₂₄
  over the last interval of N doses (default `COURSE_DOSES_DEFAULT` 3, the `b-tink-n` field, 1–8), with peak and
  trough, labelled as the figure a DoseMeRx Custom Dose of N reports. The steady-state tiles are relabelled
  "AUC₂₄ SS". Display only: no dose reads it. It is not shown on dialysis.
- **U21 (the user, 2026-11-23): 2.25 g and 2.5 g are recommended as DoseMeRx does.** A first draft (controller
  ruling R118, "conventional first") had the answer use them only when nothing at or below 2 g was in band. It was put
  to the user, who chose DoseMeRx's behaviour, and R118 was removed. The optimiser, the decision lattice and the
  out-of-band exposure tie-break treat every dose up to 2.5 g alike.
- **U22 (the user, 2026-11-23): on an exact tie only the 2.5 g ceiling yields.** The pharmacist's 76 M ruling
  (2 g q24h yields to 1 g q12h at the same AUC₂₄) is now read at the new ceiling. Without this, DoseMeRx's own case
  (CL 4.95 L/h) would still answer 750 mg q8h, which ties with 2.25 g q24h at 455. The user chose it knowing it
  reverses the 76 M answer: 2 g q24h is now chosen over 1 g q12h, and 2.5 g q24h still yields to 1.25 g q12h.
  `rankRegimenCandidates`' `belowCeiling` and `regimenDecision`'s last sort key both read `AUC_DOSE_MAX_PER_DOSE_MG`.
  Detected intervals cannot reach the decision layer's key in practice (an 18 h course is nearer q24h than q12h), so
  50.6 pins its source.
- **What U21 and U22 move.** On a CL 1–9 L/h × target 400–600 grid (729 first recommendations), 174 change (24%):
  - 126 move to 2.25 g or 2.5 g;
  - 22 move to q48h, for example CL 2.0 at target 550: 1 g q24h becomes 2.25 g q48h. Within the band the optimiser's
    distance to target is 250 mg rounding, finer at q48h (`exposureMatrix`'s note), so this is a consequence, not
    pharmacology;
  - the rest move to 2 g q24h instead of 1 g q12h.

  In the decision layer, a below-range 1.75 g q24h changes to 2.25 g q24h (1.25 g q12h before). The reported 48 mg/L
  case's answer is 2.25 g q48h (500 mg q12h before). At high clearance the cap-bound change from q12h is 2.25 g q12h
  (1.5 g q8h before, the same 4.5 g a day). A continued 1.4 g q8h at CL 15.75 now changes to 2.25 g q12h, 19 mg·h/L
  nearer the band and outside q12h's rounding grace of 16.
- **R119 (controller): dialysis keeps 2 g.** The Goti-HD steady-state reference grid, the HD, PD and CRRT dose steps,
  the HD empiric table and the CRRT and hybrid references are unchanged. The ruling was asked about the AUC answer, and
  the dialysis answers have their own parity guards.
  - Cost if wrong: a large dialysis patient's dose stays capped at 2 g. This is open for the user.
- **R120 (controller): the course starts where the projection does.** That is `firstDosePlan` for the regimen tried:
  the due time, now, the chosen first-dose time, or a hold's resume time, with held planned rows left out
  (`profileCourseDoses`). A hold with no time refuses it, as the projection does. A course in the past cannot be
  replayed. On fixed inputs the function reproduces DoseMeRx (50.7).

### Tests

- SUITE 50 (50.1–50.9) covers:
  - both ceilings, and the obese fit's grid gaining 2.25 g (AUC 597, in band) and 2.5 g;
  - the Goti-HD grid kept at 2 g;
  - `evalRegimen` against each module's ceiling, and the explorer's words;
  - a charted 2.25 g q24h no longer above the ceiling, and the alarm quoting 2,500 in AUC Precision and 2,000 in the
    Trough module;
  - U21/U22: DoseMeRx's CL 4.95 gives 2.25 g q24h; CL 10 gives 2.25 g q12h; the 2.5 g ceiling yields;
  - the DoseMeRx reproduction, its approach to steady state, and q12h scaling;
  - the hold refusal, and the version.
  On v3.19.0 all nine fail. `EXPECTED_TOTAL` 754.
- Fixtures moved, not weakened (rule 9). Under U21/U22 the following now assert the new answers, each with a comment:
  - the 76 M test (2 g q24h, and the 2.5 g ceiling yielding);
  - the equidistant-choice test (CL 2.75, 1.5 g q24h, where 2.5 g q48h ties and yields);
  - 43.1, 43.4, 43.6, 43.11 and 43.19 (2.25 g q24h; the target box alone gives 2 g q24h);
  - 44.2 (the answer is 2.25 g q48h; the Hold is tested on the reported 500 mg q12h, given as the answer);
  - 44.14c and 44.14d (2.25 g q12h);
  - 44.14e (the tie fixture moves to 2.15 g q12h; the old 1.4 g q8h now changes);
  - 44.16 (its level is 4 mg/L, so the answer still moves q24h to q12h);
  - the young-patient hard tier (2.5 g).
  The browser flows: D26's q24h-to-q12h check uses a 4 mg/L level; the high-clearance change reads 2.25 g q12h; D27's
  first-day caution uses SCr 0.8 (1.5 g q12h, first day 384). Also moved:
  - 44.21 and 44.33 sat at 2.25 g, now inside the ceiling. They move to 2.75 g q48h (CL 2.75, AUC 500, trough about
    7.5), 2.75 g q12h (CL 11, both ceilings named) and 2.75 g q24h (CL 3.0, AUC 917).
  - 42.3's markup window is 1300 characters (the course-length field sits in the Explore row).
  - The version pins accept 3.20.
- Mutants R7-1–R7-8 cover: the ceiling back to 2 g; the matrix ignoring the ceiling it is given; the charted check on
  2 g; the optimiser's and the decision layer's tie-breaks yielding at 2 g again; the course's first interval; no q12h
  scaling; the hold ignored. R7-2 and R7-5 survived a first run, and 50.2 and 50.6 gained assertions. 164 of 164 killed.
- Four browser checks with real clicks under the CSP (fictional 56 F, 130 kg, Hughes):
  - the grid offers 2.25 g and 2.5 g and nothing above;
  - a picked 2.25 g cell shows the course over 3 doses;
  - a typed 1 with Enter shows 1 dose;
  - the row fits at 375 px.
  277 of 277, 0 console problems, after the three moved flows.
- Engine parity against v3.19.0 (`4475020`): 225 calls, 195 differences.
  - 167 are `exposureMatrix`'s dose range. At CL 4.2 two rows (2.25 g, 2.5 g) are added; at CL 9.7 the padded
    ladder runs 1.25–2.5 g, not 0.75–2 g.
  - 28 are four `bayesDoseOptimizer` answers at the same exposure (U21/U22). At CL 4.2, 1 g q12h becomes 2 g q24h,
    on Buelga and on Goti. At CL 9.7, 1.5 g q8h becomes 2.25 g q12h.
  - No Hold or dialysis call differs. Also: phase2d 754/754 under `TZ=Pacific/Auckland`
  and `TZ=UTC`; phase3 21/21; phase4 49/49.

### Answered (2026-11-23)

- Dialysis stays at 2 g (R119 confirmed by the user).
- 2.25 g and 2.5 g are recommendable as DoseMeRx's are (U21, R118 removed), and only the 2.5 g ceiling yields on a
  tie (U22).

## D33 — The external review: answer alerts, next-level timing, scope flags, case files, a validation pack (2026-11-30, v3.21.0)

Not clinically validated. The user shared an external review of the calculator (2026-11-30). It agreed that the
calculator's code matched the published models (it reproduced VancoPK's CL 8.76 L/h with 8.84 on the same case) and
named the gaps:
- no independent validation, and an uncertainty band whose source is not stated where it is shown;
- density under time pressure, with no high-dose checkpoint;
- no flags for populations outside the models;
- no portable case file;
- a "further level" instruction that does not say which level or when.

The user asked for all of it ("yes do all"). The review's proposed "fixed top card" is mostly the card already shipped
(regimen, AUC and range, confidence and why, Next, first dose; the evidence collapsed below). So the card was kept, and
its two real gaps were filled: hard alerts in it, and the next level's timing.

### What changed

- **High daily dose (`HIGH_DAILY_DOSE_ALERT_MG`, 4,000 mg, sourced).** A recommended or continued regimen of 4 g a day
  or more leads the card with a caution. It names what the answer rests on (no level or one level, a confidence short of
  High, models 20% or more apart) and says to measure a peak and a trough early. Display only.
  - The user asked whether 4.5 g should flag instead (2026-11-30). Rybak 2020 Rec 12 (A-II) recommends early and
    frequent AUC monitoring "especially when empiric doses exceed 4,000 mg/day", with a peak and a trough measured.
    In Lodise 2008 (AAC 52:1330, doi 10.1128/AAC.01602-07), 4 g a day or more carried more nephrotoxicity (34.6% vs
    10.9%; dose, weight ≥101.4 kg, CrCl ≤86.6 and ICU stay were independent predictors).
  - 4,500 mg is the ceiling (`DOSE_MAX_TDD_MG`; Rybak's expected maximum for obese adults), so a flag there would miss
    the 4–4.5 g band both sources single out. The threshold stays at 4 g and cites them; it is not a preference.
- **Outside the models (`SCOPE_FLAGS`).** Five boxes under the model picker: pregnancy; ECMO or other extracorporeal
  circulation; major burns; cystic fibrosis; rapidly changing fluid status.
  - A ticked box leads the card with a caution: none of the models was built in these patients. Nothing is refused or
    re-dosed, as with Hughes out of its population (D27).
  - Kept in a saved profile (`snapshot.scope`); a stored key this version does not know is refused, never dropped
    (`validProfile`). Part of the staleness fingerprint.
- **The card.**
  - The alerts sit between the regimen and the confidence line (`answerAlerts`, `alertsBlock`) and join the Copy
    summary.
  - Under the likely range, one line says it is simulated from the model's published variability, not measured in
    patients, and leaves out which model is right.
  - Under a Next line that asks for a level (a conflicted fit, or one whose level would change the regimen), a line
    names the sample and its window (`nextLevelTiming`, `nextWhenHTML`, Rybak 2020 Rec 2a). If every level so far is
    late in its interval, it asks for a post-distribution level 1–2 h after the first dose's infusion ends. Otherwise it
    asks for a level within 30 min before the second dose. There is none under a Hold, whose own line already says to
    recheck. The Next sentence itself is unchanged.
- **Case files.** Each saved profile has **Export**, and both profile sections have **Import a case file**.
  - The file (format `ainadara-vancomycin-case`, version 1) is the profile's snapshot without its label or save time.
    Every date is moved by whole days so the export day reads 2000-01-01; times of day and intervals are kept.
  - Age, sex, weight, height and the laboratory values stay, because they are the case. An age of 90 or over is
    pointed out on export.
  - Import moves the dates so the export day is today, checks the case with `validProfile`, saves it as "Imported case
    (date)" and loads it. A file that is not version 1, holds an impossible date, or is damaged is refused.
- **Validation pack.**
  - `docs/audit/validate-cases.cjs` scores the shipped engine on a folder of case files. It reports the held-out last
    level's prediction (bias, median absolute error, RMSE, the share within ±20% and ±30%) and, where a file carries a
    `reference` block, the fit against another tool's CL and V (steady-state V for a 2-compartment fit).
  - On the user's three DoseMeRx cases, kept privately outside the repo, it reproduces D32. CL differs by 0.1%, 5.4%
    and −23.9% (the last a different model). The second case's later level is predicted 26% low from its first level
    alone.
  - `docs/validation-protocol.md` is a draft retrospective protocol for the user's institution. It covers strata,
    de-identification through Export, held-out prediction against the comparator, endpoints and proposed acceptance
    thresholds, set by the committee.

### Tests

- SUITE 51 (51.1–51.8):
  - the alert at 4.5, 4 and 3 g a day, and its source;
  - the scope flags, markup, profile and refusal;
  - the card order, the band line and the summary;
  - the timing after late, early and mixed levels, a hold and a refusal;
  - the case file's round trip: no label, no real date, date-times shifted;
  - its refusals, and the validation runner on fictional fixtures.

  `EXPECTED_TOTAL` 762.
- Fixtures moved (rule 9): 40.3 expects the alert block between the regimen and confidence; 44.25 counts three escaped
  data-args per profile (Load, Export, Delete); the version pins accept 3.21.
- Mutants R8-1–R8-9: the threshold at 4.5 g; the "rests on one level" clause dropped; the scope alert silenced; the
  timing rule inverted or given under a hold; real dates kept; a damaged case or an impossible date accepted; an
  unknown scope key read.
- Five browser checks with real clicks under the CSP (fictional 22 M, 95 kg), 282 of 282, 0 console problems:
  - the alerts and their place in the card;
  - the range-source line and the timing window;
  - Export with no label or real date, and Import back with the export day on today;
  - 375 px.
- Engine parity against v3.20.0 (`5bbde05`): 225 calls, 0 differences (display, files and a runner; no engine change).

## D34 — Two more reviews: the MIC above 1, models across a threshold, wording, AUC first (2026-12-01, v3.22.0)

Not clinically validated. Two more reviews arrived: one of v3.20.0, and one by Codex of v3.18.2. Three of their
concrete claims were confirmed in the code:
- **MIC:** the verdict label read "Within target" and the action "Continue" beside AUC/MIC 256 at MIC 2 (`aucVerdict`
  ignores MIC).
- **Serial SCr:** the help text said the fit uses "the SCr closest in time to the last dose", while
  `selectEffectiveScr` uses the most recent one.
- **Model disagreement:** an answer could lead with "Continue" while the other applicable model put the regimen above
  600.

The user's rulings (2026-12-01):
- **Declined (U23):** pediatrics, a cross-tab profile change, modelling each HD session separately, and a pasted MAR
  list.
- **AUC Precision opens first (U24).**
- **Roadmap, renumbered by the project's own rule** ("major for an engine or model overhaul"):
  - v3.23.0: unit switches;
  - **v4.0.0:** clearance that varies with serial SCr (step: each SCr holds until the next, U25), which changes how
    every fit with serial SCr is computed;
  - v4.1.0: continuous infusion;
  - v4.2.0: a starting dose in AUC Precision with no dose entered;
  - v4.3.0: the form redesign (added after the UX review).

### What changed

- **MIC above 1 (`answerAlerts`, `mic`).** The answer carries "MIC above 1": the AUC/MIC (and "below 400" when it
  is), that the band assumes an MIC of 1, and Rybak 2020 Rec 5 (B-II). Above 1, AUC/MIC 400 is unlikely with
  conventional dosing and higher doses risk toxicity, so whether to change therapy is a clinical judgment. It asks to
  confirm the MIC was by broth microdilution. The in-band label reads "In 400–600, the band for an MIC of 1".
  Display only: the dose is never chased to the ratio.
- **Models cross a threshold (`answerAlerts`, `models`).** When the applicable models (comparators left out) put the
  recommended regimen's AUC₂₄ on both sides of 400 or 600, the answer names each model's AUC and says which
  threshold. Which model is right decides the action, and a level at the other end of the interval separates them.
  Fitted models only: before a level the comparison stays display-only (R115).
- **Where the alerts sit.** v3.21.0 put them between the regimen and confidence. With a third alert, confidence and
  Next fell below the first screen at 1280 × 800, breaking the UI review's rule. They now sit under the Next line,
  inside the card, above the first dose. They are also in the Copy summary, the print (through the summary) and, new
  here, the screen-reader announcement.
- **Wording.**
  - The serial-SCr help text now says the fit uses the most recent SCr and flags a change of 0.3 mg/dL or more.
  - The Copy summary's range reads "(simulated)".
  - The print carries the next sample's window with the Next line.
- **AUC Precision opens first (U24, `openDefaultModule`).** The markup keeps Trough-Based as the page without
  script.
- **The validation protocol** gains the reviews' design points: only what was known then, blinded adjudication,
  refusals reported, and one population first.
- **A UX review (2026-12-01, 26/40)** confirmed the identity and the workstation layout. Folded in here:
  - "How to use this calculator" on both empty results panels (the header has no room at 375 px);
  - the "more levels" hint qualified: a further level narrows the band when it adds information;
  - every placeholder in `--ink-muted` rather than the browser's faint grey (3.3:1);
  - the AUC empty state says to enter at least one dose.

  The design-tooling files were tidied at the user's word:
  - DESIGN.md compacted to its 6.5 KB map (the 58.8 KB original in `.impeccable/design-full.md`);
  - the radius line names its three tokens;
  - the sidecar's motion rule and its measured-versus-fit chart rule refreshed;
  - `buildPath: "code"` set. For the root site (Codex):
  `/pharmacy` → `pharmacy.ainadara.com`, and the workshop labels' contrast. On the roadmap at the user's word: a form
  redesign (v4.3.0) covering:
  - progressive disclosure of optional settings;
  - a clearer first choice than five mode tabs that mix method with PD;
  - a shorter phone form before Calculate.

  It keeps the desktop layout, the visual identity and every clinical default. Cross-module demographic drift stays
  as it is (U23). The review's visual direction, for that redesign:
  - terracotta stays for selection and the primary action;
  - amber (caution) and crimson (alarm) stay distinct and always carry a word;
  - measurements and fitted predictions keep separate chart colours;
  - the serif stays;
  - supporting text gets larger and clearer, with fewer competing controls.

### Tests

- SUITE 52 (52.1–52.6):
  - the MIC alert at 2, 1.2, 1 and 0.5, and the in-band label;
  - the threshold alert across 600, across both edges, inside together, and with one model; comparators left out;
  - the announcement; the wording; AUC first; the version.

  `EXPECTED_TOTAL` 768. Moved (rule 9): 40.3 and 51.3 (the alert block's place); the version pins accept 3.22.
- Mutants R9-1–R9-6.
- **Browser:** one new check (AUC opens first, its tab pressed). The harness returns every navigation and reload to
  Trough-Based with a click on its tab, so the flows written for that start still read as written. The v3.21.0
  order check follows the new place. 283 of 283, 0 console problems.

## D35 — Units on entry: creatinine in µmol/L, weight in lb, height in inches (2026-12-01, v3.23.0)

Not clinically validated. The roadmap item from D34, approved by the user on 2026-12-01 after the external review
("lacks SI (µmol/L) / US (lb/in) unit toggles"). The user asked for the roadmap to be built without further questions,
so every decision below that the user did not state is Claude's, marked **(call)**, for review. Design:
`docs/superpowers/specs/2026-12-01-v3.23.0-units-design.md`.

**Why.** A pharmacist whose laboratory reports creatinine in µmol/L, or whose record gives weight in pounds and height
in inches, converted by hand before typing. A hand conversion is a transcription step, and the reviews name
transcription as the largest real-world risk.

### What changed

- **Two switches, one preference for the page.** "kg · cm | lb · in" above weight and height, "mg/dL | µmol/L" on the
  serum creatinine row, in both modules (`setUnitPref`, `k117`). Pressing one sets the whole page and redraws every
  field of that measure in both modules. Stored in this browser (`vanco.units`, `{ scr: 'mgdl' | 'umol', body:
  'metric' | 'us' }`), read in a `try`; the default is mg/dL, kg and cm, today's behaviour; without storage it lasts the
  visit; a stored value the switch does not offer is ignored (`readUnitPref`).
- **The hidden canonical host.** Each measure's old id (`tbw`, `height`, `scr`, `scr-baseline`, `b-tbw`, `b-height`,
  `b-scr`, `pd-load-kg`, and each serial row's `.b-scr-val`) is now a hidden input holding mg/dL, kg or cm. A visible
  field (`<id>-u`, `.b-scr-u`) in the chosen unit writes it (`syncUnitField`, `k116`), then runs the host's own handler,
  as D24's date pairs do. Every reader (`v()`, `num()`, `val()`, `checkField`, raw `.value`, the snapshots, the
  fingerprints) still reads the host, so no reader can take a µmol/L number for mg/dL, and the engine, profiles, case
  files, Copy summary and print are unchanged in format. Old profiles load unchanged.
- **Host → field, structurally.** `bindUnitHost` gives each host an instance `value` property that calls
  `HTMLInputElement.prototype`'s setter and then redraws its field (`renderUnitField`), so a write from anywhere (a
  profile load, Clear, Undo, copy across, carry over, a case import, the PD form, anything added later) is shown. Rows
  bind when built (`addScrRow`) and when Undo rebuilds them (`restoreFormDOM`). A `pageshow` handler draws every field
  again from its host (`refreshUnitFields`, as `refreshDtPairs`).
- **Conversion.** A value typed in the other unit is converted and stored to `UNIT_HOST_DP` (4) places **(call)**;
  blank or not a number writes blank. A drawing never writes the host, so switching back and forth cannot drift a
  value (SUITE 53.5; the browser check switches three times each way).
- **Display precision (call).** In the other unit a creatinine shows whole (µmol/L), a weight and height to 0.1 (lb,
  in); the read-back under the field gives the stored value ("= 0.70 mg/dL", "= 81.6 kg", "= 177.8 cm"), hidden in the
  canonical unit. Both are display only, labelled PREFERENCE (rule 8).
- **Refusals.** `checkValue` takes the field's measure; the check stays canonical against `INPUT_LIMITS`, and the
  message names the limits and the value in the unit typed ("Serum creatinine must be between 9 and 2,210 µmol/L. Got
  5,000.", `unitLimitMessage`). Under the canonical unit it is the message it always was. A serial row's refusal does
  the same. `formControlFor` maps a host to its visible field, so the error link focuses and marks the field typed in.
- **What the reader sees.** Creatinine follows the switch wherever it is shown, through one family of formatters
  (`fmtScr`, `scrShown`; `fmtScrMath` where a formula reads it, "62 µmol/L (0.70 mg/dL)"; `fmtScrKdigo` for KDIGO's own
  thresholds; `fmtScrRule` and `scrAltRange` for a model's published rule or range): the AKI banner, the serial-SCr trend
  and help text, the course strip's SCr values and titles, the renal advisories, the pre-dialysis SCr notes, the
  serial-SCr notes, the CrCl weight spread (Show the math), the Goti floor note, the Crass and Hughes covariate notes and
  print. KDIGO reads 26.5 µmol/L under µmol/L, the guideline's own number. Under mg/dL every string is byte for byte
  v3.22.0's (SUITE 53.4; engine parity 0). A creatinine switch redraws the live wording in the input columns and the
  course strip, whose values carry no unit beside them.

### Calls (Claude's, for review)

1. **Stored to 4 places** (`UNIT_HOST_DP`, PREFERENCE): below any assay's or scale's resolution (0.0001 mg/dL is
   0.009 µmol/L). Every whole µmol/L 9–2,210, 0.1 lb 44–880 and 0.1 in 39–98 comes back to itself (SUITE 53.2).
2. **One inches field**, no feet-and-inches entry, as the US record stores height.
3. **Weights and heights in results stay kg and cm**: doses are mg and mg/kg per kg in every source, and IBW, AdjBW
   and FFM are dosing quantities. Print's patient block shows the entered unit with kg or cm in brackets
   ("180 lb (81.6 kg)", "70 in (177.8 cm)").
4. **A switch ends a pending Clear's Undo**, as a profile load does: its snapshot holds fields typed in the unit before.
5. **Display digits**: whole µmol/L, 0.1 lb and in; the read-back 0.01 mg/dL, 0.1 kg, 0.1 cm.
6. **The canonical unit shows the stored value itself, never rounded (a deviation from the design, which said mg/dL
   "re-rendered to 2 decimals", kg 1 decimal, cm whole).** A field that rounds the canonical value shows a number the
   engine does not use: a profile's 80.25 kg would read 80.3 while the engine and print used 80.25, which is the
   design's own first anti-goal. So in mg/dL, kg and cm the field shows the host as stored, and a value entered in
   µmol/L and then switched to mg/dL shows 0.7014, the number the fit reads. The rounding calls apply to the other
   unit, where the read-back states the canonical value.
7. **Limits in the other unit are rounded inward**, so every value a message or the field's own limits offer is one the
   canonical check accepts: 25 kg is 55.1156 lb, offered as 55.2 (55.1 lb is 24.99 kg); 0.1 mg/dL is 8.84 µmol/L,
   offered as 9 (the design's own figure).
8. **The PD weight messages** ("25–300 kg") name the range in the unit typed too (`unitRange`), as `checkValue` does.
9. **A profile refusal** that names two columns' values names them in the unit typed with the stored value in brackets
   ("62 µmol/L (0.7014 mg/dL)"), so two values that look alike but differ are seen to differ.
10. **A model's own rule** (Goti 2018's SCr floor of 1.0 mg/dL) stays in the paper's mg/dL with µmol/L beside it, as
    the model covariate ranges do; KDIGO's thresholds switch, because the guideline states both.
11. **A result already on screen keeps its words** after a creatinine switch; every creatinine it shows names its unit.
    Rebuilding a result on a switch would collapse what is open and announce it again (D27's rule for a redraw). The
    course strip, whose SCr values have no unit beside them, is redrawn.
12. **The fields are `autocomplete="off"`**: a browser must not restore a number whose unit it cannot know (a reload in
    a browser without storage returns to kg). The host is the record.
13. **The Trough staleness fingerprint reads the host, not the field**, so a switch never stales a result.

### Constants and sources (rule 1)

- `SCR_UMOL_PER_MGDL = 88.4`: KDIGO Clinical Practice Guideline for Acute Kidney Injury (Kidney Int Suppl
  2012;2:1-138), which states its thresholds in both units (0.3 mg/dL = 26.5 µmol/L; 4.0 mg/dL = 353.6 µmol/L).
  Creatinine 113.12 g/mol: 10 mg/L ÷ 113.12 = 88.40 µmol/L.
- `KG_PER_LB = 0.45359237`: the international avoirdupois pound, exact by definition (1959).
- `CM_PER_IN = 2.54`: the international inch, exact by definition (1959). It already existed for IBW and now carries
  its source (rule 2: one constant).
- `UNIT_HOST_DP = 4` and the display digits: PREFERENCE (rule 8), as above.

### Tests

- SUITE 53 (53.1–53.10): the constants and their sources; the round trips (every whole µmol/L 9–2,210, every 0.1 lb
  44–880 and 0.1 in 39–98, no drift); the refusals in each unit and their accepted bounds; the formatters under both
  units and byte-identity under mg/dL at the converted sites (the AKI banner, the trend, the help text, the CrCl spread,
  the Crass and Hughes notes, the course strip, print); the host setter, a typed field, ten switches each way, the
  Undo ending; the error link's target; the default with no storage, a stored and an unknown preference; a profile
  snapshot canonical while the switch reads µmol/L and lb; a source check that no template string outside a
  seven-line allowlist prints a creatinine with a literal "mg/dL"; the version. `EXPECTED_TOTAL` 778. The version pins
  accept 3.23; nothing else moved.
- Mutants R10-1–R10-18 (the constants, the rounding, the canonical "as typed", the host setter, the typed field, the
  switch's drift and Undo, the error mapping, the message, the inward bounds, the formatters, the default and the stored
  preference): all killed.
- **Browser:** eleven new checks in a `v3.23.0` block (62 µmol/L, 180 lb and 70 in against 0.7014 mg/dL, 81.6466 kg and
  177.8 cm in both modules; switching back and forth; print; a profile saved under µmol/L loaded under mg/dL; serial
  rows; Clear and Undo; a switch ending Undo; an out-of-range µmol/L message and its link; the AKI banner; the
  preference after a reload; 375 px). The existing flows type into the visible field where they typed into a host id
  (`typeInto` maps the eight ids to their `-u` fields), and the visibility and focus checks that read `#scr` or `#tbw`
  read `#scr-u` and `#tbw-u`: a hidden host's `offsetParent` is always null, so the old checks would have passed for the
  wrong reason.

### Gates

- Syntax check OK. `phase2d_validation.cjs` 778/778, also under `TZ=Pacific/Auckland` and `TZ=UTC`;
  `phase3_simulation.cjs` 21/21; `phase4_regimen_validation.cjs` 49/49.
- `docs/audit/engine-parity.cjs --ref 21d5bfe` (v3.22.0): 225 calls compared, **0 differences**. No engine function
  changed; every converted string is byte for byte v3.22.0's under mg/dL.
- `docs/audit/mutation.cjs`: 197 of 197 killed (R10-1–R10-18 among them), exit 0.
- `docs/audit/browser-flows.cjs` under the production CSP: 294 of 294, 0 console problems.

## D36 — Clearance that follows serial creatinine (2026-12-01, v4.0.0)

Not clinically validated. Major version: the engine changes. The roadmap item the user approved on 2026-12-01 as the
highest-value one; the user asked for the whole roadmap to be built without further questions, so every decision below
that the user did not state is marked **(call)** for review. Design and its R124 addendum:
`docs/superpowers/specs/2026-12-01-v4.0.0-time-varying-clearance-design.md`.

**Why.** One creatinine, the newest, set clearance for the whole course. In a patient whose creatinine doubled on day 2,
every level from day 1 was fitted as if the kidneys had always worked at day 2's level; the fit blamed the mismatch on
the individual's clearance or volume, and today's dose inherited the error. The external review named this its top
clinical gap; DoseMeRx and InsightRX already vary clearance over time.

### Rulings

- **U25 (the user, 2026-12-01): "Step: last value holds".** Built first exactly so (commits `0092e9b`, `3416695`).
- **The escalation.** The probe the design asked for showed the step over-predicting the held-out level for every model
  in a creatinine that moves between draws (tables below, "Step against newest"). The brief said to escalate rather than
  tune; Claude stopped and reported.
- **R124 (numbered R119 until v4.3.0; renumbered because D32 already has an R119) (the controller, 2026-12-01; a deviation from U25, for the user to review; the user said "keep going" without
  choosing):**
  1. the clearance multiplier is **interpolated in a straight line between consecutive dated draws**; the earliest holds
     back before the first draw and the newest holds forward (projections unchanged: clearance now). Implemented as the
     probe did: the exact piecewise-constant propagation, the line sub-stepped at `CL_SCHED_SUBSTEP_H` (0.25 h), each
     sub-step at its midpoint's value;
  2. **Buelga and Hughes only.** Goti 2018 (off dialysis) keeps the most recent creatinine, as v3.23.0: the probe shows no
     held-out gain for Goti and a heavier clearance-now 90th percentile under every truth. Show the math says so in one
     line: "Goti 2018: clearance from the most recent creatinine; a clearance interpolated between draws did not improve
     its predictions in simulation (D36)." Dialysis null for every model, the override null;
  3. accepted deviations (below): `levelImpliedCL` routed, the schedule not saved with profiles, the help text reworded,
     the early-level classifier and `profileDomain`'s tail on clearance now.

### What changed

- **The schedule** (`clDrawsFor`, `clInterpSegments`, `clScheduleFor`). Each dated reading gives
  m = CLpop(reading) / CLpop(most recent reading) through the model's own population function and covariate rule, reading
  by reading: Buelga `buelgaPopPK(getBayesCrCl(scr), tbw).CL_pop` (CrCl floor 5, cap 150), Hughes
  `hughesPopPK(getHughesCrCl(scr), ffm).TVCL` (CrCl on fat-free mass, no cap). The most recent has m = 1, so
  `CL_ind` keeps its meaning, clearance now, read by every dosing function, the exposure matrix, the uncertainty and the
  Next line. The segments carry their draws (`sched.draws`) for the words. null, v3.23.0's path byte for byte: a model not
  in `CL_SCHED_MODELS` (Goti), fewer than two readings, every m within 1e-9 of 1, dialysis, the manual CrCl override.
- **One propagation (rule 2).** `clSchedWalk` walks the course in time order through every dose start and end, every
  schedule change and every time asked for; `predictConc1compSchedAt` and `predictConc2compSchedAt` carry the
  compartments exactly across each piece (`kel·m`; `k10·m` with `k12`, `k21` unchanged; the 2-compartment step is the
  closed-form 2 × 2 matrix exponential, β written as k10'·k21/α). A null schedule returns `predictConc1comp` /
  `predictConc2comp`'s own results, untouched; those kernels are unchanged. The objectives read every level in one walk.
- **Routed through the schedule:** the three objectives; `runBayesian`'s three fits and the result (`r.clSched`);
  `modelAgreement`, each model its own schedule (none for Goti); `predictFittedAt` (and so `fittedAUC`, `firstDosePlan`,
  the holds, `noSolutionHold`, `courseFinalIntervalExposure`, the HD readers, which are null on dialysis);
  `fitDiagnostics` (residuals, the level-anchored figure, the implied CrCl); `levelImpliedCL`; print's fitted column
  (`_prLevelRows`, now `predictFittedAt`); the chart (`drawProfileGraph`: fit, band and population prior; screen and
  print); and the measured Hold's carried slope (`measuredHoldLevel`, `fittedTerminalRate(r, m)`, `clSchedIntegral`).
  Steady-state closed forms (`ssCtrough2comp`, `ssPeak2comp`, `ssCurve2comp`, `evalRegimen`, `exposureMatrix`,
  `bayesDoseOptimizer`, `regimenDecision`) describe the future at clearance now and are unchanged. The Trough module, PD,
  CRRT, `solveIntervalK`, `fitKelFromEarlyLevel` and the HD paths are untouched.
- **Words.** The serial-SCr note: "Clearance follows each creatinine, interpolated between draws; the dose is sized at the
  most recent, X (time)." The same line in Copy summary, so in print. Show the math: "Clearance over the course", a row per
  draw (drawn, SCr, the model's CrCl, population CL, individual CL; the last marked now). The AKI caution (today's
  `changedAcrossFit`, a 0.3 mg/dL move) under a schedule: creatinine trails filtration in acute kidney injury, so clearance
  now may already differ from what the latest creatinine implies; Rybak 2020 (Table 2, recommendation 4, B-II) recommends
  monitoring in unstable (deteriorating or significantly improving) renal function. Without a schedule (Goti, the
  override) the v3.23.0 caution and note stand. The chart's print caption says the curves bend between draws. The
  serial-SCr help: "the dose is sized at the most recent SCr (on Buelga and Hughes clearance also follows each earlier SCr,
  interpolated between draws)". Every creatinine through `fmtScr` (SUITE 53.9 still passes: no new literal mg/dL).

### Calls (Claude's, for review)

1. **The earliest reading holds back to the start of the course** (the design's call).
2. **Dialysis gives no schedule for every model**, not only Goti-HD: D19's pre-dialysis creatinine may not be the newest
   reading, which would anchor clearance now on the wrong one (accepted by R124).
3. **The override holds every model constant**, Hughes included (the design's call).
4. **The undated creatinine field is not placed on the timeline** (unchanged).
5. **`levelImpliedCL` is routed through the schedule**, though the controller's recon listed it as not to be touched: it
   reads the fitted Bayesian result, and `fitDiagnostics`' level-anchored figure computes the same quantity for Buelga;
   one constant and one scheduled would print two clearances for one concept (accepted by R124).
6. **The schedule is not saved with a profile**: a profile's fit travels into exported case files, and the schedule's
   absolute draw times would bypass the case-file date shift (D33). The fingerprint already carries the serial readings
   (accepted by R124).
7. **The help text reworded**, and 52.4's wording pin moved with it, word for word (rule 9: no weaker).
8. **The early-level classifier (`earlyLevelFractions`) and `profileDomain`'s tail read clearance now**: neither
   predicts a concentration (accepted by R124).
9. **The Models comparison fits each model on its own schedule.** So a Goti fit, unchanged itself, can read a different
   confidence label when two readings are entered, because the Buelga row beside it now follows Buelga's schedule and the
   spread moves (SUITE 54.4 found and pins it: the Goti fit and regimen are identical, the label and the Models alert may
   differ). **Accepted by the user 2026-12-02** ("that's acceptable"): the label may differ; no change.
10. **Two readings at the same minute:** the later entered holds (as `selectEffectiveScr`).
11. **`CL_SCHED_SUBSTEP_H` = 0.25 h**, named as numerical (integration mechanics, like `PD_K_FLOOR`), not a preference: it
    orders nothing. Against RK4 of the linearly varying ODEs the error is 4.1e-5 relative at 0.25 h and 1.0e-5 at
    0.125 h (second order); SUITE 54.2 holds it under 1e-4, far below assay precision.

### The citation

Checked against the guideline's text (Rybak 2020, AJHP 77:835; a private extraction, not in this repository): "patients
with unstable (ie, deteriorating or significantly improving) renal function" is in **Table 2, recommendation 4 (B-II)**,
and in the section's summary list it is **recommendation 5**. The note cites Table 2 by name. Found in passing and not
changed: the MIC alert's "Rybak 2020 Rec 5" (D34) matches Table 2 numbering (the section summary numbers it 6) while
other citations (Rec 13, the HD table) follow the section summary; the project's numbering is mixed. Recorded for the user.

### Evidence

- **Kernels (SUITE 54.1, 54.2).** The exact propagation on a piecewise-constant schedule against an independent RK4,
  1- and 2-compartment, with changes inside an infusion, between doses and at a dose start: worst relative error about
  5e-15 (gate 1e-6). The interpolated schedule against RK4 of the linearly varying ODEs: 4.1e-5 at 0.25 h, 1.0e-5 at
  0.125 h (gate 1e-4 and a fourfold fall).
- **Null schedule (54.3, 54.4).** Bit-identical to the old kernels and objectives over a 400-case random sweep;
  `runBayesian` with one reading, and two that give one clearance, equal to the constant objective's fit; Goti with two
  different readings equal to the newest alone.
- **Multipliers (54.5).** Buelga linear in CrCl with its floor and cap; Hughes on FFM CrCl uncapped; Goti null; null
  with one reading, one clearance, dialysis and the override.
- **Projection (54.6).** After the most recent reading the projection is the constant one at `CL_ind`; doses given after
  it add exactly what they add at constant clearance (superposition, < 1e-9).
- **Engine parity against v3.23.0 (`b2338b1`): 0 differences** (225 calls; the corpus has no serial creatinine).
- **`validate-cases.cjs docs/audit/validation-fixtures`**, before (v3.23.0) and after (v4.0.0), identical:
  `#1 · buelga · 2 levels · CL 5.06 L/h · V 59.3 L · reference CL 4.50 (12.5%), V 50.0 (18.6%) · held-out level 9.5
  predicted 10.9 (15%)`; held-out mean error 1.42 mg/L; #2 skipped (renal replacement). The fixture has no serial
  creatinine.
- **Mutants R11-1–R11-27**, all killed.
- **Found by the browser check and fixed.** A page where no model tile was pressed has no `bState.model` and fits
  Buelga, but the first build looked the schedule up by `bState.model`, so that fit ran without one (the Node suites
  always set the model). The key is now the fit's own branch (`fitModelKey`); 54.7 runs a page with no model pressed and
  R11-27 kills the old lookup. The probe fitted through `clScheduleFor` directly and was not affected.
- **Browser checks** (the `v4.0.0` block): one reading shows none of it; two different readings show the note, the
  Copy summary line and the Show the math table; clearance now and the daily dose move as the probe predicts for a falling
  creatinine (Buelga, 2.0 then 1.2 mg/dL: clearance now 4.07 → 4.16 L/h, the regimen 1 g q12h both ways); print carries
  the line; Goti says it keeps the most recent; no sideways scroll at 375 px.

### The probe (`docs/audit/probe-tv-cl.cjs`)

Fictional patients from each model's own prior and residual error, 400 per model per seed. Creatinine readings at 06:00
on days 0–4 (t = −2, 22, 46, 70, 94 h), baseline 0.7–1.2 mg/dL, rising to a peak 1.8–3.0× on day 2 and falling to
1.35–1.7× by day 4. Nine q12h doses (Buelga and Goti 1 g over 1 h, Hughes 1.5 g over 1.5 h). Levels at 23.5, 51, 71.5 and
95.5 h with the model's published residual error. Truths: clearance follows creatinine **linearly** between draws; the
**step** itself; clearance **leads** creatinine by 24 h. Arms: **step** (U25), **interp** (R124, the probe's own copy),
**app** (the app's own `clScheduleFor` and objectives), **newest** (v3.23.0). Scores against the noise-free truth:
held-out A (95.5 h, just after the day-4 draw) and B (82 h, mid-interval), from a fit of the first three levels (median
|error|, mg/L); clearance now (fit of all four; median |error| and 90th percentile, %). Each cell: seed 20261201 / 31415.

**Truth: linear between draws**

| model | arm | held-out A | held-out B | CL now median % | CL now p90 % | A bias / CL bias (seed 20261201) |
|---|---|---|---|---|---|---|
| Buelga | step | 4.15 / 4.06 | 2.83 / 2.75 | 6.6 / 6.9 | 20.3 / 20.4 | +3.85 / +3.4 |
| Buelga | interp | 2.67 / 2.70 | 2.16 / 2.17 | 6.1 / 6.7 | 17.0 / 19.5 | -0.16 / +0.6 |
| Buelga | app | 2.67 / 2.70 | 2.16 / 2.17 | 6.1 / 6.7 | 17.0 / 19.5 | -0.16 / +0.6 |
| Buelga | newest | 3.25 / 2.96 | 2.21 / 2.22 | 20.1 / 19.7 | 28.7 / 29.6 | +1.88 / -17.7 |
| Goti | step | 4.65 / 4.65 | 3.93 / 3.89 | 17.0 / 16.0 | 49.4 / 54.6 | +3.70 / +7.8 |
| Goti | interp | 4.10 / 3.59 | 3.41 / 3.41 | 16.6 / 16.1 | 49.5 / 53.1 | +1.27 / +7.3 |
| Goti | app | 3.60 / 3.40 | 3.18 / 3.11 | 19.0 / 17.8 | 41.0 / 41.6 | +0.49 / -3.7 |
| Goti | newest | 3.60 / 3.40 | 3.18 / 3.11 | 19.0 / 17.8 | 41.0 / 41.6 | +0.49 / -3.7 |
| Hughes | step | 5.04 / 4.80 | 3.78 / 3.63 | 12.1 / 11.6 | 32.9 / 31.0 | +5.20 / +1.9 |
| Hughes | interp | 2.63 / 2.85 | 2.52 / 2.39 | 11.4 / 11.4 | 31.0 / 31.2 | +0.61 / +2.6 |
| Hughes | app | 2.63 / 2.85 | 2.52 / 2.39 | 11.4 / 11.4 | 31.0 / 31.2 | +0.61 / +2.6 |
| Hughes | newest | 2.74 / 2.96 | 2.48 / 2.54 | 15.0 / 16.5 | 30.3 / 31.0 | -0.07 / -7.8 |

**Truth: the step (the step arm is the true model)**

| model | arm | held-out A | held-out B | CL now median % | CL now p90 % | A bias / CL bias (seed 20261201) |
|---|---|---|---|---|---|---|
| Buelga | step | 2.53 / 2.42 | 2.05 / 2.14 | 7.4 / 6.8 | 20.1 / 20.7 | +0.06 / +2.0 |
| Buelga | interp | 3.23 / 3.25 | 2.44 / 2.29 | 8.4 / 8.2 | 19.5 / 19.9 | -2.95 / -2.2 |
| Buelga | app | 3.23 / 3.25 | 2.44 / 2.29 | 8.4 / 8.2 | 19.5 / 19.9 | -2.95 / -2.2 |
| Buelga | newest | 2.76 / 2.66 | 2.83 / 2.38 | 20.8 / 22.0 | 31.8 / 31.6 | -1.30 / -19.2 |
| Goti | step | 4.05 / 3.88 | 3.52 / 3.28 | 16.8 / 16.5 | 49.8 / 54.1 | +1.75 / +7.9 |
| Goti | interp | 3.50 / 4.01 | 3.22 / 3.21 | 17.1 / 17.3 | 49.9 / 51.2 | -0.34 / +6.5 |
| Goti | app | 3.45 / 3.66 | 2.88 / 3.48 | 20.5 / 19.9 | 45.0 / 40.6 | -1.11 / -3.7 |
| Goti | newest | 3.45 / 3.66 | 2.88 / 3.48 | 20.5 / 19.9 | 45.0 / 40.6 | -1.11 / -3.7 |
| Hughes | step | 2.63 / 2.54 | 2.43 / 2.28 | 12.3 / 11.9 | 33.6 / 30.9 | +0.68 / +2.4 |
| Hughes | interp | 3.25 / 3.11 | 2.64 / 2.32 | 12.2 / 11.9 | 31.6 / 31.6 | -3.03 / +0.2 |
| Hughes | app | 3.25 / 3.11 | 2.64 / 2.32 | 12.2 / 11.9 | 31.6 / 31.6 | -3.03 / +0.2 |
| Hughes | newest | 3.24 / 3.10 | 3.15 / 3.09 | 16.6 / 17.8 | 32.3 / 32.4 | -3.17 / -9.9 |

**Truth: clearance leads creatinine by 24 h**

| model | arm | held-out A | held-out B | CL now median % | CL now p90 % | A bias / CL bias (seed 20261201) |
|---|---|---|---|---|---|---|
| Buelga | step | 5.04 / 4.99 | 5.18 / 4.84 | 9.8 / 10.3 | 28.0 / 24.9 | +5.53 / +10.3 |
| Buelga | interp | 2.34 / 2.24 | 2.82 / 2.74 | 8.5 / 9.1 | 23.4 / 21.8 | +0.74 / +8.2 |
| Buelga | app | 2.34 / 2.24 | 2.82 / 2.74 | 8.5 / 9.1 | 23.4 / 21.8 | +0.74 / +8.2 |
| Buelga | newest | 3.02 / 2.88 | 2.42 / 2.43 | 14.0 / 13.6 | 25.1 / 24.3 | +2.54 / -12.1 |
| Goti | step | 6.12 / 6.11 | 5.63 / 5.42 | 17.4 / 14.6 | 60.0 / 49.0 | +5.63 / +14.1 |
| Goti | interp | 4.69 / 4.19 | 4.60 / 4.28 | 16.5 / 14.3 | 61.5 / 48.0 | +2.45 / +15.3 |
| Goti | app | 4.15 / 3.66 | 3.42 / 3.16 | 18.6 / 16.0 | 48.2 / 39.7 | +1.12 / +4.6 |
| Goti | newest | 4.15 / 3.66 | 3.42 / 3.16 | 18.6 / 16.0 | 48.2 / 39.7 | +1.12 / +4.6 |
| Hughes | step | 8.72 / 8.02 | 7.81 / 7.30 | 13.2 / 12.4 | 35.0 / 35.0 | +9.45 / +2.4 |
| Hughes | interp | 4.05 / 3.78 | 4.56 / 4.41 | 11.2 / 11.1 | 33.0 / 35.7 | +3.66 / +7.6 |
| Hughes | app | 4.05 / 3.78 | 4.56 / 4.41 | 11.2 / 11.1 | 33.0 / 35.7 | +3.66 / +7.6 |
| Hughes | newest | 3.08 / 3.35 | 2.54 / 2.71 | 12.2 / 12.3 | 27.9 / 28.1 | +1.95 / -2.0 |

Read plainly (the step-against-newest columns are the escalation's numbers, re-run on the same seeds):

- **The app reproduces the probe's interpolation exactly** for Buelga and Hughes, and the newest-creatinine fit for Goti,
  under every truth at both seeds.
- **Linear truth** (no arm exactly right): interpolation beats the step everywhere, and beats the newest creatinine on
  held-out A and on clearance now for Buelga and Hughes; held-out B is about level (Hughes 2.52 / 2.39 against
  2.48 / 2.54). The newest creatinine reads Buelga's clearance now 18% low on average.
- **Step truth** (the step is the true model): the step wins the held-out levels, as it must. Interpolation then over-
  corrects at A (bias about −3 mg/L) and is worse than the newest creatinine there for Buelga (3.23 against 2.76) and level
  for Hughes, but keeps the large gain in clearance now (Buelga 8.4% against 20.8%; Hughes 12.2% against 16.6%).
- **Lead truth** (filtration moves 24 h before creatinine): Buelga's interpolation is best at A and in clearance now and
  slightly worse at B (2.82 against 2.42). **Hughes's is worse than the newest creatinine at both held-out points (A 4.05
  against 3.08; B 4.56 against 2.54) and in the clearance-now tail (p90 33.0 against 27.9)**, though its median is a
  little better (11.2 against 12.2). No arm models creatinine kinetics; a lag this large favours the single newest value
  for the next level.
- **Goti**: no schedule beat the newest creatinine on held-out levels under any truth, and both schedules had a heavier
  clearance-now tail (p90 48–62% against 40–48%). So Goti keeps the newest creatinine (R124).

Nothing was tuned to these tables; the seeds and designs are the first ones run.

### Gates

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **789 / 789 pass** (`EXPECTED_TOTAL` 789: + 54.1–54.11), also under `TZ=Pacific/Auckland`
  and `TZ=UTC`. 52.4's wording pin and 51.5's case-file version pin moved with the release (no weaker); the version pins
  accept 4.0.
- `phase3_simulation.cjs`: 21 / 21. `phase4_regimen_validation.cjs`: 49 / 49.
- `node docs/audit/engine-parity.cjs --ref b2338b1`: **225 calls compared, 0 differences** (the corpus has no serial
  creatinine; every objective called without a schedule is v3.23.0's, bit for bit).
- `node docs/audit/mutation.cjs`: **224 of 224 killed**, 0 survived, 0 timed out.
- `docs/audit/browser-flows.cjs` (under the production CSP, `serve-csp.py` on 8777): **301 / 301, 0 console problems**
  (the first full run stopped on a navigation timeout under load, re-run; the second found the model-key fault above,
  fixed and re-run).
- `validate-cases.cjs docs/audit/validation-fixtures`: identical before and after (above).

### Open for the user

- **U25 or R124**: the step you chose, or interpolation between draws (the tables above).
- **Goti** keeps the most recent creatinine; whether its confidence label should read the Buelga row's schedule (call 9: accepted by the user 2026-12-02, no change).
- The project's mixed Rybak numbering (above).

## D37 — Continuous infusion in AUC Precision (2026-12-01, v4.1.0)

Not clinically validated. Minor version: a new feature on the v4 engine. The roadmap item the user approved on 2026-12-01;
the user asked for the whole roadmap to be built without further questions, so every decision below the user did not
state is marked **(call)** for review. Design: `docs/superpowers/specs/2026-12-01-v4.1.0-continuous-infusion-design.md`.

**Why.** A critically ill patient on a vancomycin infusion running round the clock could only be entered as doses and
answered as a dose and interval on 400–600. The guideline gives continuous infusion its own target, a steady-state
concentration, and its own monitoring: a level at any time once steady state is reached.

### Sources (rule 1), checked word for word against the guideline's text

Rybak 2020 (AJHP 2020;77:835-864), read from a private extraction (not in this repository). The project mixes the
section-summary and Table 2 numberings (D36), so each citation gives both.

- **Summary Rec 7 (Table 2 items 6 and 10), B-II:** continuous infusion "may be a reasonable alternative to conventional II
  dosing when the AUC target cannot be achieved"; "a loading dose of 15 to 20 mg/kg, followed by daily maintenance CI of 30
  to 40 mg/kg (up to 60 mg/kg) to achieve a target steady-state concentration of 20 to 25 mg/L may be considered for
  critically ill patients"; "AUC24 can be simply calculated by multiplying the steady-state concentration (ie, the desired
  therapeutic range of 20 to 25 mg/L throughout the entire dosing interval) by a factor of 24". Table 2 item 6 carries the
  first sentence ("…when the AUC target cannot be achieved (B-II)"), item 10 the dosing and the factor of 24 (both B-II).
- **The section's text:** the steady-state concentration "can be measured any time after steady state has been reached
  during CI"; "the PK/PD target for CI has not been validated".
- **Summary Rec 8 (Table 2 item 11), B-II:** nephrotoxicity with CI "appears to be similar or lower than that with
  intermittent dosing when targeting a steady-state concentration of 15 to 25 mg/L and a trough concentration of 10 to 20
  mg/L". Cited in Show the math; it sets no number.
- **Summary recommendation 9 (Table 2 item 7), A-III:** incompatibility "requires the use of independent lines or multiple
  catheters when vancomycin is being considered for CI". Written in full: SUITE 46.94 refuses its abbreviation anywhere in
  the app or its records (R105, where it had been a Table 2 number).
- **Summary Rec 12, A-II** (unchanged, D33): early and frequent AUC monitoring "especially when empiric doses exceed 4,000
  mg/day". Under CI the high-daily-dose alert says "measure a steady-state level early" instead of "a peak and a trough"
  (call 9).

### What changed

- **Entry.** A course row's duration accepts up to 24 h (`INPUT_LIMITS.tinf`, already 24; the field's own `max` was 6). "+
  Add infusion" (`k120`, `nextInfusionDefault`, `addBayesDose(preset)`) adds a row starting when the latest row ends, at its
  amount and duration (none yet: a 24 h row from now). The fit reads every row as entered: no new model, the kernels already
  superpose infusions of any length (SUITE 55.1: contiguous 24 h rows converge to D/(24·CL) within 0.1%, one and two
  compartments).
- **The switch** "Intermittent | Continuous infusion" in the Therapeutic target section (`k118`, `setCiChoice`,
  `bState.ciChoice`, `syncCiSwitch`, `ciModeOf`): the clinician's choice, else Continuous when the course ends in a CI
  (`detectContinuousInfusion`). A press re-runs a result on screen. It is in the input fingerprint; Clear and a profile load
  return it to "set from the course". The fit is the same whichever answer is asked for (55.11).
- **The decision** (`ciDecision`, `ciEvalRate`, `ciLattice`), reached through `regimenDecisionOf` when `decisionArgs.ci` is
  set (`ci: ciCtx` in each fit path's arguments; null for intermittent). `regimenDecision` itself is unchanged.
- **Pause** (`ciPausePlan`, `ciDosesStoppedAt`), **steady state** (`ciSteadyAt`, `ciSteadyHours`), the words (`ciActionHead`,
  `ciWhyText`, `ciPauseSentence`, `ciNextText`, `ciVerdictHTML`, `ciSummary`, `ciAnnouncement`, `ciRegimensHTML`,
  `ciCurrentSectionHTML`, `ciTinkerRowHTML`/`runCiTinkerer` with `k119`, `_prCiRecommendation`, and the CI branch of
  `_prRegimenSection`), and the dialysis refusal (`ciDialysisRefusalHTML`).
- **Surfaces:** the verdict (rate, per 24 h, mg/kg/day, steady state and AUC₂₄ with the plausible AUCs on 480–600, 90% of
  steady state by), Next, alerts (MIC as before; "Models cross a threshold" on 480/600), notes, Copy summary, the
  announcement, print (lead and Current regimen; the intermittent "Exposure on the current regimen" block is left out under
  CI, the infusion's steady state being in Current regimen), Regimens (a list of daily doses as rates, in place of the dose ×
  interval matrix; no weight-based q-interval line), Current regimen, Show the math (exposure, range, target), the Tinkerer's
  rate row. The intermittent projection row, first dose and Hold do not appear under CI.

### Calls (Claude's, for review)

1. **The switch's default** is Continuous when the course ends in a CI, else Intermittent (the design's call).
2. **Detection** (the design's call, sharpened): the trailing run of rows of 6 h or more, each starting within 15 minutes of
   the previous one's end; one such row qualifies; the rate is the last row's mg/h; a run counts as current only when a row
   of it has started (D26's R17 for a CI: planned bags alone are not a running infusion). "Steady state by" counts from the
   start of the run's latest stretch at the same rate, to the displayed 0.1 mg/h. A planned rate change entered as the last
   row is the rate judged.
3. **The aim** inside the band is its middle, 22.5 mg/L (the design's call).
4. **The rate** is the daily dose in 250 mg steps ÷ 24, shown to one decimal mg/h (the design's call).
5. **The order of a change** is the spec's: the most dots, then the smallest change in daily dose, then the aim, then the
   smaller dose. This is strict "most dots", where `regimenDecision` takes any regimen within `CONTINUE_MARGIN_DOTS` of the
   best and then the fewest interval steps; with no interval there is nothing for that window to trade against. The margin
   filter for leaving an in-range rate is kept as in `regimenDecision`; under strict most-dots it is redundant in practice,
   so its mutant was replaced by one that removes the most-dots rule (R12-7).
6. **Ceilings:** the daily ceiling (4,500 mg) and AUC₂₄ 700 apply; the per-dose ceiling does not (the design's call). A
   running rate above the daily ceiling is not recommendable but not unsafe (D-a), with the same caution line. A bag over
   4,000 mg cannot be one row (`INPUT_LIMITS.dose`); split it.
7. **Pause** (the design's call, sharpened): the fitted level only. The intermittent Hold's measured level carried down the
   fitted slope (U1) is not used: under an infusion the drug is still going in, so a carried level would be wrong. With no
   infusion running (the switch from intermittent) the line reads "Do not start the infusion before <time>; then start at R".
8. **No loading dose** with drug on board (the design's call); a start from intermittent dosing says so.
9. **The 4 g a day alert** keeps its threshold and sources; under CI it asks for a steady-state level rather than a peak and
   a trough, which an infusion does not have.
10. **The weight for mg/kg/day** is actual body weight, as the guideline's weight-based doses; the note is a caution (it shows
    inline), never a rate.
11. **Dialysis:** Continuous, detected or chosen, is refused on haemodialysis with the way back ("Use intermittent dosing");
    PD, CRRT and hybrid are refused before anything is parsed, as before (the design's call).
12. **The severe-renal hold** (CrCl under 10, no level) keeps its answer under either switch: no CI context is built there.
13. **Intermittent chosen on a CI course** gives the intermittent answer with one caution that the course ends in an
    infusion, so the switch between the two is never silent (the design's anti-goal).
14. **An infusion row keeps its duration** when its amount is typed (`autoFillTinf` leaves 6 h or more alone): the
    intermittent infusion time would have turned a typed 24 h bag into a bolus. The only intermittent change: a row of exactly
    6 h (the old maximum) is no longer re-timed.
15. **A level drawn during an infusion period** is not warned about under CI: it is the steady-state level CI asks for.
16. **No CI projection row.** The intermittent "Project next doses" row is removed under CI; the curve shows the rows entered.
    A rate projection is left for a later release.
17. **The Tinkerer's rate field** is limited to 1–400 mg/h (`INPUT_LIMITS.ciRate`, a UI plausibility limit, not clinical).

### Constants (rule 1 sourced; rule 8 preferences)

| Constant | Value | Status |
|---|---|---|
| `CI_CSS_MIN_MGL`, `CI_CSS_MAX_MGL` | 20, 25 mg/L | Sourced: summary Rec 7 (Table 2 item 10), B-II |
| `CI_AUC24_MIN`, `CI_AUC24_MAX` | 480, 600 | Derived: 24 × the band (Rec 7's factor of 24) |
| `CI_MAINT_MIN_MG_KG`, `CI_MAINT_MAX_MG_KG` | 30, 60 mg/kg/day | Sourced: Rec 7, "30 to 40 mg/kg (up to 60 mg/kg)"; a note only |
| pause threshold (`ciPauseThresholdMgL`) | 29.2 mg/L | Derived: `AUC24_ABSOLUTE_MAX` / 24 |
| `CI_CSS_AIM_MGL` | 22.5 mg/L | PREFERENCE (rule 8): orders rates after dots and change, picks a first rate; can change a dose |
| `CI_MIN_INFUSION_H`, `CI_CONTIGUOUS_H` | 6 h, 15 min | PREFERENCE (rule 8): detection; set the switch's default and the current rate |
| `CI_SS_FRACTION` | 0.9 | PREFERENCE (rule 8): times the Next line; never a rate |
| `INPUT_LIMITS.ciRate` | 1–400 mg/h | UI plausibility limit, not clinical |

Reused unchanged: `CONTINUE_MARGIN_DOTS`, `DOSE_MAX_TDD_MG`, `AUC24_ABSOLUTE_MAX`, `MATRIX_DOSE_STEP`, `HOLD_SEARCH_STEP_H`,
`HOLD_SEARCH_MAX_H`, `HIGH_DAILY_DOSE_ALERT_MG`, the uncertainty rows and `attainmentDots` (on 480–600).

### Evidence

- **SUITE 55 (55.1–55.14):** steady state of contiguous 24 h rows (1- and 2-comp, < 0.1%); detection (contiguous, a 15 min
  gap, an 18 min gap, intermittent doses, a load before the run, a short last row, the 6 h threshold, a rate change, the same
  displayed rate, planned bags); continue or change over a sweep of rates and clearances (the margin, most dots then the
  smallest change, the aim on an exact tie, ruling 3, safety above AUC₂₄ 700, R12's nearer-band change and its no-better
  continue, the start); ceilings (no per-dose ceiling, the daily ceiling, D-a's caution, the cap-bound alarm, the refusal, the
  4 g alert's CI wording); a fitted course through `runBayesian` (the rate's steady state and AUC₂₄ equal the closed form at
  the fitted clearance; the fit is the ordinary objective on the rows as entered); the Next line, Copy summary, announcement,
  Regimens, print, notes and the Tinkerer; a change from a low rate; the pause and its time against an independent search;
  the mg/kg note; the dialysis refusal; the switch both ways; entry; sources and preferences; the version.
- **Engine parity against v4.0.0 (`75d830e`): 0 differences** (225 calls; the corpus has no CI rows and no switch).
- **Mutants R12-1–R12-28**, all killed. Five older mutants' find strings matched the new CI code too and were re-anchored
  on the same intermittent lines, the mutation unchanged: I4-08, U5-f, R9-3, R9-5, R11-20.
- **Version pins** in phase2d accept 4.1 (`4\.[01]`); 54.11 now accepts 4.0's successors; 55.14 pins 4.1.0.
- **Browser checks** (the `v4.1.0` block, real input under the CSP): "+ Add infusion" builds three contiguous 24 h rows and
  keeps 24 h when the amount is typed; the switch reads Continuous after the run and the answer is a rate; Next asks for a
  level at steady state and no Hold, first dose, projection row or matrix appears; the Regimens list; print; the Tinkerer by
  Enter; Intermittent by a real click re-runs as intermittent with the caution, and Continuous brings the same rate back on
  the same fit; 375 px with no sideways scroll and 44 px switch options.

- **46.83's pinned "Not implemented" item moved with the release**, word for word in README and CLAUDE.md: "continuous
  infusion" became "continuous infusion outside AUC Precision or on any dialysis path" (no comma or full stop: the test
  splits the list on them). The check is as strict as before.

### Gates

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **803 / 803 pass**, exit 0 (`EXPECTED_TOTAL` 803: + 55.1–55.14); also under
  `TZ=Pacific/Auckland` and `TZ=UTC`, exit 0.
- `phase3_simulation.cjs`: 21 / 21. `phase4_regimen_validation.cjs`: 49 / 49.
- `node docs/audit/engine-parity.cjs --ref 75d830e`: **225 calls compared, 0 differences**.
- `node docs/audit/mutation.cjs`: **252 of 252 killed**, 0 survived, 0 timed out (831 s), exit 0.
- `docs/audit/browser-flows.cjs` (under the production CSP, `serve-csp.py` on 8777): **310 / 310, 0 console problems**,
  exit 0.

### Open for the user

- Every call above, in particular: strict most-dots for a change (call 5), the pause on the fitted level only (call 7),
  no CI projection yet (call 16), and the switch's default from detection (calls 1, 2).
- The loading dose for a patient with no drug on board is v4.2.0's (the zero-dose start).

## D38 — A starting regimen in AUC Precision with no dose given (2026-12-01, v4.2.0)

Not clinically validated. Minor version: a new feature. From the external review's finding ("Cannot run 0-dose empiric
dosing in AUC Precision … clicking Run Bayesian analysis with zero doses throws 'Add at least one dose…'"), on the roadmap
the user approved on 2026-12-01; the user asked for the whole roadmap to be built without further questions, so every
decision below the user did not state is marked **(call)** for review. Design:
`docs/superpowers/specs/2026-12-01-v4.2.0-zero-dose-start-design.md`.

**Why.** A pharmacist opening AUC Precision for a new patient had to go to the Trough module, or invent a dose, to get a
first regimen. With the demographics and creatinine entered, the chosen model's population estimate already answers it.

### Sources (rule 1), checked word for word against the guideline's text

Rybak 2020 (AJHP 2020;77:835-864), read from a private extraction (not in this repository). Each citation gives the
section-summary number and the Table 2 item, as D37 did (R105).

- **Summary Rec 10 (Table 2 item 12), B-II:** "In order to achieve rapid attainment of targeted concentrations in
  critically ill patients with suspected or documented serious MRSA infections, a loading dose of 20 to 35 mg/kg can be
  considered for intermittent-infusion administration of vancomycin". Table 2 item 12 words it "for intermittent
  administration".
- **Summary Rec 11 (Table 2 item 12, second sentence), B-II:** "Loading doses should be based on actual body weight and not
  exceed 3,000 mg" (`HD_LOADING_MAX_MG`, unchanged).
- **Summary Rec 12 (Table 2 item 13), B-II:** "A vancomycin loading dose of 20 to 25 mg/kg using actual body weight, with a
  maximum dose of 3,000 mg, may be considered in obese adult patients with serious infections"; "Initial maintenance doses
  of vancomycin can be computed using a population PK estimate of vancomycin clearance and the target AUC in obese
  patients" (the summary only; Table 2 item 13 does not carry this sentence).
- **Summary Rec 7 (Table 2 item 10), B-II:** "a loading dose of 15 to 20 mg/kg, followed by daily maintenance CI of 30 to 40
  mg/kg (up to 60 mg/kg)".
- **Obesity (Dosing in Obesity text):** "Obesity is defined as a body mass index (BMI) of ≥30 kg/m2".
- **When maintenance starts (the Loading Doses text):** "After administration of the loading dose, the initiation of the
  maintenance dose should occur at the next dosing interval (eg, an interval of every 6 hours indicates initiating the
  maintenance dose 6 hours after the start of the loading dose)". The spec placed this "after Rec 11"; in the guideline it
  is in the Loading Doses section's text, before summary Rec 10 (the quote is as the spec gives it; only its place differs).
- **Supporting, not a number:** the same section, "Loading doses are recommended in patients who are critically ill or in
  the ICU, require dialysis or renal replacement therapy, or are receiving vancomycin CI therapy". It is why the ICU box
  stands for "critically ill" here.

### What changed

- **The refusal** in `runBayesian` now applies only to a level with no dose ("A level is entered but no dose: add the doses
  given before it, or delete the level for a starting regimen."). With no dose and no level, `zeroStart`: the fit window
  is now (`selectEffectiveScr` reads the fit's now for its nearest reading), and the result carries `start: { load }`
  (`startLoadingDose`), off dialysis only.
- **The population answer is the no-level path, reused (rule 2):** nothing new is fitted. With no level the MAP fit is not
  run on any model (every η is 0), so the fit, `regimenDecisionOf` (no current regimen: a start), `exposureMatrix`, the
  dots, the alerts and Show the math's exposure read as they do for a course with doses and no level. 56.1 checks the
  regimen, the clearance, the Models panel and the Regimens panel against a one-dose course, Buelga, Goti and Hughes.
  `modelAgreement` now also compares with no dose when there is no level (a level with no dose is never compared), so the
  Models panel shows each model's population estimate (`priorComparisonHTML`) as before a first level.
- **The loading dose** (`startLoadingDose`, `START_LOAD_KINDS`): under a continuous infusion Rec 7's 15–20 mg/kg; otherwise,
  ICU ticked, Rec 10's 20–35; otherwise BMI of 30 or more (weight and height), Rec 12's 20–25; otherwise none. The point in
  the range is `START_LOAD_RANGE_POINT` (0.5: 17.5, 27.5 and 22.5 mg/kg), times actual body weight, rounded to 250 mg
  (`roundDose250`), at most `HD_LOADING_MAX_MG`; infused as `autoTinf` reads (an hour per gram, half-hour steps). It is a
  line above the regimen or rate (`startHeadHTML`), never folded into it, with its range, source, point and cap named.
- **When** (`startDosePlan`, through `firstDosePlan`): the first dose now, or at a chosen time (k82, never before now).
  With a loading dose, maintenance is timed by `firstDosePlan` on the loading dose (due one interval after it starts), so
  the level by then, the times and a hold read as for any first dose; the first 24 h's AUC₂₄ is from the first dose, the
  loading dose included. Under a continuous infusion the rate starts when the loading dose ends; steady state and the Next
  line count from there (`ciPlanOf`, `ciSteadyAt`), and k82 moves them (`refreshHoldSlots`, `#b-ci-from`, `#b-ci-ss`).
  The first-dose line reads "Loading dose <time> · maintenance <time> · then … · level by then …", or "Loading dose <time>
  · infusion from <time>", or "<time> · then …" (`startReadoutHTML`); its time field edits the first dose.
- **Words:** "Starting regimen (population estimate): no dose given yet" above the loading dose and the regimen; Copy
  summary and the announcement lead "Starting regimen (population estimate), no dose given yet: loading dose … (27.5
  mg/kg; Rybak 2020, summary Rec 10), then …" (`startSentence`); print the same (`_prRecommendation`,
  `_prCiRecommendation`). Confidence stays the no-level tier, "Population estimate", with "No dose and no level yet — the
  model's population estimate for this patient; nothing is fitted." Show the math's Fit line says nothing is fitted; the
  Parameters columns read "This estimate" and "Population value"; Explore reads "population estimate"; the guideline line
  no longer says the regimen above "is the one fitted". Under a continuous infusion the why ends "No dose has been given,
  so the loading dose is above." instead of D37's "No loading dose is offered with drug on board."
- **The chart** (`refreshProfileGraph`, `startPlannedDoses`): the loading dose and `START_PLANNED_DOSES_DRAWN` (4)
  maintenance doses, or two days of the rate, drawn as a projection from the first dose; `drawProfileGraph`'s
  `opts.start` leaves out the fitted curve and the prior, and the key shows the band and "Projected doses (population
  estimate)" only. "Project next doses" replaces the regimen, after the same loading dose.
- **The placeholder** says "With no dose entered yet, Run gives a starting regimen, with a loading dose where the guideline
  recommends one."
- **A stale answer:** with no dose the ICU box sets the loading dose, so it joins the input fingerprint
  (`bayesInputFingerprint`) and a changed box marks the answer stale; with a dose entered the fingerprint is v4.1.0's.
- **Unchanged:** Goti-HD with no dose gives D16's Rec 13 table (no start, no loading line); PD, CRRT and hybrid refuse
  before anything is parsed; the severe-renal hold (CrCl under 10, no level) keeps its answer, one loading dose on Rec 11
  then a level, with no start loading line and nothing drawn.

### Calls (Claude's, for review)

1. **The middle of each range** is the loading dose (the spec's call): `START_LOAD_RANGE_POINT`, a PREFERENCE that can
   change a dose.
2. **No loading dose** when neither ICU nor BMI 30 and intermittent (the spec's call). Without a height and without ICU the
   BMI is unknown and no loading dose is given; the screen does not say so (open below).
3. **Which range (the spec's order, sharpened):** a continuous infusion takes Rec 7's range even with ICU ticked or BMI 30
   or more, because Rec 10 is "for intermittent-infusion administration"; then ICU (Rec 10), then BMI (Rec 12). The spec
   listed ICU first and CI third without saying which wins when both apply.
4. **The plan is not written into the course table** (the spec's call): the pharmacist enters doses as given.
5. **The maintenance dose after a loading dose is held like any first dose:** firstDosePlan judges it on the loading dose's
   fitted level, so a maintenance dose due while that level is 20 mg/L or more moves to when it falls (Buelga, Hughes) or
   carries the U5 caution (Goti). Not in the spec; it follows the hold the app already has.
6. **The first-dose line under a continuous infusion** exists for a start only (loading dose and infusion start, editable
   by k82); a running infusion has none, as in D37.
7. **Next** is `nextLevelTiming` reused (rule 2), which asks for "a level within 30 min before the second dose" of the
   regimen, the dose after the first maintenance dose. The spec's parenthesis described it as "a pre-dose level before the
   third or fourth maintenance dose, as it advises for a course with no level"; that is not what the function advises for a
   course with no level, so the function's own advice stands, the same as for a one-dose course. **For the user to
   review.**
8. **The ICU box stands for "critically ill"** (Rec 10's population, with the supporting text above).
9. **The Dose Tinkerer's course figure** (U20) needs a dose history and is not shown for a start.

### Constants (rule 1 sourced; rule 8 preferences)

| Constant | Value | Status |
|---|---|---|
| `START_LOAD_ICU_MIN_MG_KG`, `START_LOAD_ICU_MAX_MG_KG` | 20, 35 mg/kg | Sourced: summary Rec 10 (Table 2 item 12), B-II |
| `START_LOAD_OBESE_MIN_MG_KG`, `START_LOAD_OBESE_MAX_MG_KG` | 20, 25 mg/kg | Sourced: summary Rec 12 (Table 2 item 13), B-II |
| `START_LOAD_OBESE_MIN_BMI` | 30 kg/m² | Sourced: Rybak 2020's definition of obesity (Dosing in Obesity) |
| `START_LOAD_CI_MIN_MG_KG`, `START_LOAD_CI_MAX_MG_KG` | 15, 20 mg/kg | Sourced: summary Rec 7 (Table 2 item 10), B-II |
| `HD_LOADING_MAX_MG` (reused) | 3,000 mg | Sourced: summary Rec 11 (Table 2 item 12), B-II |
| `START_LOAD_RANGE_POINT` | 0.5 | PREFERENCE (rule 8): the point in each range; sets the loading dose, so it can change a dose |
| `START_PLANNED_DOSES_DRAWN` | 4 | PREFERENCE (rule 8), display only: maintenance doses drawn after a start's loading dose |

Reused unchanged: `MATRIX_DOSE_STEP` (`roundDose250`), `autoTinf`, `TROUGH_HIGH_MGL` and the hold's search, the CI band and
`CI_SS_FRACTION`, `TROUGH_TIMING_WINDOW_H` (the Next timing).

### Evidence

- **SUITE 56 (56.1–56.13):** zero doses run and equal the no-level answer for a one-dose course with the same inputs
  (Buelga, Goti, Hughes: regimen, clearance, Models and Regimens panels); the loading-dose rule (ICU, BMI 30 exactly and
  just under, CI over ICU and BMI, the cap with its infusion time, rounding, none); through runBayesian, the order of the
  lines, the source words, maintenance one interval after the loading dose, the level by then and the first 24 h's AUC₂₄
  against the closed form, the time field, a chosen time and a time before now; no loading dose; a continuous-infusion
  start (the rate from the loading dose's end, steady state and Next from there, k82 moving all three); a level with no
  dose refused; Goti-HD's Rec 13 table and the PD, CRRT and hybrid refusals; nothing fitted on any surface; Copy summary,
  announcement and print; the chart (the doses drawn, and a recording canvas showing no prior or fit stroke under a start);
  sources and preferences; a course with a dose unchanged, and ICU in the input fingerprint only with no dose; the version.
- **With a dose entered nothing changes:** engine parity against v4.1.0 (`ef6a8cd`) **0 differences** (225 calls; the corpus
  never runs with zero doses). Beyond the corpus, eleven fictional courses with doses (one dose, ICU, a fitted Goti course,
  Hughes with and without a level, a planned dose, a continuous infusion, CI chosen on an intermittent course, Goti-HD, the
  severe-renal hold, the projection row) rendered through runBayesian against `ef6a8cd` and this build: the results HTML,
  Copy summary, announcement and print were identical, character for character (the version string aside).
- **Tests updated, none loosened:** two source-text pins on `refreshProfileGraph` (SUITE 13 "The arrival plays once", 40.8)
  now match the new call exactly (`held: course.held, start: startR }`); the version pins accept 4.2 (`4\.[0-2]`, and 51.5's
  case-file version); 55.14 accepts 4.1's successors; 56.13 pins 4.2.0.
- **Mutants R13-1–R13-29**, all killed.
- **Browser checks** (the `v4.2.0` block, real input under the CSP, fictional 62 M, 80 kg, 178 cm, SCr 1.0, no row in
  the course table): Run gives a start, not the refusal, and the placeholder says so; ICU ticked, the loading dose (2.25 g)
  leads above the regimen with Rec 10's range and Rec 11's cap; the first-dose line gives the loading dose now and
  maintenance one interval later, and the curve draws the plan as a projection with no posterior or prior in its key; a
  first-dose time typed three hours later moves both; print and Copy summary say "Starting regimen (population
  estimate)"; ICU unticked, no loading dose and the first dose now; Continuous infusion pressed, Rec 7's loading dose (1.5 g)
  and the infusion from its end, Next counting steady state from there; 375 px with no sideways scroll.

### Gates

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **816 / 816 pass**, exit 0 (`EXPECTED_TOTAL` 816: + 56.1–56.13); also under
  `TZ=Pacific/Auckland` and `TZ=UTC`, exit 0.
- `phase3_simulation.cjs`: 21 / 21, exit 0. `phase4_regimen_validation.cjs`: 49 / 49, exit 0.
- `node docs/audit/engine-parity.cjs --ref ef6a8cd`: **225 calls compared, 0 differences**, exit 0.
- `node docs/audit/mutation.cjs`: **281 of 281 killed**, 0 survived, 0 timed out (1005 s), exit 0.
- `docs/audit/browser-flows.cjs` (under the production CSP, `serve-csp.py` on 8777 serving this folder): **318 / 318, 0
  console problems**, exit 0.

### Open for the user

- Every call above, in particular: the middle of each range (call 1), CI over ICU (call 3), the hold on a maintenance dose
  after a loading dose (call 5) and the Next timing (call 7).
- Whether a patient with no height entered, not in ICU, should be told that the BMI, and so Rec 12's loading dose, could
  not be read.

## D39 — The input forms: methods apart from dialysis, optional settings folded (2026-12-01, v4.3.0)

Not clinically validated. Minor version: a visible change to the input forms, presentation only (engine parity 0, no
default and no id a harness, saved profile or case file reads changes). From the UX review (26/40), added to the roadmap by
the user on 2026-12-01 ("yes add the form redesign to the roadmap"); the user asked for the roadmap to be built without
further questions, so every decision below the user did not state is marked **(call)** for review. Design:
`docs/superpowers/specs/2026-12-01-v4.3.0-form-redesign-design.md`.

**Why.** On a phone the input column ran about 2,700 px before its run button; the Trough mode row mixed four methods with
a renal replacement (peritoneal dialysis), which since D28 is the patient's and set by one selector; and optional settings
sat open beside required ones.

### Measured (Playwright under the CSP, `serve-csp.py` on 8777; empty form)

Each section is measured from its heading to the next visible heading (the divider and gaps included), so the two tables
compare like with like; the last section runs to the end of the profiles block. Heights in px; identical at 1280 and
375 px except where two numbers are given (1280 / 375).

| Section | v4.2.0 (`d216a88`) | v4.3.0 |
|---|---|---|
| **Trough-Based** Patient (with amputation) | 463 | 453 |
| Renal function | 670 | 248 |
| Regimen preferences | 225 | 225 |
| Loading dose | 119 | 123 |
| PK model | 383 | 52 |
| Therapeutic target | 235 | 248 |
| Saved profiles | 253 | 44 |
| **AUC Precision** Patient | 383 | 383 |
| Renal function (with serial SCr) | 481 | 242 |
| Model | 319 / 402 | 267 / 239 |
| Dosing course | 623 | 426 / 374 |
| Therapeutic target | 311 | 334 |
| Saved profiles | 253 | 44 |

**At 375 px, top of the input column to the run button, empty form:**

| Module | v4.2.0 | v4.3.0 | Fall |
|---|---|---|---|
| Trough-Based | 2,716 | 1,717 | 36.8% |
| AUC Precision | 2,633 | 1,746 | 33.7% |

(The spec's "about 2,900 px" and its 1280 px heights were measured on v4.1.0 with the sections' own boxes; the table above
is this build's method, before and after.) At 1280 px the column is its own scroller with the run button pinned, as before.

### What changed

- **The mode row** (`.calc-mode-bar`) carries Initial dosing, Steady-state trough, Two levels and Random level. The
  Peritoneal dialysis tab (`#mode-btn-pd`) and its handler (`k84`) are gone: PD is set by the Renal replacement selector,
  as CRRT, haemodialysis and hybrid are, and `setCalcMode('pd')` already runs through `setRrt`. Off None the four tabs keep
  `aria-disabled`, the line saying why and the one-press way back (`k113`). AUC Precision's PD refusal link (`k93`) still
  opens the PD form.
- **Folds** (`details.form-fold`, `FORM_FOLDS`): the input column's disclosure (the scope-flags / PD-settings `<details>`:
  a 44 px summary in the column's soft ink) wearing the evidence sections' drawn chevron. Closed by default; the gist after
  the label names every value inside that differs from its default (in full ink when one does), or says none is set:
  - Trough, **Amputation**: "none" or the segments ("Right leg: Below knee").
  - Trough, **Creatinine options**: cystatin C, the CrCl weight basis, the CrCl override, baseline SCr and Known AKI
    ("Cystatin C 1.10 mg/L · CrCl override 60 mL/min"), or "none set". What they produce stays outside the fold: the CrCl
    and its advisories above it, the discordance, the override in use and the AKI stage below it.
  - Trough, **PK model**: "Clearance VancoPK · volume VancoPK · the defaults", or the models chosen.
  - AUC Precision, **More about the target**: MIC and the scope flags (moved here from the Model section, `#b-scope` now the
    group inside), and the ASHP/IDSA target line: "MIC 1 mg/L · no scope flags", or what is set. The target and the
    Intermittent / Continuous switch stay open.
  - AUC Precision, **Serial SCr — time-varying renal function** (call 3): "none entered", or the rows and the latest
    complete reading as typed ("3 rows · latest 1.4 mg/dL (2026-11-14 06:00)"). The trend it drives stays outside.
  - AUC Precision, **How the course is read** (call 4): the current intended regimen ("current regimen detected from the
    doses", or "set to q8h") and the notes on entering infusions and levels.
  - **Saved profiles** (both): "N saved" or "none saved", the heading in the summary.
  - Never folded: required inputs, the Renal replacement selector, the model tiles, the course tables, the run button.
- **The gists follow the form** (`syncFormFolds`, `foldValues`, one pure gist function per fold): after every delegated
  click, input, change and key (whether or not a handler ran), and by name after a profile load (a case import loads through
  it), Clear, both Undos, a copy across (`k99`) and a unit switch; `renderProfileList` writes the profiles' count
  (`syncProfileFolds`). Nothing is stored: open or closed is per visit (call 1).
- **A refusal opens the fold around its field:** `formTargets` opens every closed disclosure around the field it points at
  and around each control it marks (`openFoldsAround`, innermost first), so the mark is in sight; the error link
  (`focusFormTarget`) opens them again if closed since, then focuses; a profile refusal opens the profiles' fold.
- **Phone only (≤ 1000 px; from 1001 px the column is laid out as before):** AUC Precision's title and its Clear action share
  a row (`.panel-head`, `display: contents` on the desktop); "+ Add dose" and "+ Add infusion" share a row
  (`.course-add-row`). At every width the model tiles stay two by two (the ≤ 420 px one-column rule from 2026-09-05 is gone,
  call 5).
- **The start after a hold (carried from v4.2.0):** the announcement read "… Then Starting regimen …"; after "Then" the
  sentence now starts in lower case (`thenJoined`). Copy summary and print are separate sentences and keep the capital.

### Calls (Claude's, for review)

1. **Open or closed is per visit** (the spec's call): never stored, every fold closed on load.
2. **Amputation folds in Trough-Based only.** The spec said "Patient (both)"; AUC Precision has no amputation control.
3. **Serial SCr folds** (beyond the spec's list). The spec's groups alone took AUC Precision from 2,633 to 2,443 px (7%),
   short of goal 4's third. Serial creatinine is an optional input group (the field says "optional"); its gist counts the
   rows and names the latest reading, so a time-varying clearance is never out of sight.
4. **"How the course is read" folds the current intended regimen and the two entry notes** (beyond the spec's list, for
   goal 4). The override is an optional input whose gist names it when set; the notes are teaching text, one step away.
   The course tables and their add actions stay open.
5. **Phone layout to reach a third in AUC Precision:** with calls 3 and 4 the column was 1,907 px (27.6%); the model tiles
   two by two on a phone (1,796), then the title and Clear on one row and the two add actions on one row (1,746, 33.7%). The
   desktop layout is unchanged (the `.panel-head` wrapper is `display: contents` from 1001 px).
6. **The Trough PK model has no "suggested" model** (the spec asked the gist to say "suggested"): VancoPK is the marked
   default, so the gist says "the defaults" when both selects are VancoPK.
7. **The CrCl override's gist** says "CrCl override ticked, not applied" when the box is ticked with no valid value (the
   override is not applied then); a value behind an unticked box is not named (it changes nothing).
8. **An empty MIC** reads "MIC not entered, read as 1 mg/L": `runBayesian` reads an empty MIC as 1 (`parseFloat(…) || 1`);
   the gist says so rather than "MIC 1 mg/L".
9. **The ASHP/IDSA target line moved into "More about the target"** with the MIC it qualifies.
10. **`#mode-btn-pd` is the one id removed** (the spec removes the tab); every other v4.2.0 id is kept
    (`docs/audit/v4.2.0-form-snapshot.json`), and `#b-scope` is now a group, not a `<details>`, so the flags are one click
    away rather than two.

### Evidence

- **SUITE 57 (57.1–57.12):** the four-method row and no `k84`, the selector's PD option and the way back; every fold in
  `FORM_FOLDS` and every input inside each fold with a gist entry (the list fails when an input is added without one; the
  serial row's fields read from `addScrRow`); every fold closed in the markup; defaults and ids against the v4.2.0
  snapshot (`docs/audit/form-snapshot.cjs`, `docs/audit/v4.2.0-form-snapshot.json` from `d216a88`; 137 input and select
  defaults identical; one id gone, `mode-btn-pd`); each gist function; `syncFormFolds` into a stub form; the refresh hooks;
  `openFoldsAround` and `formTargets` opening nested folds; the start after a hold; the CSS and the version.
- **Tests updated, none loosened:** 41.13 pins the selector's PD option and no tab, in place of the tab (k84 left its
  handler list); the version pins accept 4.3 (`4\.[0-3]`), 55.14 and 56.13 accept their successors, 57.12 pins 4.3.0.
- **Mutants R14-1–R14-31**, all killed.
- **Browser** (the `v4.3.0` block, real input under the CSP): the four-method row; every fold closed with its default
  gist; PD by the selector, the locked tabs and the way back; typing and a press update a gist that stays in sight closed;
  save, Clear, Undo and load update the gists; MIC 2 and ECMO in the target's gist; a serial SCr row with no time refused
  with its fold closed opens the fold, and its link (fold closed again) opens it and focuses the field; the desktop column
  as before; at 375 px the run button at least a third nearer in each module against the v4.2.0 numbers above, no sideways
  scroll, 44 px summaries, Clear on the title's row. The existing flows open a fold before typing into, pressing or choosing
  in a control inside it (a wrapper on the locator, a real click on the summary), and select Peritoneal dialysis in the
  selector where they pressed the tab; nothing else in them changed.

### Gates

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **828 / 828 pass**, exit 0 (`EXPECTED_TOTAL` 828: + 57.1–57.12); also under `TZ=UTC` and
  `TZ=Pacific/Auckland`, exit 0.
- `phase3_simulation.cjs`: 21 / 21, exit 0. `phase4_regimen_validation.cjs`: 49 / 49, exit 0.
- `node docs/audit/engine-parity.cjs --ref d216a88`: **225 calls compared, 0 differences**, exit 0.
- `node docs/audit/mutation.cjs`: **312 of 312 killed**, 0 survived, 0 timed out (949 s), exit 0.
- `docs/audit/browser-flows.cjs` (under the production CSP, `serve-csp.py` on 8777 serving this folder): **328 / 328, 0
  console problems**, exit 0 (ten `v4.3.0` checks).

### Open for the user

- Every call above, in particular the two folds beyond the spec's list (calls 3 and 4: serial SCr, and the current intended
  regimen with the entry notes) and the phone layout that reaches the third in AUC Precision (call 5: 33.7%, 9 px inside the
  goal).
- Whether the PK model gist should say "suggested" for some model in the Trough module (call 6: there is none today).

## D40 — The fixes deferred from v4.2.0 and v4.3.0 (2026-12-01, v4.3.1)

Not clinically validated. Patch: fixes only. The user asked on 2026-12-01 to "fix all these issues, push and deploy" after
the v4.3.0 hand-over listed its deferred minors. No dose, default, id or engine result changes (engine parity 0 against
`83eac1e`).

### What each issue was, and what was done

1. **"Random level" alone on a second row (Trough mode row, desktop).** The 373 px desktop column held three of the four
   nowrap labels, so the row broke three and one. The methods bar is now a grid whose least track is a quarter of the bar
   while the bar is 560 px or wider and half of it below (`clamp(25%, (560px - 100%) * 999, 50%)` under `auto-fill`), so
   it is four in a row (742 px column, 800 px window) or two by two (the desktop column and the phone), never three and
   one. The rule selects `.calc-mode-bar[aria-label="Calculation mode"]`; the Random level scenario bar (two buttons, the
   same class) keeps its rules **(call: two by two in the desktop column, not one row of four smaller labels)**.
2. **AUC Precision sat 9 px inside v4.3.0's one-third phone goal.** At ≤ 600 px the input column's sections are 16 px
   apart (22 px from 601 px; the desktop is unchanged). At 375 px with an empty form the run button is now 1,681 px from
   the column's top in AUC Precision (36.2% nearer than v4.2.0's 2,633; 74 px inside the goal) and 1,645 px in
   Trough-Based (39.4% nearer than 2,716) **(call: spacing, not another fold)**.
3. **The browser harness read Playwright's private `Locator._selector`.** It now records each locator's selector as it is
   made (a `WeakMap` filled by wrappers on `page.locator` and on a locator's `locator`, `first`, `last`, `nth` and
   `filter`), and the fold helper reads that. Behaviour unchanged: the existing 328 checks pass.
4. **The "80% range (simulated)" key beside the empty chart** (the severe-renal hold with no dose given draws no dose,
   so no curve and no band). The key (`#b-band-legend`) is hidden at render for a severe-renal start and on every redraw
   while no dose is drawn; ticking "Project next doses" draws doses and brings it back.
5. **"Then Starting regimen" with a capital S** was already fixed in v4.3.0 (`thenJoined`, 57.11); nothing to do.
6. **A start with no height and no ICU tick (BMI unknown, no Rec 12 loading dose, no reason shown).** It cannot happen in
   use: AUC Precision needs a height for Cockcroft-Gault (`readBayesPatient` returns null without one) and refuses ("Could
   not calculate CrCl") before a start is formed, so a start's BMI is always known. A note was written and then taken out
   as unreachable; 58.1, the browser check and mutant R15-5 pin the refusal instead, so the question returns if a height
   ever becomes optional.

Goti's confidence label in the Models comparison with two dated creatinine readings (D36 call 9): accepted by the user
on 2026-12-02 as it stands.

### Evidence

- **SUITE 58 (58.1–58.5):** a start always has a height (the refusal precedes the start; `readBayesPatient` without a
  height); the loading-dose kinds for a start with a height; the band key's render and redraw rules; the methods-bar grid
  rule and the scenario bar's rules; the version. 57.12's version pin accepts 4.3.x.
- **Mutants R15-1–R15-6**, all killed.
- **Browser** (the `v4.3.1` block, real input under the CSP): the mode row two by two at 1440 px and at 375 px; the
  scenario bar on one row; no height refused before any start; a start with a height and BMI 25 has no loading dose; the
  severe-renal start with no "80% range" key, and the key back once "Project next doses" draws doses; nothing sideways.

### Gates

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **833 / 833 pass**, exit 0 (`EXPECTED_TOTAL` 833: + 58.1–58.5); also under `TZ=UTC` and
  `TZ=Pacific/Auckland`, exit 0.
- `phase3_simulation.cjs`: exit 0. `phase4_regimen_validation.cjs`: exit 0.
- `node docs/audit/engine-parity.cjs --ref 83eac1e`: **225 calls compared, 0 differences**, exit 0.
- `node docs/audit/mutation.cjs`: **318 of 318 killed**, 0 survived, 0 timed out (970 s), exit 0.
- `docs/audit/browser-flows.cjs` (under the production CSP, `serve-csp.py` on 8777): **335 / 335, 0 console problems**,
  exit 0 (seven `v4.3.1` checks).

## D41 — Fit vs measured leads with the clinical reading (2026-12-02, v4.4.0)

The user's review (2026-12-02), of a one-level Goti case (39 M, 102.3 kg, 167.6 cm, SCr 0.9; 2.5 g then 1 g q12h x 2;
one level of 20.3 mg/L 35.5 h after the first dose; their screen read predicted 15.9, +4.4 mg/L, +1.25 σ, Low
confidence, Buelga 463 and Goti 598): the section "spends too much space explaining Bayesian mechanics and not enough
space helping the pharmacist answer: should I trust this recommendation, what does this level suggest, what should I do
next". The user chose to keep the section closed with a plainer closed line (choice (a)), and asked for the work without
further questions. Not clinically validated. Minor release: what the section says changes; no number, dose, default or
engine result does (engine parity 0).

### What changed

1. **The closed line** reads what the level did and the rating: "Level higher than predicted (+4.4 mg/L) · Low
   confidence" ("A level …" with several levels; "Level matches the fit" within 1 σ). It was "Modest disagreement ·
   worst 1.3 σ". The section stays closed by default (the user's choice (a)).
2. **Opened, in this order:** "Confidence: Low"; the level as the user's Metric | Value table (measured, predicted,
   difference, standardised residual; several levels keep one row each); **Interpretation**; **Recommended action**;
   then **Advanced PK explanation**, closed (opened in print, as every disclosure is).
3. **Interpretation** (`fitInterpretation`): "The measured concentration is modestly higher than expected. This may
   indicate that the patient's vancomycin clearance is lower than predicted from the entered renal function. If so,
   actual exposure could be higher than the Bayesian AUC estimate reported above." Then, when the rating is Moderate or
   lower and there is a reason to give: "Because only one concentration is available and the applicable models differ
   widely on exposure (AUC₂₄ 463–598 mg·h/L), exposure remains uncertain." On dialysis the clearance is "lower than the
   model predicts for this patient" (it is not read from renal function there).
4. **Recommended action** (`fitActionHTML`, its own slot `#b-fit-action`): the Next line's own sentence, quoted, with
   "(the Next line at the top)"; "Re-run the fit when that level is back, before settling the maintenance dose" when
   that sentence asks for a level; the band's check of the dose, infusion and draw times; and under Low or Very low,
   "Interpret the current dose recommendation cautiously". k82's chosen time redraws it with the Next line.
5. **Advanced PK explanation:** what led the section before, kept: the posterior and shrinkage paragraph (with σ), the
   MAP sentence, why the interpretation says "may", the clearance that would reproduce the level, the one-level
   identifiability sentence, and the level-anchored clearance.
6. **FIT_BANDS** keep label, tone and the timing check; `verdict` and `clinical` are gone (the interpretation is
   `fitInterpretation`'s), and each band carries its `degree` ("modestly", "substantially").

### Calls (Claude's, for review)

1. **"Get another level" is quoted, not decided here.** The review asked the section to say "obtain the recommended
   follow-up level". Since D26 only the Next line decides whether to draw a level (the fit band once said "a further
   concentration is recommended" beside a Next line saying "would add little"). The action list quotes the Next line's
   sentence, so the two cannot disagree; in the review's case it reads "A further level is recommended." Cost if wrong:
   none on screen; the wording is the Next line's, not the review's.
2. **"May" and "could", never "probably"** (kept from the engine audit 2026-09-28): under a correctly centred prior the
   residual's sign is right about the AUC's error only about half the time. The reason is in the Advanced explanation.
3. **The title stays "Fit vs measured"**, not "Fit Check": the empty-sections line and the user's own name for the
   section use it.
4. **The level-anchored clearance moves to Advanced**, as the review listed. It is the figure behind "exposure could be
   higher"; a reader who wants the size of the gap opens one disclosure.
5. **The identifiability sentence** now ends "re-running the fit on the same level does not change that; a second
   level does", so it cannot read against the action "re-run the fit when that level is back".
6. **The test fixture's level.** On this build the review's 20.3 mg/L sits +0.62 σ from the Goti fit (predicted 17.1;
   the review's screen read 15.9 and +1.25 σ, its infusion times are not known), so it reads "Level matches the fit ·
   Low confidence", still with the uncertainty sentence and the Next line's sentence in front (59.10). The miss is
   tested at 30 mg/L on the same patient and doses (+7.2 mg/L, +1.16 σ, Moderate).

### Evidence

- **SUITE 59 (59.1–59.10):** the review's patient through runBayesian and the render: the closed line and closed
  section; the order of the default view and the mechanics only under the closed disclosure; the interpretation's
  sentences and no "probably"; the first action is the Next line's sentence and nothing of its own about a further
  level; `fitGist` and `fitInterpretation` on a close fit, a low miss, several levels and dialysis, with no "Because"
  under High or without a reason; `fitActionHTML`'s items; the k82 redraw; the disclosure's 44 px target, reduced
  motion and print; the version; the review's own 20.3 mg/L as a close fit. Three earlier tests moved with the wording
  (the band fields, the shrinkage explainer's class, the gated identifiability sentence); the version pins accept 4.4.x.
- **Mutants R16-1–R16-9**, all killed; R15-6 now reverts 4.4.0.
- **Browser** (the `v4.4.0` block, real input under the CSP): the closed line and closed section; opened, the table,
  interpretation and actions show and the mechanics stay under a closed 44 px disclosure; the first action is the Next
  line's sentence; the disclosure opens to the mechanics; nothing sideways at 375 px.

### Gates

- JS syntax check: OK.
- `node phase2d_validation.cjs`: **843 / 843 pass**, exit 0 (`EXPECTED_TOTAL` 843: + 59.1–59.10); also under `TZ=UTC` and
  `TZ=Pacific/Auckland`, exit 0.
- `phase3_simulation.cjs`: exit 0. `phase4_regimen_validation.cjs`: exit 0.
- `node docs/audit/engine-parity.cjs --ref 4173abe` (v4.3.1's `index.html`): **225 calls compared, 0 differences**, exit 0.
- `node docs/audit/mutation.cjs`: **327 of 327 killed**, 0 survived, 0 timed out (1,241 s), exit 0.
- `docs/audit/browser-flows.cjs` (under the production CSP, `serve-csp.py` on 8777): **340 / 340, 0 console problems**,
  exit 0 (five `v4.4.0` checks).

## D42 — The suggested model follows the institutional flow chart (2026-12-21, v4.5.0)

The user's investigation request (2026-12-21) began with a case. Before a level, the calculator had suggested Goti 2018
for an obese patient (BMI 33.8) with stable creatinine; the user's institution uses Buelga 2005 for such a patient.
The request asked whether the model selection before a level is right, and set three rules:
- fix verified defects only;
- explain broader changes before making them;
- "do not introduce artificial model-selection rules designed to reproduce this one case".

The full investigation is private (`../reports/model-selection-2026-12-21/`); it found **no mathematical or
implementation defect**. Its findings:
- Both models reproduce their papers.
- The original screen reproduces exactly.
- One level does not settle which model is right: Bayes factor Goti:Buelga 2.1.

The user chose that the suggestion follow **who the patient is**, as their institution's protocol routes patients
(MHHS 2024 vancomycin protocol, flow chart p. 5). They declined demoting Buelga or adding a "blood cancer" box ("that
limits the use of that model severely"), and approved the design on 2026-12-21.

Not clinically validated. **Minor release.** What changes:
- the tile marked "suggested for this patient";
- one quiet sentence;
- one new box.

No dose, default model, decision or confidence changes. The suggestion never selects a tile.

### The routing (`getModelRecommendation`, `renalInstability`, `readModelRoute`)

In order; the first match wins:

| # | Condition | Suggestion | Source |
|---|---|---|---|
| 0 | Intermittent haemodialysis | Goti 2018 · HD | D22, unchanged. Ahead of the chart's vasopressor question: the protocol's 2-compartment model "cannot be used for hemodialysis patients", and Goti-HD is the only dialysis model here |
| 1 | On vasopressors (new box `#b-vaso`) | Goti 2018 | Chart step 1 |
| 1 | Pregnancy (the existing scope flag) | Goti 2018 | Chart step 1, "up to 14 days after delivery" |
| 2 | SCr above 6 mg/dL | None: "one-time doses by levels" | Chart step 5 and its footnote |
| 3 | Unstable renal function | Goti 2018 | Chart step 4 |
| 4 | SCr 3 mg/dL or more | Goti 2018 | Footnote "SCr > 3 → 2-compartment"; step 2 sends only "SCr < 3" to the 1-compartment model |
| 5 | BMI 40 or more | Hughes 2024 | Chart step 2, "obese model" |
| 6 | Otherwise | Buelga 2005 | Chart step 2, the 1-compartment model |

**Unstable renal function** is the protocol's definition: "a 0.5 mg/dL or 50% increase from baseline".
- The newest dated serial creatinine is compared with the lowest one before it. A fall is not an increase.
- Fewer than two readings cannot show a rise. The reason then says so: "renal function read as stable: no serial
  creatinine to show a rise".
- The undated main creatinine field cannot be placed in time (D36). It joins only the SCr thresholds, and only when no
  serial reading exists.

The constants are `MHHS_UNSTABLE_RISE_MGDL`, `MHHS_UNSTABLE_RISE_FRACTION`, `MHHS_ONE_COMP_MAX_SCR_MGDL` and
`MHHS_LEVELS_ONLY_SCR_MGDL`. They are sourced, not preferences.

Every reason except haemodialysis starts "MHHS protocol:" and ends with the patient's own figure. The public screen
names the institution. The precedent is U19, `AUC_DOSE_MAX_PER_DOSE_MG`. No protocol text beyond the definitions above
enters the repository.

**Gone:**
- BMI 30–39.9 → Goti;
- ICU → Goti;
- two or more levels → Goti.

The protocol has none of these. The BMI 30–39.9 advisory stays, minus its Goti clause:
- no model is validated there;
- Hughes is not recommended, or is a comparator from BMI 39;
- draw levels early.

The one-level identifiability note on Goti stays.

**The boxes:**
- **On vasopressors** routes only. Its hint reads "(routes to the 2-comp model)", short enough to stay on one line at
  375 px; a two-line hint pushed Run 27 px down and failed the v4.3.0 reach check. It is in the input fingerprint, case files and sessions; a file without it restores
  it unticked. Clear unticks it.
- **ICU** stays, because it sets a start's loading dose (Rybak 2020 Rec 10). It no longer routes, and its hint reads
  "(sets the loading dose)".
- The tile mark follows every input, beside `syncFormFolds`, so a creatinine row or the folded pregnancy box moves it at
  once.

**Buelga's tile** reads "1-comp · haematology cohort". Its title says the model was built in adults with haematological
malignancy, who cleared vancomycin faster than other adults (Buelga 2005, Discussion).

### The quiet line (`preLevelModelsText`)

**When:** before a level (`agPrior`), with Buelga in use and a regimen on screen.

**What it says:** one sentence in the confidence slot, which print reads, and in the Copy summary, which k82 keeps.
"Before a level, the other models put this regimen at AUC₂₄ X on Goti 2018 (2-comp)", plus ", Y on Crass 2018" where
Crass applies.
- Under a continuous infusion it reads the rate × 24.
- It is not an alert, not a note and not spoken.
- It exists because Buelga's population clearance runs 1.2–1.8× Goti's across CrCl 20–150, so the gap is present for
  almost every patient. An alert would fire for everyone.

**R115 is superseded in part.** `agPrior` now has a second reader, this sentence. It still never reaches confidence,
the decision or the alerts (48.3 pins all three).

For the case-derived fixture on 1.5 g q8h the sentence reads "AUC₂₄ 852 on Goti 2018 (2-comp), 698 on Crass 2018"
beside Buelga's 474.

### Calls (Claude's, for review)

1. **SCr above 6 means one-time doses whether or not renal function is unstable.** The footnote is unconditioned. The
   FAQ puts exactly 6 with the 2-compartment model.
   - *Cost if wrong:* a stable SCr above 6, off dialysis, gets no suggestion. The tiles stay the clinician's.
2. **Haemodialysis first,** against the chart's drawn order (spec R-d).
3. **Hughes keeps its paper's floor of 40,** against the protocol's "BMI > 40" (spec R-e). The protocol's obese model
   is a conference poster that cannot be reproduced.
4. **The ICU box is kept** for the loading dose. A separate vasopressor box is added rather than replacing it (spec R-a;
   the user approved "replacing" before the loading-dose link was found).
5. **The quiet line is not in the spoken announcement.** The spec names Copy summary and print only.

### Tests and evidence

- **SUITE 60** (60.1–60.14):
  - every row and boundary: SCr 2.99, 3.0, 6.0, 7.0; a rise of 0.49 against 0.5; 50% against 48%; a fall; one
    reading; the lowest earlier baseline; BMI 39.9 against 40;
  - the removed rules;
  - "no model" in the banner, mismatch and gist;
  - the readers and their mg/dL host;
  - save, restore and Clear;
  - live marking;
  - the case-derived fixture (relative hours, no dates): the screen's 474 / 14.9 and 395 / 12.4; the priors at the
    level time, 13.7 and 20.2; the line's 852 and 698;
  - contrasting fictional patients: lean, CKD, AKI, pregnancy, class 3;
  - the line's gates and placement;
  - the version.
- **Re-pinned to the new rule, none weakened:**
  - SUITE 15's BMI 30–39.9 test, 45.3, 47.5 (Goti → Buelga);
  - 40.9 (the six-argument call);
  - 48.3 (narrowed to the one new reader);
  - 57.3 (an explicit `ADDED` map for `b-vaso`, unticked);
  - the version pins, widened by one minor.
- **Mutants:** R17-1–R17-27. R14-19 and R15-6 were re-anchored and R16-9 retargeted.
- **Browser:** five v4.5.0 checks.

**Parity against v4.4.0 (`6c0b3d3`): 35 differences, all in `getModelRecommendation`.** The corpus calls it twice for
each of five patients (1 level; 2 levels with ICU), and all 10 calls change.

| Kind | Count | What |
|---|---:|---|
| New fields | 20 | `rule` and `renal`, on each of the 10 calls |
| Reason text | 10 | Now "MHHS protocol: …" |
| Suggestion | 5 | Goti → Buelga: BMI 32.1 at one level and at two levels with ICU; ICU with two levels at 55, 62 and 80 kg |

No other engine call moves.

### Final review (fresh reviewer, whole branch)

No critical findings. Two important findings, both fixed test-first:

1. **The quiet line appeared under the severe-renal hold** (CrCl below the hold threshold, no level). It quoted an
   AUC₂₄ for the regimen the card deliberately withholds. Now it is gated on `!r.lowCrClHold` (48.3 and 60.12; R17-27).
2. **"No model" also dropped the class-3 obesity caution.** With SCr above 6 and BMI 40 or more, the answer card lost
   "Hughes 2024 is fitted to class 3 obesity …" and the banner lost "Consider switching to Hughes" and the BMI 30–39.9
   advisory, all present in v4.4.0. The spec forbids changing an existing caution, so they are back; only the
   "Suggested" part is absent (60.3; R17-12 and R17-13 retargeted).

**Deferred minors:**
- The quiet line prints twice: the printed summary and the confidence block both carry it, as confidence already did.
- "One-time doses by levels" shows only in the Models section after a run. Before a run, no tile is marked and the form
  says nothing.
- The banner reads "Suggested: MHHS protocol: … no model is suggested".
- Ticking vasopressors after a run marks the answer stale, as pregnancy and creatinine already do.
- With no SCr entered, the stored reason says "SCr under 3"; it is not shown before a run.

## D43 — A 2 g dose only when nothing smaller works (2026-12-21, v4.6.0)

**The user's ruling U23 (2026-12-21).** The user said: "i'm getting annoyed seeing a lot of 2.25g q24h instead of a q12h
regimen or 2g q12 instead of q8h regimen". Those regimens are usual at the institution whose protocol set U19's 2,500 mg.
They are not usual at the site where the user uses this calculator ("maybe i can see 2g q12h").

The user was shown three choices, with a grid of first regimens (CL 1.5–10 L/h, V 56 L, target 450):

| Choice | First regimens of 2 g or more |
|---|---:|
| v4.5.0 (U19, U21, U22) | 12 of 35 |
| The 2 g ceiling only | 3 of 35 |
| **2 g only if needed** (chosen) | **0 of 35** |
| A setting for each site | not built |

Not clinically validated. **Minor release:** the recommended dose changes. Design:
`docs/superpowers/specs/2026-12-21-dose-cap-design.md`.

### What changed

1. **`AUC_DOSE_MAX_PER_DOSE_MG` is 2,000 mg again.** This reverses U19. The constant keeps its name and its readers:
   the optimiser, the regimen lattice, the exposure matrix, the charted-regimen check and the cap-bound alarm. 4.5 g a
   day and AUC₂₄ 700 still bind. Loading doses are not bounded by it.
2. **A 2 g dose competes only when nothing below 2 g does the same job.** This reverses U21.
   - In `rankRegimenCandidates`, when any in-band regimen has a single dose below 2 g, only those compete.
   - In `regimenDecision`, after the safety, band and margin filters, a 2 g candidate is dropped when one below 2 g
     remains.
3. **On an exact tie the 2 g dose yields** (2 g q24h → 1 g q12h), as before U22.
4. **The trough-20 floor outranks the rule** (the final review's C1). The first-regimen floor sets a danger trough
   aside only among exact exposure ties, and the first build ran the 2 g filter before it. So at CL 1.70, V 130,
   target 580 it answered 1 g q24h (trough 21.0) while 2 g q48h, the same AUC, had a trough of 17.8. It also carried an
   alarm saying "consider extending the interval". The review found 150 of 46,032 1-comp and 182 of 35,964 2-comp grid
   points like this, all at targets of about 560–600. Now the 2 g regimens are set aside only when the best exposure
   below 2 g keeps a member under 20, or the band's best has none (`bestTieSafe`). 61.7 pins the case and a grid;
   R18-6 and R18-7 are its mutants.

### What did not change

- **A running regimen is judged as before.** A charted 2 g q12h in range is continued, not moved to q8h for
  convenience. A charted dose above 2 g is "above the conventional ceiling" again: not recommendable, not unsafe (U3).
- **Nothing leaves the band.** The filter acts only inside the set that already reaches 400–600, or that already earns
  the change. On the grid every answer is in band unless the ceilings bind (61.3), and the review found no change that
  moves farther from the band and no continue/change verdict that flips (0 of 48,600 decisions).
- **Within the band, an answer can be lower** (the review's M1; corrected from "nothing moves toward underexposure").
  - First regimens: CL 9 gives 1.25 g q8h (AUC 417) instead of 2 g q12h (444).
  - Changes: removing 2 g lowers the pool's best, and "fewest interval steps" then keeps the same interval. Of 48,600
    decisions the review sampled, 5,454 picks moved and 1,323 had 1 or 2 fewer plausible AUCs in range (of 20), with
    AUC up to 64 lower.
  - Example: charted 2.5 g q48h at CL 2 now changes to 1.75 g q48h (AUC 438, 10 of 20) where 1 g q24h (500, 11 of 20)
    was also on offer; v4.5.0 gave 2 g q48h (500, 11 of 20).
  - Each pick still beats the current regimen by the margin. Put to the user: whether a change should prefer the most
    in-range dots below 2 g before the fewest interval steps.
  - **The user's ruling U31 (2026-12-21): "Yes that is acceptable".** The order stands as built (fewest interval steps
    first); a change may have 1 or 2 fewer of 20 plausible AUCs in range than the 2 g pick it replaces. No code change.
- **The lowest-trough tie is no longer always named** (the review's M3). When the safe 2 g member is not needed, 2 g
  q48h (52 M case) and 2 g q24h (76 M case) leave "Same exposure, different shape"; they remain in the Regimens grid.
- **Out of scope:** the Trough module and the dialysis paths (2 g already); U20, the Tinkerer's course figure.

### The user's examples

| CL (L/h) | v4.5.0 | v4.6.0 | AUC₂₄ |
|---|---|---|---|
| 5 | 2.25 g q24h | 750 mg q8h | 450 |
| 4.25 | 2 g q24h | 1 g q12h | 471 |
| 9 | 2 g q12h | 1.25 g q8h | 444 → 417 |
| 2.5 | 2.25 g q48h | 1.25 g q24h | 450 → 500 |

### Parity against v4.5.0 (`2f9c8ba`): 191 differences (before and after the C1 fix: the corpus reaches no C1 case)

D32's 195 in reverse:

| Where | Differences | What |
|---|---:|---|
| `bayesDoseOptimizer` | 24 | Four answers: 2 g q24h → 1 g q12h at CL 4.2 (twice); 2.25 g q12h → 1.5 g q8h at CL 9.7 (twice) |
| `exposureMatrix` | 167 | Its dose range, which loses the 2.25 g and 2.5 g rows |

### Tests

- **SUITE 61** (61.1–61.7):
  - the ceiling;
  - no 2 g first regimen while an in-band regimen below 2 g exists, on a CL × target grid;
  - every answer in band unless cap-bound;
  - the user's cases;
  - each filter's place;
  - the version;
  - the trough-20 floor over the rule (61.7, the final review's C1).
- **SUITE 50.1–50.6 now record the reversal.** The ceiling-as-argument mechanism is still tested at 2,500 mg.
- **The D32 re-pins are restored** to their values from before D32, each noted: the 76 M tie test, 43.1, 43.4, 43.6,
  43.11, 43.19, 44.2 and 44.14c–e. Two are re-pinned instead:
  - the 52 M tie test now asserts the Q12H 500 mg tie (before D32 it asserted the Q48H one, which U23 sets aside);
  - 44.21 and 44.33 keep their 2.75 g fixtures and quote the 2,000 mg limit.
- **Mutants:**
  - R7-1, R7-3 and R7-4 are retargeted: with the ceiling at 2 g, their old form was equivalent to the code.
  - R18-1 to R18-7 are new (R18-6 and R18-7 for the C1 fix); R7-4, R18-1 and R18-3 were re-anchored on it.
- **Browser:** the D26 high-clearance change reads 1.5 g IV q8h again, and the D32 grid check reads "stops at 2 g".

## D44 — Baseline creatinine, KDIGO AKI staging and an early level in AUC Precision (2026-12-21, v4.7.0)

Not clinically validated. Minor: a new input and a new answer line; **the dose never moves** (engine parity 0 against
v4.6.0, `1e7bf35`).

### The request and the user's rulings

The user (2026-12-21): "ability to choose baseline scr (or baseline scr range) in the AUC part so it can detect AKIs,
define type 1, 2, 3... AKIs and detect?" They chose "flag and route to Goti". On dosing they wanted a balance between
"overly cautious to getting subtherapeutic levels" and "too aggressive", and declined any cut-off without strong
evidence: "i don't want to arbitarily pick a cut off unless strong evidence behind that". They noted that "load, then a
random level at 24 h" can leave a patient who still clears well subtherapeutic, while it suits a patient who already
clears poorly. **U26** (the timing): "early level before the second or third dose is fine (depending on schedule q12h,
q24h)". The design (`docs/superpowers/specs/2026-12-21-aki-baseline-design.md`) was approved as "yes, build it as v4.7.0".

Rybak 2020 Table 2 recommendation 4 (B-II; the section summary's item 5, as D36 records) recommends monitoring "for … patients with unstable (ie,
deteriorating or significantly improving) renal function". It leaves the frequency to clinical judgment and sets no
time. So U26's timing is a PREFERENCE (rule 8): `AKI_EARLY_LEVEL_DOSE_LONG_TAU` (2, q24h or longer),
`AKI_EARLY_LEVEL_DOSE_SHORT_TAU` (3), `AKI_EARLY_LEVEL_LONG_TAU_H` (24). It times a level and never moves a dose.

### Approaches considered

| | What | Why not |
|---|---|---|
| A | Flag only | The user wanted the routing |
| B | Flag, route, and schedule by stage or CrCl (a soft schedule, or dosing by levels below a cut-off; a lower-half target) | No evidence sets the cut-off or the lower target; creatinine lags the fall in clearance, so any CrCl cut-off reads a number that is already behind |
| **C** | **Flag, route, and balance by timing (chosen)** | The regimen is the model's own at today's creatinine; an early level replaces the creatinine estimate with the patient's own clearance |

### What it does

- **Input:** "Baseline SCr" in AUC Precision's Serial SCr fold: one value, or a range (a second, upper value). Both are
  unit hosts (`b-scr-baseline`, `b-scr-baseline-hi`, mg/dL; the visible `-u` fields follow the switch). One reader:
  `scrBaselineOf` / `readScrBaseline` (`{ lo, hi }` ordered; no lower value, no baseline; an upper value alone is ignored).
  Listed in `FORM_FOLDS`; the gist names it ("baseline 0.6–0.8 mg/dL"); in the fingerprint, profile save and load (blank
  when a pre-v4.7.0 profile has none), Clear. Action `k121` redraws the stage and the tile mark.
- **Staging (KDIGO 2012, creatinine only; the flag says so):**
  - `kdigoFoldStage(scr, baseline)`: against an undated baseline only the folds stage (1.5×, 2.0×, 3.0×), and 4.0 mg/dL
    or more is stage 3 only with an AKI. The one implementation for a baseline (rule 2): the Trough module's banner reads
    it too and now names stage 2 and 3.
  - `akiAssessment(readings, scrNow, baseline)`: the newest creatinine (the newest dated serial reading, else the main
    field) against both ends of the baseline; the serial readings by `kdigoStage`; `stage` is the higher of the serial stage
    and the stage at the baseline's upper end, `stageMax` at its lower end, `on` when `stageMax` ≥ 1, and `direction`
    ('rising' when the newest creatinine is the highest compared, else 'falling').
- **Routing:** in `getModelRecommendation`, any AKI is unstable renal function → Goti 2018, the reason naming the stage
  and its basis. Its place in the order is unchanged (after HD, vasopressors, pregnancy and SCr > 6). The entered baseline
  (its lower end) also joins the MHHS rise (`renalInstability(readings, entered, scrNow)`), so a baseline and one creatinine
  can show it. The MHHS rise still routes alone (1.2 → 1.7 over 72 h is no KDIGO AKI: 62.4).
- **The answer:** one caution, word "AKI" (`answerAlerts`, `p.aki`): the stage, its basis, "creatinine only, urine output
  not used", then `akiLagText`: rising, "Creatinine lags the fall in clearance, so this regimen may overstate it"; falling
  back, "… so this regimen may understate clearance"; then the Rybak 2020 citation. In the Copy summary and read aloud as
  every alert.
- **Next:** with an AKI and no level, `nextLevelValue` gives "Draw an early level: renal function is changing" (after a
  hold, a caution, a conflict and a cap-bound answer; before the rest), and `nextLevelTiming` times the trough before the
  2nd dose of the regimen on q24h or longer, the 3rd on shorter intervals. With a level the Next line is v4.6.0's and the
  caution stays.
- **`r.aki`** is set in `runBayesian` off dialysis only (`!isHD && bayesRrt() === 'none'`): dialysis replaces the kidney's
  clearance and the flag would mislead.
- **The badge** under the Serial SCr fold (`updateScrTrendDisplay`) reads `akiAssessment`, so it shows the baseline's
  stage ("KDIGO AKI Stage 1–2") with no serial readings, and says what the answer will say.
- **Wording:** the serial table's empty line read "Bayesian uses baseline SCr above", meaning the main creatinine, now
  beside a field called Baseline SCr; it reads "the fit uses the serum creatinine above".

### Rulings made while building (for the user's review)

- **U27, a range (the user, 2026-12-21, replacing the build's first ruling R-a, "either end"):** "maybe it should just flag on
  the higher end". A range flags only when the creatinine is an AKI against its upper value; the lower end's stage is said beside
  it ("stage 1–2"). The MHHS rise reads the upper end too. Cost: an AKI that only the lower end shows is not flagged.
- **R-b, an undated baseline:** folds only. KDIGO's 0.3 mg/dL criterion is timed (within 48 h); it comes only from dated
  serial readings. Cost if wrong: a 0.3–0.4 mg/dL rise against a recent baseline goes unflagged unless entered as a dated
  reading (the Trough banner keeps its 0.3 rule, now worded "KDIGO Stage 1 if within 48 h").
- **R-c, the direction:** the user's caution line ("may overstate it") is for a rising creatinine; a creatinine falling back
  (recovery) gets the mirror sentence, since Rybak's "significantly improving" is the same recommendation and the opposite
  risk (underexposure). Cost if wrong: one sentence.
- **R-d, not on dialysis.**
- **U28, shared (the user, 2026-12-21, replacing R-e):** "The 2 modules should share it unless there's a downside". Two core
  fields (`scrBaseline`, `scrBaselineHi`) in `PATIENT_CORE_FIELDS`: profiles fill both modules (and a save with two different
  baselines is refused, naming both, as every shared field is), and a module switch carries the pair into a column with neither
  end typed (`carryPatientDemographics`). The one downside, a range meeting the Trough module's single field, is removed by
  giving the Trough module the same optional upper value (`scr-baseline-hi`); its banner flags at the upper end and names the
  span. AUC Precision's profile no longer keeps a second copy in its demographics (rule 2).
- **R-f, "the 2nd or 3rd dose"** counts from the regimen's first dose (`plan.firstH`), as the existing "before the second
  dose" does.

### Parity against v4.6.0 (`1e7bf35`): 0 differences

The 225-call corpus passes no baseline and no `route.baseline`, and `renalInstability` without one is v4.6.0's.

### Tests

- **SUITE 62** (62.1–62.12): `kdigoFoldStage` boundaries; `akiAssessment` (value, range, serial, both, the newest serial
  reading over the main field, direction); the MHHS rise from a baseline; routing (and the MHHS-only rise); the caution's
  words both ways; Next and its precedence; the timing by interval; the form; `scrBaselineOf`; the Trough banner through
  the shared function; the version; and end to end through `runBayesian` (a baseline 0.6 with SCr 1.2: stage 2, the regimen
  identical to the run without a baseline, the Next line, the Copy summary).
- **Re-pinned, noted:** 53.4 (the Trough banner names the stage: "SCr 0.75 is 1.5× baseline 0.5 mg/dL (KDIGO Stage 1)";
  "… (KDIGO Stage 1 if within 48 h)"); 54.7 (its serial readings 0.9 → 1.6 in 24 h are an AKI, so the Goti summary carries
  the caution; every number is unchanged); 57.3 (the four new inputs, blank); the version pins accept 4.7.
- **Mutants:** R19-1 to R19-19; four re-anchored (R17-5, R17-8, I4-15, R14-13). R17-5 survived at first, because every
  SUITE 60 unstable case was also an AKI; 62.4's MHHS-only case kills it.
- **Browser:** six checks (typing the baseline marks Goti and shows stage 2; a range shows "Stage 1–2"; µmol/L shows 53 with
  the host 0.6; the answer's Next line, detail, one caution and Copy summary; clearing the baseline leaves the regimen as it
  was; 375 px), and the v3.23.0 banner check re-pinned.

### The final review (fresh reviewer, 2026-12-21) and the fix pass

The review read `aaa0f57`. Its Important findings, each fixed test-first (RED, then GREEN, then the whole suite):

1. **A resolved AKI from any time in the history flagged** (`kdigoStage` is the highest stage ever reached). Now the serial
   stage is the newest reading's (`kdigoStageAt`, which `kdigoStage` now uses, rule 2): 1.0, 1.6, then 0.95 and 0.9 two weeks
   later is no AKI and Buelga, as v4.6.0; 0.8, 2.4, 1.6 within 7 days is still stage 2. The badge keeps the history. 62.15.
2. **A dip of assay noise read as "falling back"** (and so "may understate clearance"). "Falling" now needs a fall of
   `KDIGO_ABS_RISE_MGDL` (0.3 mg/dL, KDIGO's smallest change it treats as real) from the peak. 62.16.
3. **An exact threshold typed in µmol/L lost a stage** (105 against 70 µmol/L reached the 4-place mg/dL host as 1.49994×;
   101 exact pairs from 30 to 300 µmol/L). `foldAtLeast` / `scrAtLeast` absorb the host's rounding (`SCR_HOST_ROUND_REL` 1e-3,
   `SCR_HOST_ROUND_ABS_MGDL` 1e-4: numerical, below any assay's resolution, ordering nothing) in `kdigoFoldStage`,
   `kdigoStageAt`, the MHHS rise and the Trough banner. 62.17 sweeps 9–400 µmol/L.
5. **A level drawn before the AKI turned the early level off**, beside a caution that asked for one. The early level is now
   owed until a level is drawn after the newest dated creatinine (`akiAwaitsLevel`; with no dated reading, any level answers
   it); its time is a trough even after earlier late levels. 62.18.
7 (re-graded Important: the code's own rule says a stale AKI stage is a clinical read). **Typing the main creatinine left the
   badge stale**: `updateBayesCrCl` now redraws it. 62.19.

**Finding 4, ruled by the user (U29, 2026-12-21): "keep it as built".** U26 reads q24h or longer → before the 2nd dose,
shorter → before the 3rd (both about 24 h after the regimen's first dose), the doses counted from the first maintenance dose
(a loading dose is not counted). The reviewer's parallel reading (q12h → 2nd, q24h → 3rd) was put to the user and declined;
on q12h the AKI's level therefore comes 12 h later than the level asked for without an AKI, by the user's choice.

**U30 (the user, 2026-12-21): the Trough banner's "Avoid scheduled dosing until renal trajectory is stable" is reworded.** It
contradicted the user's approach (schedule conservatively and check with an early level; levels-only dosing in a mild AKI with
preserved clearance risks underexposure). The banner now says a scheduled regimen can continue, checked by an early level at
U26's time, read from the same constants (rule 2). 62.20.

**Deferred minors** (in the report to the user): the Trough banner's `toFixed(1)` fold can read "2.0× … Stage 1" at 1.96×,
and a rise to 4.0 mg/dL or more reads "Stage 1 if within 48 h"; the baseline has no range refusal (a unit slip, 80 under
mg/dL, silently means no AKI); the routing reason nests parentheses and credits a KDIGO AKI to "MHHS protocol:"; "a measured
level corrects it" slightly overclaims for a level before steady state; SCr > 6 never mentions the AKI; under a continuous
infusion the early-level rule does not apply (Next is CI's own line); 62.4's title names vasopressors and pregnancy but asserts
only HD and SCr > 6; the dialysis case in 62.12 is a source check.

**Tests and mutants after the pass:** SUITE 62 is 62.1–62.19 (62.13 sharing, 62.14 the Trough range, 62.15–62.19 the
findings); 45.12 and 53.4's stubs name the new field blank; the v3.23.0 browser check counts the new unit badge. Mutants
R19-1–R19-29 (R19-3, R19-7, R19-11, R19-13, R19-18 retargeted; R8-4 and R14-5 re-anchored); one browser check for the sharing.
Parity against `1e7bf35` is still 0. U30 adds 62.20, mutant R19-30 and one browser check (the banner).

**Gates on the final tree:** phase2d 884/884 (also `TZ=Pacific/Auckland`), phase3 21/21, phase4 49/49, syntax OK, browser flows
353/353 with 0 console problems, engine parity 0 against `1e7bf35`, mutation 391/391.


## D45 — No dose sized across a session the fit cannot see past (2026-12-23, v4.8.0)

Not clinically validated. Minor: a clinical answer changes (an HD dose that used to be sized now is not). **The fits do
not move** (engine parity 0 against `1186894`, 225 calls).

### The request

The user's HD audit (2026-12-23) brought a case: Goti-HD, anuric (CrCl ~9), 1,750 mg then 750 mg, a pre-HD level of
16.0 mg/L drawn ~4 h before a 4 h session, one session logged ahead. The calculator said **no dose after session 2**, with
pre-HD predictions of 18.2 / 16.6 / 15.1 mg/L at 24 / 48 / 72 h. The user: "with the level being 16 after receiving 750 mg
vanc and now getting dialysis for 4 hrs, it would be around 9.6 and will need supplementation". They asked for the fix
proposed that day — stop presenting "no dose" as a firm pick when the prediction cannot be trusted — with their case as a test.

### What was found

- **The arithmetic is right.** An independent RK4 integration of the two-compartment equations reproduces every figure on
  the screen (18.15 / 16.56 / 15.11, and each dose row) to 0.01 mg/L. The 181.5 h half-life is the fit's true terminal
  (β) half-life; t½ by CL/(Vc+Vp) is 179 h.
- **The fit-vs-measured gap is not the cause.** The curve reads 20.8 where 16.0 was measured, but that is −0.83 SD on
  Goti's own residual error (22.7% + 3.4 mg/L): "Close agreement" in `FIT_BANDS`. The flag first proposed would not fire.
- **The cause is structural.** Goti 2018 has no term that removes drug during a session. Its DIAL covariate multiplies
  clearance by 0.7 and central volume by 0.5 for the whole course (Table 2). On the case's fit the curve loses 2% across the
  4 h session (20.1 → 19.7). A session commonly removes far more (Rybak 2020's text: 20–40% of an intradialytic dose; the
  user's estimate was 40%). So whenever a session lies **between the newest level and the dose**, the curve the dose is
  sized on overstates what is left, and the dose comes out too small. That is the usual order: a pre-HD level, the
  session, a post-HD dose.
- **D16 missed this.** It rejected intradialytic dosing because "the averaged model cannot see the dialyser's removal",
  but did not see that the same blindness covers the session between a pre-HD level and the post-HD dose. No earlier
  ruling accepted it.

### Built

- `hdSessionAfterLevel(r, tH, extra)`: the latest session ending after the newest level and by `tH`. A level drawn during
  a session counts; one at its end does not. `extra` is the assumed session a one-time dose follows (D19).
- **One-time and scheduled answers:** with such a session before the dose, the kind is `unsized`: no dose, no fitted pre-HD
  level, no 24/48/72 h table, no repeats. The answer names the session, gives the latest level and the curve at the
  session's end (the two numbers that show the cause), and gives two ways on: size the dose from the pre-HD level by
  protocol (Rybak 2020 Rec 14, 15–20 mg/L), or draw a level at least `waitH` h after the session (the fit's own
  redistribution window, as the "post" label uses) and re-run. Rybak 2020 Rec 13's after-HD maintenance for the weight,
  both dialysers, is shown as a reference, labelled as a dose before levels.
- **Order kept from D17:** a planned dose row in the window is still read, not replaced, but its pre-HD level is said to be
  unreadable; then the user's pre-HD-above-20 hold (a level, not the curve), now without the fitted line or the table; then
  `unsized`.
- **The Pre-HD read-out** (screen and print) is withheld when a session lies between the newest level and the next session.
- **Repeats** in an anchored scheduled answer say the sessions between remove no drug in the model, so measured pre-HD
  levels will run lower.

### Rulings made during the build (for the user's review)

1. **The trigger is the session, not the residual.** The user approved "stop presenting no dose as firm when the fit is
   that far off"; the fit was within its error, so the trigger became the structural condition. Cost if wrong: more HD
   answers give no dose than a residual flag would.
2. **37.18 and 37.29 amended.** 37.18 required the dose table to stay under the above-20 hold (D17); the table read
   across the session that level preceded, so it is withheld. 37.29 required a dose sized after an assumed session (D19
   final review I2); the level precedes it, so it is now `unsized`. Every structural assertion in both stays.
3. **The scheduled answer is now usually `unsized`.** It sizes the dose after the *next* session, so any level drawn before
   that session crosses it. It reads cleanly only for a level drawn after the session the dose follows, inside the 6 h
   post-session dose window (`HD_POSTSESSION_DOSE_WINDOW_H`).
4. **Real case kept private.** The public tests (SUITE 63) use a fictional patient (67 M, 80 kg, 180 cm, SCr 9.2, 2030
   dates) with the same doses, session lengths and level timing, which reproduced the defect on v4.7.0. The real case is
   `private/vanco/hd-case-2026-12-23.test.cjs` in the Pharmacy workspace: 4 of 6 fail on v4.7.0, 6 of 6 pass on v4.8.0.

### Not fixed — the open question for the user

A level drawn **after** a session is not modelled cleanly either. In the fictional case, an 11.0 mg/L level 10 h after
session 2 is fitted at 17.1 (−1.16 SD, "Modest disagreement"): the fit cannot drop the curve through the session, so it
bends the parameters. D45 only stops the projection across an unseen session. A session-aware model (a dialyser clearance
switched on during each logged session, identified as a hybrid, not Goti 2018) is the structural fix. Its dialyser
clearance has to come from published evidence. That design is the user's decision and was not started.

### Tests and gates

SUITE 63 (63.1–63.11): the user's case shape, the scheduled order, the anchored controls, the helper's edges, the above-20
hold, both renders, the Pre-HD read-out, the repeats caveat, a planned dose, the version. 63.1, 63.2 and 63.4–63.9
failed on v4.7.0 before the code; 63.3 (the anchored control) passed, as it should; 63.10 was added after its code and
checked to fail with that code reverted. Mutants R20-1–R20-16 (the five version mutants re-pointed at 4.8.0). One browser check accepts the
new heading.

## D46 — the session-aware haemodialysis model (v4.9.0, 2026-12-23)

**The request.** After D45 the calculator refused to size a dose when a haemodialysis session lay between the
newest level and the dose point, because Goti 2018 removes almost nothing across a session. The user asked for the
underlying model instead: "build the session-aware dialysis model."

**Two rulings the user made (2026-12-23), both binding.**

- **The removal rate: Hui 2019's 3.86 L/h.** Offered against the directly measured dialyser clearances
  (6–8 L/h: Pollard 1994 F-80 120 mL/min, Touchette 1995 108.5, Hudson 2004 135) and against Hui's bootstrap
  interval. The user chose the published model estimate. It is the conservative end: on the audited case it
  reproduces a 23% fall across 4 h, where measured plasma falls on high-flux dialysers are 30–44% (Allawati
  34.1%, Zamoner 39.9%, Freitas 43%, Aberger 44%). Recorded here because the choice, not the evidence, sets it.
- **How it ships: on when sessions are logged.** With no sessions entered nothing changes from v4.8.0; a
  non-dialysis fit is untouched; the result is labelled a **modified** model, never "Goti 2018".

**Why adding a session clearance is not double counting.** Goti 2018's DIAL covariate is a subject-level binary
(CL ×0.7, 95% CI 0.6–0.7; Vc ×0.5, CI 0.3–0.7; Table 2 p.27) fitted on 336 of 1,812 patients, and its authors
state that actual dialysis times were unavailable (p.18) — session timing was never in the model. For this
patient Goti-HD gives CL = 4.5·(9.16/120)^0.8·0.7 = 0.40 L/h, which sits inside the published **between-session**
clearances (Oda 2023 0.316, Hui 2019 0.443, Westra 2019 0.473, Tsai 2026 0.54 L/h). So Goti-HD's clearance
behaves like an interdialytic clearance and a session term goes on top of it. The overlap cannot be quantified
from the paper; that is a stated limitation, not a cleared one.

**The structure is published.** Hui 2019 (J Antimicrob Chemother 74:1319–21) is a two-compartment model with
CLHD switched on during each session and off between them — exactly what is built. Two independent models agree
on the size: Tsai 2026 adds 4.30 L/h during 4 h Helixone sessions (0.54 off, 4.84 on), and Westra 2019's
Qec·Eec gives ≈3.7 L/h at a 17 L/h blood flow.

**Counter-evidence, recorded.** Ji 2025's external evaluation in 274 high-flux HD patients found Hui and Oda
badly underpredicted samples drawn *during* a session (PRED MDPE −91.7% and −96.2%), while Goti gave the best
individual predictions (MDPE −1.44%, MDAPE 16.20%). Off dialysis Hui was fine (−3.59%). This calculator predicts
between and after sessions, not during one, and Ji still recommends adding haemodialysis as a clearance
component — but the finding stands against any claim that Hui's CLHD is validated for intradialytic sampling.

**What was built.** No new integrator. D36's piecewise clearance kernel already applies k10·m on each piece with
exact two-compartment propagation at arbitrary breakpoints, so a session is a multiplier window:
`m = (CL + CLHD)/CL` during a session, 1 outside it. `hdSessionSched(sessions, CL)` builds that window list —
sorted, overlaps merged so no window ever doubles the clearance, null when there is nothing to apply. Because m
depends on the individual clearance, the schedule is rebuilt for every candidate fit inside `burtonObj3D` (new
tenth argument) and stored after the fit as `r.hdSched`. `fitSchedOf(r)` returns `r.clSched || r.hdSched`: the
creatinine schedule is never built on dialysis (`clDrawsFor` returns null there, D36), so the two cannot
collide, and `clSched` keeps meaning creatinine-only at every wording site. `hdModelLabel(true)` is
"Goti 2018 + session clearance (modified)"; the answer's basis line says the model removes drug during each
logged session and names Hui 2019 and 3.86 L/h.

**The D45 gate, narrowed.** D45 refused to size a dose across a session the model could not see. A **logged**
session is now accounted for, so the refusal is lifted for it; an **assumed** session (no schedule entered) is
still unseen and still refused. One line carries the rule: `if (!hit.assumed && r.hdSched) return null;`.

**Reversal of D15.** D15 held that sessions label the fit and never change it. That is now false for Goti-HD with
sessions logged, and test 34.6 was rewritten to the new rule: every other objective (`burtonObjective`,
`burtonObj3D_hughes`, `mapFit`) still never sees sessions, and `burtonObj3D` sees them only as
`hdSessionSched` at the candidate clearance, with a creatinine schedule still winning.

**On the audited case.** Fitted with the sessions, the curve enters session 2 at 19.6 mg/L and leaves it at
15.1 — a 23% fall — and the answer gives **500 mg after session 2**, next pre-HD 17.9 mg/L. That sits inside the
500–750 mg the user's own protocol table gives for a pre-HD level of 16.0 mg/L (UC Davis 2017, adapted from
Heintz, Matzke & Dager, Pharmacotherapy 2009), and beside Rybak 2020 Rec 13's 750 mg high-flux / 500 mg low-flux
for 78 kg.

**Not addressed.** Dialyser permeability is not a setting: 3.86 L/h is a high-flux estimate, and the low-flux
evidence is contradictory (old cuprophane 0.58–0.9 L/h against Aberger's modern low-flux 5.9 L/h), so no
low-flux option is offered rather than offering a number that cannot be defended. The overlap between Goti's
DIAL covariate and the added term is unquantified. This remains an unvalidated modification: no prospective
comparison against measured post-HD levels has been run.

**Tests.** New SUITE 64 (64.1–64.11) in `phase2d_validation.cjs`: the constant and its source; the schedule's
shape, ordering, merging and null cases; agreement with an independent RK4 integration of the same equations;
the 15–35% fall where the averaged model lost under 3%; byte-identical behaviour with no sessions logged; the
creatinine path and the one-compartment objective untouched; the fit no longer inflating volume; the fitted
curve, residuals and answer following the sessions; a logged session sized and an assumed one still refused; the
version. Test 34.6 rewritten (stricter) and 54.8's wiring assertions updated. 19 new mutants R21-1…R21-19, four pre-existing mutants repointed (R11-15, R11-17, R11-26, R20-14), and one new browser
check. Tests 64.12 and 64.13 cover the two sentences D45 wrote that D46 makes false: the repeats no longer say the
sessions between remove nothing, and an unlogged session is refused as unlogged rather than as something the model
never removes drug across.
