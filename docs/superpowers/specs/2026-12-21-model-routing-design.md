# The suggested model follows the institutional flow chart (v4.5.0, D42): design

Approved by the user on 2026-12-21. Not clinically validated.

## Intent

The suggested model should be chosen by who the patient is, the way the user's institutional protocol
(MHHS 2024, flow chart p. 5) routes patients. At work, Buelga 2005 is the 1-compartment model and Goti 2018 the
2-compartment one; the calculator should behave the same.

The evidence that Buelga runs high (a haematological-malignancy population: Buelga 2005 Discussion; Broeker 2019) is
kept separate. It is shown as information beside the estimate before a level, and is never a rule.

This is prompted by a review of one case (private: `../reports/model-selection-2026-12-21/`), but nothing here is
tuned to that case.

## Goals

- The suggestion follows the flow chart, in its order, and says that it does.
- Buelga stays a full, counted model. Its tile names its population.
- Before a level, on Buelga, the answer card carries one quiet line: the AUC₂₄ that Goti, and Crass at BMI 30 or
  more, give for the same regimen.

## Non-goals

- No dose, number, default model or engine result changes. The suggestion marks a tile and never selects one.
- Buelga is not demoted to a comparator, and no "blood cancer" box is added (declined by the user).
- No new alert tier. A Buelga-vs-Goti gap is present for almost every patient (1.2–1.8× across CrCl), so an alert
  would fire for almost everyone.

## The routing

`getModelRecommendation` checks these in order and stops at the first match:

| Order | Condition | Suggestion | Source |
|---|---|---|---|
| 0 | Haemodialysis (selector or sessions) | Goti 2018 · HD | Unchanged (D22). The chart tests vasopressors first; the protocol's model text says the 2-compartment model cannot be used for HD, and Goti-HD is the only dialysis model here |
| 1 | Vasopressors ticked, or Pregnancy ticked | Goti 2018 | Chart step 1 ("pregnant, up to 14 days after delivery") |
| 2 | Unstable renal function, newest SCr > 6 mg/dL | No model | Chart step 5: one-time doses by levels |
| 3 | Unstable renal function | Goti 2018 | Chart step 4 |
| 4 | SCr ≥ 3 mg/dL | Goti 2018 | Chart footnote, "SCr > 3 → 2-compartment"; step 2 sends only SCr < 3 to 1-compartment, so exactly 3 goes here |
| 5 | BMI ≥ 40 | Hughes 2024 | Chart step 2, "obese model". MHHS's obese model is a conference poster and cannot be reproduced; Hughes is kept at its own floor of 40 |
| 6 | Otherwise | Buelga 2005 | Chart step 2, the 1-compartment model |

**Unstable renal function** is MHHS's definition: "a 0.5 mg/dL or 50% increase from baseline".

- The newest dated serial creatinine is compared with the lowest earlier one, in mg/dL. The undated main field cannot be
  placed in time (D36), so it joins only the SCr ≥ 3 check, and only when there is no serial reading.
- A single reading cannot show a rise, so the routing treats it as stable. The reason text says stability rests on
  what was entered.
- A fall does not count: the definition says "increase".

**Removed rules:**

- BMI 30–39.9 → Goti.
- ICU → Goti.
- Two or more levels → Goti.

The BMI 30–39.9 advisory stays, minus its Goti suggestion: no model is validated there; Hughes is not recommended, or
is shown as a comparator from BMI 39; levels early. The one-level identifiability note on Goti stays.

**Inputs:**

- A new box, **On vasopressors**. It routes only.
- The **ICU or critically ill** box stays, because it sets the loading-dose range (Rybak 2020 Rec 10). It no longer
  routes. Its "(favors 2-comp Goti model)" hint goes.
- Pregnancy is the existing scope flag.
- Case files save and restore the new box, as they do ICU.

## The quiet line

- **When:** before a level (`agPrior`), with the active model Buelga, a regimen on screen, and Goti's population
  estimate available.
- **Where:** under the estimate on the answer card. It is a sentence, not an alert.
- **Text:** "Before a level, the other models put this regimen at AUC₂₄ X on Goti 2018 (2-comp)" plus ", Y on Crass
  2018" when Crass applies.
- Hughes, as a comparator, is not named.
- It also goes into the Copy summary and print.

## Tests

- The routing table, each row and each boundary: SCr 3.0, SCr 6, a rise of 0.5, a rise of 50%, a fall, one reading,
  BMI 40.
- Vasopressors and pregnancy.
- The removed rules: BMI 33.8 → Buelga; two levels → Buelga; ICU → Buelga while the ICU loading dose is unchanged.
- The ICU hint gone.
- The case-derived fixture, in hours only:
  - its suggestion;
  - the 474 / 14.9 and 395 / 12.4 reproduction;
  - the level-time predictions;
  - the quiet line's AUCs.
- Contrasting fictional patients: a lean adult with ARC, stable CKD at SCr 3.5, AKI, pregnancy, BMI 45.
- Mutants for each rule.
- Browser checks for the new box, the tile mark and the quiet line.
- Engine parity against v4.4.0: 0 differences outside `getModelRecommendation`.
