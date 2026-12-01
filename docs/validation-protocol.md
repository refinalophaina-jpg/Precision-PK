# Validation protocol: predictive performance of the AinaDara vancomycin calculator

Draft, 2026-11-30 (v3.21.0, D33). For review by the user's institution (pharmacy and therapeutics, quality
improvement, and the IRB or its QI determination) before any data are collected. No patient data are in this
repository, and none should be added to it.

## Why

Every page of the calculator says "not clinically validated". The test suites prove the code implements the published
models faithfully. They do not prove those models predict well in this institution's patients. The external review
(2026-11-30) named this the decisive gap. This study measures predictive performance in real patients without
changing their care.

## Question

In adults treated with intravenous vancomycin and monitored with two or more serum concentrations, how accurately
does the calculator predict a held-out concentration? How does it compare with the institution's current tool
(DoseMeRx) on the same patients?

## Design

A retrospective, observational evaluation of predictive performance. Courses already completed are re-entered;
nothing the calculator outputs reaches patient care. It is likely a quality-improvement project, but the institution
decides that.

## Population

- **Include:** adults (18 or older) on IV vancomycin, intermittent infusion, with at least two measured
  concentrations in one course, and documented actual administration times (from the MAR) and draw times.
- **Exclude:** haemodialysis, PD, CRRT or SLED during the course; pregnancy; ECMO; major burns; cystic fibrosis;
  continuous infusion; a dose or level time that cannot be confirmed.
- **Strata, each analysed separately:**
  1. standard adults;
  2. ICU;
  3. BMI 40 or over;
  4. augmented renal clearance (CrCl over 130 mL/min);
  5. acute kidney injury or recovery during the course (an SCr change of 0.3 mg/dL or more within 48 h).
- **Size:** at least 100 courses per stratum for a first estimate, about 500 in all. Consecutive eligible courses from
  a stated period, so the sample is not hand-picked.

## Data handling

- **Extraction:** a pharmacist re-enters each course into the calculator from the MAR and the laboratory record, on
  an institution workstation. Inputs: doses with actual start times and infusion durations, levels with draw times,
  SCr with times, age, sex, weight and height.
- **De-identification:** each course is saved as a profile under a study number (never a name or MRN) and exported
  with the calculator's **Export** button. The case file has no label, no save time, and its dates shifted so the
  export day reads 2000-01-01. Intervals and times of day are kept. Ages of 90 and over are recorded as 90.
- **Key:** the key from study number to patient stays inside the institution, under its data-security rules.
- **Comparator:** for each course, the comparator's prediction of the same held-out level, under the model the
  institution uses, is recorded in the case file's `reference` block or a separate sheet.

## Procedure

For each course, `node docs/audit/validate-cases.cjs <folder>` (this repository):

1. fits every level but the last, with the model the calculator recommends for the patient (Buelga, Goti, or Hughes at
   BMI 40 or over);
2. predicts the last level from that fit;
3. records the error (predicted − measured).

The comparator's prediction of the same level is made the same way, from the same earlier levels. A sensitivity
analysis fits every course with each applicable model.

## Design points from the reviews (2026-12-01)

- **What was known then:** at each decision point, the calculator gets only what the pharmacist knew at that time:
  the doses given so far, the levels resulted, the SCr drawn. Nothing later.
- **Adjudication:** two pharmacists, blind to which tool produced which recommendation, judge each recommendation
  that was harmful or misleading (an incorrect "continue" or "hold").
- **Refusals:** report how often the calculator declines to recommend a regimen, as well as how often its
  recommendations are right.
- **Three questions, three designs:** agreement with DoseMeRx debugs the engine; a held-out level tests prediction;
  only a controlled rollout tests whether using the tool improves care (time to target, exposure above target, AKI,
  monitoring burden). This protocol answers the first two.
- **One population first:** adults on intermittent infusion with stable renal function, from at least two sites,
  before the other strata are reported.

## Endpoints

- **Bias:** mean and median prediction error (mg/L), with 95% confidence intervals.
- **Precision:** RMSE and median absolute error (mg/L), and the median absolute percentage error.
- **Accuracy:** the share of predictions within ±20% and ±30% of the measured level.
- **Decision agreement:** the share of courses where the calculator and the comparator place the subsequent
  AUC₂₄ on the same side of 400 and 600 (below, within, above), and both recommend a regimen of the same daily dose
  within one 250 mg step.
- **Band calibration (secondary):** across courses, the share of held-out levels inside the calculator's
  simulated 80% concentration range (the band on the curve), which should be close to 80%. The runner does not compute
  this yet; it is to be added before the analysis.

## Acceptance

These are set before the data are seen.

- **Bias:** the 95% interval for median error includes 0, or lies within ±1 mg/L.
- **Precision:**
  - median absolute percentage error of 20% or less in standard adults;
  - 25% or less in each other stratum;
  - neither worse than the comparator's by more than 5 percentage points.

These thresholds are a starting proposal for the institution's committee to set, not values taken from a guideline.

## Reporting

Per stratum: the number of courses and concentrations, every endpoint above, Bland–Altman plots of predicted
against measured, and the courses where the two tools disagreed on the decision. Report the calculator version
(`appVersion` in every case file) and keep the de-identified case files as the regression set for later versions.

## What this does not establish

- It does not show outcomes such as nephrotoxicity or clinical cure.
- It does not cover populations the study excluded.
- It does not cover any later version of the calculator until that version is run against the same case files.
