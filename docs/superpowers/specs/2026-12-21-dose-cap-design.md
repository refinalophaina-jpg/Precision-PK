# v4.6.0 (D43): a 2 g dose only when nothing smaller works — design

**The user's ruling U23 (2026-12-21).** The user was "annoyed seeing a lot of 2.25 g q24h instead of a q12h regimen
or 2 g q12h instead of q8h". Those regimens are usual at the MHHS institution, but not at the site where the user
actually uses this calculator ("maybe I can see 2 g q12h"). Shown a grid of first regimens (CL 1.5–10 L/h, target
450), the user chose "2 g only if needed" over "the 2 g ceiling only" and "a setting for each site".

## The change

1. **AUC Precision's per-dose ceiling returns to 2,000 mg.** `AUC_DOSE_MAX_PER_DOSE_MG` goes from 2500 to 2000,
   reversing U19. It still bounds the optimiser, the regimen lattice, the exposure matrix and the charted-regimen
   check. 4.5 g a day and AUC₂₄ 700 still bind. Loading doses are untouched (`GUIDELINE_DOSE_CAP_MG` 2,500 and the
   protocol's loading maximum).
2. **A 2 g dose is used only when nothing below 2 g does the job**, reversing U21.
   - **First regimen** (`rankRegimenCandidates`): when any in-band regimen has a single dose below 2 g, only those
     compete. Otherwise the in-band set, then the admissible set, rank as before.
   - **Change** (`regimenDecision`): after the existing filters (safety, band, the margin that justifies leaving the
     current regimen), a 2 g candidate is dropped when a candidate below 2 g remains.
3. **On an exact tie the 2 g dose yields**, as before U22 (2 g q24h → 1 g q12h).

## What does not change

- A regimen already running is continued by the same rules. A charted 2 g q12h in range is not moved to q8h for
  convenience. A charted dose above 2 g now breaches the ceiling, as it did before v3.20.0.
- No rule moves exposure out of the band. The filter applies only inside the set that already reaches the band, or
  that already earns the change. Within the band an answer can be lower (corrected after the final review; see D43).
- The trough-20 floor outranks the rule: a 2 g dose stays when it is the only safe member of the best exposure (D43,
  the final review's C1).
- The Trough module (2 g since D26) and the dialysis paths (2 g) are unchanged.
- U20 (the Dose Tinkerer's course figure) is unchanged.

## Tests

- SUITE 61: the ceiling; the first-regimen grid (no 2 g answer while an in-band regimen below 2 g exists, and every
  answer in band); the named cases (CL 5 → 750 mg q8h, CL 9 → 1.25 g q8h, CL 4.25 → 1 g q12h, CL 2.5 → 1.25 g q24h);
  a change away from a below-range regimen prefers a sub-2 g target; a charted 2.25 g breaches; the version.
- The D32 tests that pinned U19, U21 and U22 are re-pinned to the new answers, each with a note saying what it read
  before.
- Mutants for each rule; browser checks updated; engine parity against v4.5.0 is expected to move in the optimiser,
  the lattice and the matrix only.
