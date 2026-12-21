# v4.7.0 (D44): baseline creatinine, KDIGO AKI staging and an early level in AUC Precision

Approved by the user 2026-12-21 ("yes, build it as v4.7.0"). Not clinically validated.

## Why

The user wants AUC Precision to detect an AKI against a known baseline creatinine, stage it (KDIGO 1, 2, 3), and suggest
the 2-compartment model for it, as the MHHS flow chart does for unstable renal function. The DoseMeRx comparison case
(an AKI with no second dated creatinine) motivated it.

On dosing, the user wants a balance: not so cautious that a patient still clearing well is left on "load, then a level at
24 h" and runs subtherapeutic, and not so aggressive that a falling clearance accumulates. They declined any cut-off
without strong evidence (a CrCl threshold, a lower-half AUC target): "i don't want to arbitarily pick a cut off unless
strong evidence behind that".

## Approaches considered

- A. Flag only. Rejected: the user wanted the routing.
- B. Flag, route, and schedule by stage or by a CrCl cut-off (soft schedule versus dosing by levels). Rejected by the
  user: the cut-off and the lower-half target have no evidence behind them.
- **C. Flag, route, and balance by timing (chosen).** The dose is the model's own answer at today's creatinine,
  unchanged; an early level is asked for; once it is in, the Bayesian fit replaces the creatinine estimate.

## What it does

- **Baseline SCr** in AUC Precision's Serial SCr fold: one value, or a range (a second, upper value). Unit hosts like
  every creatinine field (mg/dL host, the field in the chosen unit).
- **Staging (KDIGO 2012, creatinine only; urine output is not available, and the flag says so):**
  - against the baseline (undated, so the fold criteria only: 1.5–1.9× stage 1, 2.0–2.9× stage 2, ≥3.0× stage 3, and
    ≥4.0 mg/dL with an AKI is stage 3), using the newest creatinine (the newest serial reading, else the main field);
  - across the dated serial readings, as today (`kdigoStage`: 0.3 mg/dL within 48 h, the folds within 7 days);
  - the stage is the higher of the two; a range flags only at its upper value (the user, U27) and names the lower end's
    stage beside it ("stage 1–2"); the serial stage is the newest reading's (final review).
- **Routing:** any AKI is unstable renal function, so Goti 2018 is suggested (after HD, vasopressors, pregnancy and
  SCr > 6, as the flow chart orders them). The entered baseline also feeds the MHHS 0.5 mg/dL / 50% rise.
- **The dose is not changed.** No lower target, no withheld schedule.
- **The answer:** one caution, "AKI", naming the stage, its basis and the direction (creatinine lags clearance: rising,
  the regimen may overstate clearance; falling back, it may understate it), citing Rybak 2020 Table 2 recommendation 4
  (B-II: monitoring is recommended in unstable renal function; frequency by judgment).
- **Next:** with no level yet, "Draw an early level": before the 2nd dose on q24h or q48h, before the 3rd on q12h or q8h
  (the user's ruling U26, a PREFERENCE under rule 8: the guideline gives no timing). With levels, the Next line is
  today's; the caution stays.
- **Shared by both modules** (the user, U28): one pair of core fields; the Trough module gains the same optional upper value,
  and stages it through the same function (rule 2), so its banner names stage 2 and 3.
- Not on any dialysis path (dialysis replaces the kidney's clearance; the flag would mislead).

## Not built

A stage- or CrCl-based dose change, a levels-only answer, urine-output staging.
