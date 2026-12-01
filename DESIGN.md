---
name: AinaDara Vancomycin TDM
description: An AUC-guided vancomycin calculator whose answer is read off the patient's own course, on bone paper in ink.
colors:
  paper: "#faf5ed"
  paper-deep: "#f2ecdf"
  paper-edge: "#e8e0d0"
  card: "#fffdf8"
  input: "#f7f2e8"
  ink: "#2d3428"
  ink-soft: "#5a6151"
  ink-muted: "#676b5e"
  ink-faint: "#8a8e80"
  rule: "rgba(45, 52, 40, .1)"
  terracotta: "#cc785c"
  terracotta-ink: "#96492f"
  terracotta-q: "#e0a98c"
  amber: "#8a5a1c"
  alarm: "#9f1d45"
  purple: "#4a3d7a"
  moss: "#4a5c28"
  rose: "#a8546a"
  series-fit: "#6751a8"
  series-projection: "#cc785c"
  series-measured: "#3e6b1f"
typography:
  display:
    fontFamily: "'DM Serif Display', Georgia, serif"
    fontSize: "2.5rem"
    fontWeight: 400
    lineHeight: 1.05
    letterSpacing: "-0.005em"
  headline:
    fontFamily: "'DM Serif Display', Georgia, serif"
    fontSize: "1.25rem"
    fontWeight: 400
    lineHeight: 1.2
  figure:
    fontFamily: "'Outfit', system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 500
    letterSpacing: "-0.01em"
    fontFeature: "\"tnum\" 1, \"lnum\" 1"
  title:
    fontFamily: "'Outfit', system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "0"
  body:
    fontFamily: "'Outfit', system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.6
    fontFeature: "\"tnum\" 1, \"lnum\" 1"
  body-sm:
    fontFamily: "'Outfit', system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: "\"tnum\" 1, \"lnum\" 1"
  label:
    fontFamily: "'Outfit', system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
    fontFeature: "\"tnum\" 1, \"lnum\" 1"
  field:
    fontFamily: "'Outfit', system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    fontFeature: "\"tnum\" 1, \"lnum\" 1"
rounded:
  sm: "4px"
  pill: "999px"
  circle: "50%"
spacing:
  xs: "4px"
  sm: "8px"
  md: "14px"
  lg: "18px"
  xl: "28px"
  gutter: "32px"
components:
  button-primary:
    backgroundColor: "{colors.terracotta-ink}"
    textColor: "{colors.paper}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "14px"
    height: "44px"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.terracotta-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "14px"
    height: "44px"
  button-secondary-hover:
    backgroundColor: "{colors.paper-deep}"
    textColor: "{colors.terracotta-ink}"
  text-action:
    backgroundColor: "transparent"
    textColor: "{colors.terracotta-ink}"
    typography: "{typography.body-sm}"
    padding: "10px 0"
    height: "44px"
  input-field:
    backgroundColor: "{colors.input}"
    textColor: "{colors.ink}"
    typography: "{typography.field}"
    rounded: "{rounded.sm}"
    padding: "10px 14px"
    height: "44px"
  segmented-control:
    backgroundColor: "{colors.paper-deep}"
    rounded: "{rounded.sm}"
    padding: "3px"
  segmented-option:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "7px 10px"
  segmented-option-active:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.terracotta-ink}"
  module-tab-active:
    backgroundColor: "{colors.terracotta-ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "0 18px"
    height: "44px"
  model-option:
    backgroundColor: "{colors.input}"
    textColor: "{colors.ink-soft}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
  model-option-active:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
  print-action:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.pill}"
    padding: "8px 16px 8px 13px"
    height: "40px"
  verdict-regimen:
    textColor: "{colors.ink}"
    typography: "{typography.display}"
  evidence-title:
    textColor: "{colors.ink}"
    typography: "{typography.headline}"
---

# Design System: AinaDara Vancomycin TDM

<!-- impeccable:design-map -->
Name: AinaDara Vancomycin TDM
Colors: primary: terracotta #cc785c; secondary: amber #8a5a1c; tertiary: alarm #9f1d45; neutral: paper #faf5ed; data: series-fit #6751a8; primary: terracotta-ink #96492f; primary: terracotta-q #e0a98c (+14 more in the sidecar)
Fonts: DM Serif Display (display, headline); Outfit (figure, title, body, body-sm, label, field)
Spacing: xs 4px, sm 8px, md 14px, lg 18px, xl 28px, gutter 32px
Radius: sm 4px, pill 999px, circle 50%
North Star: "The Course Read Aloud"
Rules:
- The "This One" Rule. Terracotta marks the recommended regimen, the selected option and the projection, plus the one action a surface asks for.
- The Ink Step Rule. Terracotta as text is always `terracotta-ink`; raw `terracotta` is for fills, strokes and outlines.
- The Signal Word Rule. The alarm crimson never appears as colour alone.
- The Token-Only Rule. Every colour resolves from a token, including canvas, which reads tokens through `themeColor()` / `themeRGBA()` so it re-themes.
- The Model-and-Measurement Rule. On a concentration chart, measured data is `series-measured` and the fit is `series-fit`.
- The Tabular Rule. Every number is Outfit with tabular figures.
- The Serif Speaks the Answer Rule. DM Serif Display is for the regimen, the loading dose, section titles and the wordmark.
- The Notation Rule. (D27).
- The Sentence Case Rule. Headings carry the label themselves, in sentence case.
- The Folded-Never-Hidden Rule (D39). An optional setting may fold into the input column's disclosure, closed by default; its summary names every value inside that differs from its default, or says none is set, and a refusal inside a closed fold opens it.
- (+4 more)
Don't:
- Don't put results in cards, give a callout a coloured side stripe, or use backdrop blur.
- Don't use `box-shadow` for depth; the only rings are focus outlines.
- Don't use a monospace face for numbers or data.
- Don't use glyph or emoji icons ("⚠", "💡", "✓").
- Don't set labels or headings in tracked uppercase; headings carry the label in sentence case.
- Don't use raw `terracotta` or `ink-faint` as text; both are near 3:1.
- Don't fade a de-rated dose; the word "provisional" carries the state and the dose stays at full ink.
- Don't add a radius value beyond 4px, 999px and 50%, or a type step beyond the seven.
- Don't hard-code a colour, including a canvas fallback used as the drawn value.
Map: docs/audit/browser-flows.cjs
Full: .impeccable/design-full.md (read a section when you need its detail)
