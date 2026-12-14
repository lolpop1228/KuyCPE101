---
name: DreamCatcher
description: A desktop budgeting app where every goal owns a colour and every number is drawn as a fill against a tick.
colors:
  canvas: "#ECF0F5"
  card: "#FFFFFF"
  well: "#F3F6FA"
  line: "#E1E7EF"
  ink: "#303030"
  ink-2: "#50555C"
  ink-3: "#6A707B"
  night: "#303030"
  night-2: "#3D3F43"
  night-3: "#4C4F54"
  night-text: "#C4C9D1"
  blue: "#1269CC"
  blue-hover: "#0E5BB3"
  blue-tint: "#D9E7F8"
  blue-50: "#EDF4FC"
  hero-blue-2: "#0F5DB8"
  hero-blue-3: "#0A4D9B"
  hero-blue-text: "#E8F0FB"
  accent: "#5CCDDA"
  accent-deep: "#2AA3B3"
  accent-tint: "#D3F1F4"
  steel: "#6D9AC7"
  steel-pale: "#A9BCD0"
  good: "#1269CC"
  over: "#FF7A59"
  over-ink: "#C2410C"
  over-tint: "#FFD9CC"
  over-50: "#FFF1EB"
  red: "#E5484D"
  red-ink: "#C9262C"
  goal-violet: "#8B7CF6"
  goal-violet-tint: "#ECE9FF"
  goal-violet-ink: "#5B4BD6"
  goal-tangerine: "#FF9F43"
  goal-tangerine-tint: "#FFEBD6"
  goal-tangerine-ink: "#B45309"
  goal-leaf: "#4FB26B"
  goal-leaf-tint: "#DCF2E1"
  goal-leaf-ink: "#2F7A45"
  goal-pink: "#F472B6"
  goal-pink-tint: "#FDE4F1"
  goal-pink-ink: "#BE185D"
  goal-cocoa: "#B5835A"
  goal-cocoa-tint: "#F2E6DB"
  goal-cocoa-ink: "#8A5A33"
  goal-sun: "#FACC15"
  goal-sun-tint: "#FEF5C7"
  goal-sun-ink: "#A16207"
typography:
  display:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "clamp(48px, 5.4vw, 74px)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.04em"
    fontFeature: "'tnum'"
  figure-xl:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "62px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.04em"
    fontFeature: "'tnum'"
  figure-lg:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "44px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.04em"
    fontFeature: "'tnum'"
  headline:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "30px"
    fontWeight: 800
    letterSpacing: "-0.03em"
  figure:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "22px"
    fontWeight: 800
    letterSpacing: "-0.02em"
    fontFeature: "'tnum'"
  title:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "18px"
    fontWeight: 800
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Figtree, Noto Sans Thai, system-ui, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 600
  chart:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
rounded:
  dot: "4px"
  tile: "11px"
  emoji: "13px"
  well: "14px"
  inset: "16px"
  sub: "18px"
  card: "22px"
  night: "26px"
  hero: "28px"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  card-x: "24px"
  gap: "22px"
  page-x: "32px"
  split: "44px"
components:
  button-primary:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.card}"
    rounded: "{rounded.full}"
    padding: "11px 20px"
  button-primary-hover:
    backgroundColor: "{colors.blue-hover}"
  button-ghost:
    backgroundColor: "{colors.well}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "11px 20px"
  button-ghost-hover:
    backgroundColor: "{colors.line}"
  button-dark:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card}"
    rounded: "{rounded.full}"
    padding: "11px 20px"
  button-end-day:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card}"
    rounded: "{rounded.card}"
    padding: "18px"
  button-end-day-hover:
    backgroundColor: "{colors.blue}"
  button-end-day-warn:
    backgroundColor: "{colors.over}"
    textColor: "{colors.ink}"
  nav-item:
    textColor: "{colors.night-text}"
    rounded: "{rounded.well}"
    padding: "11px 14px"
  nav-item-hover:
    backgroundColor: "{colors.night-2}"
    textColor: "{colors.card}"
  nav-item-active:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.ink}"
  mode-switch:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.full}"
    padding: "5px"
  mode-switch-on:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
  panel:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.card}"
    padding: "22px 24px"
  hero:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.card}"
    rounded: "{rounded.hero}"
    padding: "30px 34px"
  hero-over:
    backgroundColor: "{colors.night}"
    textColor: "{colors.over}"
  fact:
    backgroundColor: "{colors.hero-blue-2}"
    rounded: "{rounded.sub}"
    padding: "14px 16px"
  fact-over:
    backgroundColor: "{colors.night-2}"
  well:
    backgroundColor: "{colors.well}"
    rounded: "{rounded.well}"
    padding: "12px 14px"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.well}"
    padding: "11px 14px"
  tile:
    backgroundColor: "{colors.blue-tint}"
    textColor: "{colors.blue}"
    rounded: "{rounded.tile}"
    size: "34px"
  tile-neutral:
    backgroundColor: "{colors.well}"
    textColor: "{colors.ink}"
    rounded: "{rounded.tile}"
    size: "34px"
  quick-chip:
    backgroundColor: "{colors.well}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "9px 0"
  quick-chip-hover:
    backgroundColor: "{colors.blue-tint}"
---

# Design System: DreamCatcher

## Overview

**Creative North Star: "The Goals' Own Colours"**

DreamCatcher is a cool grey-blue desk with a graphite frame, in a palette taken from Persona 3 Reload. A graphite (#303030) sidebar frames the app. A deep Reload Blue hero card holds the one number that matters ("Left today"), and drops to graphite when the day goes over ("Over by"), so the coral figure stays legible. Everything else sits on borderless white cards over a cool canvas. Blue is the voice of action and of "you're fine": the within hero, the primary button, good text, the forecast bands. A soft cyan is the highlight that says "you are here / within": the active tab, the hero meter fill, today, the futures "all on time" dots. Steel blue carries ordinary "within" marks on light charts. Coral speaks only when money went over. Red is held back for a statistical spike or a hard requirement.

The protagonists are the student's goals. Each goal owns one hue from a reserved set of six, plus an emoji, and both travel with it: product card, timeline marker, per-goal 100-dot card, race line, savings-fan zone, hero fact segment, calendar marker. Nothing else in the interface may borrow a goal hue, and no goal hue sits near the system's own blue or cyan, so a colour on screen always names a thing the student wants.

Every money figure is drawn, not described: an actual fill against a recommended tick, and overspend as coral diagonal stripes past the tick. Labels are short, figures are heavy (Figtree 800, tabular), and helper sentences are absent. Density is generous: 22px gutters, cards that breathe, one section per tab.

**Key Characteristics:**
- Graphite (#303030) sidebar and futures card on a cool canvas (#ECF0F5); white borderless cards.
- A Reload Blue (#1269CC) hero while within, turning graphite when over.
- Blue for action and good; soft cyan (#5CCDDA) for the highlight; steel blue (#6D9AC7) for within on light; coral (#FF7A59) for over; red (#E5484D) rare.
- Six reserved goal hues, each with tint and ink, that follow a goal into every surface and chart.
- The fill + tick grammar on every meter, bar and chart.
- Figtree, self-hosted, 800-weight tabular figures.
- Pastel icon tiles lead panel titles; drawn 1.75px stroke icons.
- Chart.js, vendored, with a shared palette `C` and a shared marks plugin `dcMarks`.

## Colors

A cool neutral ground, one graphite, a blue and cyan pair taken from Persona 3 Reload, a steel blue for quiet "within", one coral alarm, and a reserved band of six goal hues.

### Primary
- **Reload Blue** (#1269CC): the voice of action and of "you're fine". The hero card while within, primary buttons (`.btn`) and the add button with white text, the hover of the End-day slab and featured preset, the icon colour inside panel tiles, and the 50% and 90% bands of the savings fan (at 30% and 13%). Hover deepens to **Blue Press** (#0E5BB3).
- **Good Blue** (#1269CC, `--good`): the text colour for good news. "On time" and "ready", positive reads in the money split and what-if rows, payday icons, good callouts. It is the same value as Reload Blue; the separate token names the role.
- **Blue Haze** (#D9E7F8) and **Blue Mist** (#EDF4FC): the panel icon tile, the focus halo on inputs and the log input, quick-chip hover, within-day calendar cells, good callouts, save and pay flow rows, the behind-date notice, preset hover.
- **Hero Raised** (#0F5DB8), **Hero Track** (#0A4D9B) and **Hero Text** (#E8F0FB): the within hero's own surface set, which `.hero` maps onto `--night-2`, `--night-3` and `--night-text`: fact tiles, empty tracks and secondary text on the blue card.

### Secondary
- **Soft Cyan** (#5CCDDA, `--accent`): the highlight. The user's #51EEFC, softened on purpose so it is not neon. Active nav item (with ink text), the hero meter fill, fact-tile tracks and "within" streak dots, the sidebar month bar, the first fact icon tile, the mode switch's selected icon, the End-day moon, the futures count and its "all on time" waffle dots, today's bar in the spending chart (with a 1.5px ink outline), the calendar's today chip (ink number), the fan's hover point, focus outlines on the sidebar and hero, the selection colour. Always on a dark or blue surface, or as a small mark with an ink outline; never text on light.
- **Deep Cyan** (#2AA3B3): cyan as a small mark on light. The no-spend marker on light column strips (last-N-days, month columns and its key), the money bar's allowance key dot, and "made it" sample paths in the savings fan (at 75%). **Cyan Haze** (#D3F1F4): the allowance segment of the money bar, the split bar track, the third fact icon tile.
- **Steel Blue** (#6D9AC7): "within" on light. Spending bars, last-N-days columns and month columns, the calendar cell meter, the day-detail meter, the plain spending bar, the payback keep column and their key dots. **Pale Steel** (#A9BCD0): lollipop sticks below zero.

### Tertiary
- **Coral** (#FF7A59): over. The over portion of any meter (as stripes), over bars and columns, the "something late" waffle dots, missed sample paths in the savings fan, the hero label and amount when over, and the warn state of End day (hover #F2694A). Text on light uses **Burnt Coral** (#C2410C, `--over-ink`). **Coral Blush** (#FFD9CC) and **Coral Mist** (#FFF1EB) carry late dots and over cells/callouts.
- **Signal Red** (#E5484D), text **Deep Red** (#C9262C): only for an unusual spike (z-score at or past 2: bar, lollipop, calendar spike dot, month-column ring, alert ring on the spending scales, the "Unusual" line and zone) and a hard requirement (the red "Need" tick on a scale).
- **Goal hues** (each `c` / `tint` / `ink`, from `GOAL_HUES` in app.js):
  - **Violet** #8B7CF6 / #ECE9FF / #5B4BD6
  - **Tangerine** #FF9F43 / #FFEBD6 / #B45309
  - **Leaf** #4FB26B / #DCF2E1 / #2F7A45
  - **Pink** #F472B6 / #FDE4F1 / #BE185D
  - **Cocoa** #B5835A / #F2E6DB / #8A5A33
  - **Sun** #FACC15 / #FEF5C7 / #A16207

  `c` fills marks (progress bars, dots, race lines, timeline markers, target rings, the inset streak under emoji tiles). `tint` is the picture tile background and, at 13% alpha of `c`, the savings-fan zone. `ink` is the only colour allowed for goal text (rank number, percentage read, canvas labels). Exposed to CSS as `--g`, `--gt`, `--gi` set inline per goal. Leaf and Cocoa replaced the earlier Sky and Mint so that no goal reads as the system's blue or cyan; stored looks with the old ids are migrated through `HUE_RENAMED`.

### Neutral
- **Graphite** (#303030): primary text, ticks on light, the dark button (hover #1E1E1E), the selected mode-switch segment and mode card, the featured preset, the End-day slab, the spent part of the money bar, chart tooltips (body text #D9DEE5), the most-likely line of the fan, the recommended line and the 6% usual-range band.
- **Graphite Surface** (#303030, `--night`): the sidebar, the futures card, and the hero when over. **Graphite Raised** (#3D3F43) for the sidebar foot, the futures assumption box and fact tiles when over; **Graphite Track** (#4C4F54) for empty tracks on dark; **Graphite Text** (#C4C9D1) for secondary text on dark.
- **Cool Canvas** (#ECF0F5): page ground. **Card White** (#FFFFFF): panels. **Well** (#F3F6FA): inset wells, empty tracks on light, ghost buttons, quick chips, calendar past cells. **Seam** (#E1E7EF): grid lines, dashed dividers, disabled fills, empty dots.
- **Ink 2** (#50555C) and **Ink 3** (#6A707B): secondary and tertiary text, axis labels. Placeholders #8B929D; scrollbar thumb and moved deadlines #C5CDD8.

### Named Rules
**The Fill and Tick Rule.** Every money figure is an actual fill against a recommended tick: ink tick on light, white tick with a halo in the surface colour on dark. Whatever passes the tick is coral stripes.

**The Blue Acts Rule.** Reload Blue is the action and the good news: primary buttons, the within hero, good text, forecast bands. It is the only blue used for text on light; cyan and steel never are.

**The Cyan Marks Rule.** Soft cyan marks where you are and what is within on dark: active tab, hero meter fill, today, the futures on-time dots. It sits on graphite or blue, or as a small outlined mark on light; it is never text or a broad fill on a light surface. Keep it softened (#5CCDDA), never the neon #51EEFC.

**The Steel Within Rule.** On light charts and meters, "within" is steel blue, so cyan and coral stay rare and meaningful.

**The Dark When Over Rule.** The hero is blue while within and graphite when over, because coral on blue is illegible (about 2:1) and coral on graphite reads (about 5:1). The swap is done by re-mapping `--night`, `--night-2`, `--night-3` and `--night-text` on `.hero` and `.hero.over`.

**The Goal Owns Its Colour Rule.** The six goal hues are reserved for goals. A goal's hue and emoji are stored in localStorage (`dreamcatcher.goalLooks`) keyed by goal name, a new goal takes the first unused hue, and that pair follows the goal into every surface and chart. No status, category or decoration may use a goal hue, and no goal hue may sit near the system blue or cyan.

**The Red Is Rare Rule.** Red means an unusual spike or a hard requirement. Ordinary overspend is coral; red never stands in for it.

**The Stripes Mean Over Rule.** Diagonal stripes (135deg repeating gradient, coral) mean overspend and nothing else: the over part of the hero meter, the eaten part of the money bar, a goal date pushed by overspend on the timeline, the payback cut on the strip.

## Typography

**Display Font:** Figtree (self-hosted from `vendor/figtree-latin.woff2`, weights 300 to 900), with Noto Sans Thai, system-ui, Segoe UI, sans-serif
**Body Font:** Figtree (same stack)
**Label/Mono Font:** Figtree; ui-monospace only inside the paste-data textarea.

**Character:** One friendly geometric-humanist sans doing every job. Weight carries the hierarchy: 800 for every figure and title, 600 to 700 for labels, tight negative tracking on large figures.

### Hierarchy
- **Display** (800, clamp(48px, 5.4vw, 74px), line-height 1, -0.04em): the hero amount only.
- **Figure XL** (800, 62px, -0.04em): the futures count on the graphite futures card, in soft cyan.
- **Figure LG** (800, 44px, -0.04em): per-goal on-time percentage, in the goal's ink. Goal price is 26px, day-detail 36px.
- **Headline** (800, 30px, -0.03em): the page title in the top bar.
- **Figure** (800, 19 to 24px, -0.02em): fact tiles, scale values, money-bar keys, goal facts.
- **Title** (800, 18px, -0.02em): panel and card titles.
- **Body** (400 to 600, 15px, 1.45): default text.
- **Label** (600 to 700, 12.5 to 13.5px, ink-3): keys, sub-lines, axis and legend text. Never uppercase, never tracked out.
- **Chart** (600, 12px, ink-3; canvas labels 800, 12.5px): Chart.js defaults.

### Named Rules
**The Tabular Figure Rule.** Every figure is weight 800 with tabular numerals (`strong`, `.num`, `.hero-amount`, inputs) so columns of baht line up and counts do not jitter.

**The Never Negative Rule.** The hero and the payback strip never show a negative money figure. Over the allowance the hero reads "Over by ฿X" in coral; the payback strip shows what is kept and "฿X back".

## Layout

A two-column app shell: a sticky 236px sidebar inset 14px from the window edges, and a main column (max 1420px, padding 26px 32px 56px) stacked with 22px gaps. The main column always opens with the top bar (title, date, Chill/Discipline switch) and the dark hero (number left, meter and three fact tiles right, 44px column gap). Each of the six tabs is its own view; no tab clusters another's content.

Grids: Today is 1.45fr / 1fr; Calendar 1.7fr / 1fr; goal strip and goal grid are three equal columns; per-goal odds cards auto-fit at a 260px minimum. Panels pad 22px 24px; inner wells pad 12 to 16px.

Responsive: at 1280px the goal grid drops to two columns and goal strip cards auto-fit; at 1180px the two-column grids, hero and futures card stack; at 760px the sidebar collapses to an 84px icon rail.

## Elevation & Depth

Flat by default, depth by tone. Cards are borderless white on the cool canvas with an almost invisible hairline shadow; the strong surfaces (graphite sidebar and futures card, the blue or graphite hero) are the top layer and need no shadow. Lift appears only on hover of interactive cards and on the modal.

### Shadow Vocabulary
- **Rest** (`box-shadow: 0 1px 2px rgba(48, 48, 48, .04)`): every panel and card at rest.
- **Lift** (`box-shadow: 0 2px 4px rgba(48, 48, 48, .06), 0 14px 30px rgba(48, 48, 48, .10)`): hovered goal cards, the active goal card under its 2.5px goal-hue ring.
- **Modal** (`box-shadow: 0 24px 60px rgba(48, 48, 48, .28)`): the End-day confirm dialog over a 45% graphite backdrop.
- **Colour streak** (`box-shadow: inset 0 -4px 0 var(--g)`, 3px small, 5 to 7px on picture tiles): the goal hue as a bottom streak inside every emoji tile.

### Named Rules
**The Tonal Depth Rule.** Hierarchy comes from graphite or blue versus white versus well, not from borders or stacked shadows. Inputs and outlined states use a 1.5px inset ring, never a drop shadow.

## Shapes

Soft, generous rounding throughout, scaled to the surface: 22px for cards and panels, 26px for the sidebar, 28px for the hero and futures card, 18px for sub-tiles (facts, fix row, mode cards), 16px for picture tiles, calendar cells and the money bar, 14px for wells, inputs and nav items, 11px for icon tiles, 999px for buttons, the mode switch, quick-add chips and all thin bars. Chart bars are fully rounded pills (`borderRadius: 99`, max 12px thick). Dots are circles. No hard corners, no visible borders on cards.

## Components

### Buttons
- **Shape:** fully rounded (999px), 800 weight.
- **Primary:** Reload Blue with white text, 11px 20px; hover Blue Press; active scales to .97; disabled Seam with ink-3 text. The round add button in the log input is the same blue.
- **Ghost:** well fill with a 1.5px Seam inset ring; hover Seam.
- **Dark:** graphite with white text; hover #1E1E1E.
- **Danger:** white with Deep Red text and a 1.5px #F3C9C9 inset ring; hover #FDF0F0.
- **End day:** full-width graphite slab, 22px radius, 18px padding, soft cyan moon icon; hover Reload Blue. Warn state turns coral with ink text (hover #F2694A).
- **Icon button:** 36px well circle, ink-2 icon.
- **Focus:** 2.5px ink outline at 2px offset; soft cyan outline in the sidebar and hero.

### Chips (quick add)
- **Style:** well pill with a ghosted "+฿" prefix and an 800 amount; hover Blue Haze. These are actions, not tags. Logged spends show as 10px-radius well tokens.

### Cards / Containers
- **Corner Style:** 22px.
- **Background:** white on canvas; graphite for the futures card; blue (within) or graphite (over) for the hero.
- **Shadow Strategy:** Rest; Lift on hover (see Elevation).
- **Border:** none.
- **Internal Padding:** 22px 24px.
- **Panel head:** a pastel icon tile, then an 18px/800 title, then an 800 figure on the right.

### Inputs / Fields
- **Style:** white, 1.5px Seam border, 14px radius, tabular numerals.
- **Focus:** border turns ink with a 4px Blue Haze halo.
- **Log input:** a well with a large 28px/800 amount and an inline blue Add button; focus adds an ink inset ring and the Blue Haze halo.

### Navigation
- **Sidebar:** graphite surface, 26px radius, brand at top, six named tabs, a Graphite Raised date card with a soft cyan month bar at the foot.
- **Items:** Graphite Text, 600, 14px radius; hover Graphite Raised with white text; active soft cyan fill with ink text at 700.
- **Mode switch:** white pill track, 5px padding; the selected segment is graphite with white text and a soft cyan icon.
- **Mobile (760px):** collapses to an 84px icon rail.

### Icon Tile
Pastel tiles lead the panel titles: 34px, 11px radius, Blue Haze with a Reload Blue icon (`.tile`) or Well (`.tile.n`), holding a drawn 18px icon at stroke 2. On the hero, fact heads use 28px tiles in soft cyan, white or Cyan Haze with an ink icon.

### Goal Product Card
A picture tile in the goal tint with the goal emoji (88px on the Goals tab, 46px in the Today strip), a bottom colour streak in the goal hue, the rank in goal ink top-left. Body: name, price as "฿saved / ฿price", a goal-hue progress bar, and buy date with on-time chance (the chance in Good Blue, or Burnt Coral when late). The emoji and hue are edited in place from a well (12-column emoji grid, six hue swatches).

### Fill + Tick Meters
The core grammar on every meter: a track (well on light, the surface's track tone on dark: Hero Track on the blue hero, Graphite Track on graphite), an actual fill, a recommended tick (3px ink with a white halo on light; 4px white with a halo in the surface colour on dark), and coral stripes for any portion past the tick. Within fills are soft cyan on dark and steel blue on light; Deep Cyan marks a no-spend day on light strips.

### Forecast Set
- **Futures waffle:** 1,000 dots on the graphite futures card, 20 rows, soft cyan for "every goal on time", coral for "something late", next to the cyan count over "/ 1,000".
- **Per-goal odds cards:** 100 dots (1 dot = 10 futures) in the goal hue for on time, Coral Blush with a coral ring for late, Seam for never; the percentage in goal ink.
- **Chance-by-date race:** one 3.5px line per goal in its hue, with a `dcMarks` target ring at each buy date and a dropped dashed line.
- **Savings fan:** stacked goal zones (goal hue at 13%), a graphite most-likely line (cyan hover point), 50% and 90% bands in Reload Blue at 30% and 13%, thin sample paths in Deep Cyan at 75% (made it) or coral at 60% (missed), and goal targets.

### Spending Set
- **Bars vs recommended:** thin pill bars (max 12px) in steel blue, coral when over, red when a spike, soft cyan with a 1.5px ink outline for today, against a graphite stepped recommended line and a 6% graphite usual-range band.
- **Lollipop z-score:** 3px sticks with dots, graphite above zero, Pale Steel below, red past the dashed "Unusual" line at 2 over a 7% red zone.

### Chart Infrastructure
Chart.js is vendored (`vendor/chart.umd.min.js`). The palette object `C` in app.js names the chart colours. The `dcMarks` plugin draws `zones` and `hLines` behind data and `targets` (white ring, coloured stroke, centre dot, optional dashed drop) over it. Canvas text goes through `canvasLabel`: plain 800-weight text with a 5px white halo. Tooltips are graphite bubbles, 12px radius. x positions never animate.

## Do's and Don'ts

### Do:
- **Do** draw every money figure as a fill against a tick; overspend is coral stripes past the tick.
- **Do** use Reload Blue (#1269CC) for primary actions, the within hero and good text.
- **Do** keep soft cyan (#5CCDDA) for active, today and within-on-dark, on graphite or blue surfaces.
- **Do** switch the hero to graphite (#303030) when over, so the coral figure stays legible.
- **Do** give every goal its stored hue and emoji in every surface and chart, with the goal's ink for its text.
- **Do** read over as "Over by ฿X" in coral in the hero, and "฿X back" on the payback strip.
- **Do** lead panel titles with a pastel icon tile.
- **Do** label on canvas with `canvasLabel`: plain bold text with a white halo.
- **Do** set every figure in Figtree 800 with tabular numerals.
- **Do** use steel blue (#6D9AC7) for within on light charts and meters.

### Don't:
- **Don't** show a negative money figure in the hero or the payback strip.
- **Don't** use stripes for anything but overspend.
- **Don't** use pill tags or badges for status; label with plain bold text (on canvas, with the white halo). Pill shapes are for buttons, the switch and bars.
- **Don't** use red for ordinary overspend; red is for spikes and hard requirements.
- **Don't** let any non-goal element borrow a goal hue, or add a goal hue near the system blue or cyan.
- **Don't** use cyan or steel as text on a light surface, or bring back the neon #51EEFC.
- **Don't** add borders to cards or stack shadows for hierarchy.
- **Don't** add grey helper sentences or uppercase tracked labels.
