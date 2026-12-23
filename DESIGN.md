---
name: LLM Atlas
description: Quiet where people work, rich where they explore. Grey surfaces, one orange, and a map of contour lines.
colors:
  background: "#101112"
  surface: "#191A1C"
  surface-2: "#202225"
  surface-3: "#2A2C30"
  code: "#0C0D0E"
  foreground: "#E9E9EA"
  soft: "#B9BBC1"
  muted-foreground: "#90929A"
  faint: "#888A91"
  border: "#292B2E"
  border-strong: "#3A3D42"
  action: "#D9752F"
  action-hover: "#E6873F"
  action-foreground: "#241004"
  accent: "#46B3AE"
  success: "#5DA84E"
  warning: "#D9B740"
  danger: "#EC6A7B"
  chart-1: "#2BA59F"
  chart-2: "#C98325"
  chart-3: "#6C8FE8"
  chart-4: "#C96A9B"
  light-background: "#F7F6F4"
  light-surface: "#FFFFFF"
  light-surface-2: "#F0EFEC"
  light-surface-3: "#E7E5E1"
  light-foreground: "#17181A"
  light-soft: "#44464B"
  light-muted-foreground: "#5E6066"
  light-action: "#B0521A"
  light-accent: "#1F7370"
  light-chart-1: "#00897B"
  light-chart-2: "#B4690E"
  light-chart-3: "#4A63C9"
  light-chart-4: "#A8457A"
typography:
  headline:
    fontFamily: Fraunces
    fontSize: 34px
    fontWeight: 400
    lineHeight: 1.14
    letterSpacing: -0.012em
  title:
    fontFamily: Fraunces
    fontSize: 25px
    fontWeight: 400
    lineHeight: 1.25
    letterSpacing: -0.008em
  body:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.6
  ui:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.45
  small:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.45
  code:
    fontFamily: JetBrains Mono
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 1.7
rounded:
  sm: 6px
  md: 8px
  lg: 9px
  xl: 14px
  2xl: 20px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.action-foreground}"
    rounded: "{rounded.lg}"
    height: 36px
    padding: 0 14px
  button-primary-hover:
    backgroundColor: "{colors.action-hover}"
  button-secondary:
    backgroundColor: transparent
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    height: 36px
  message-box:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.2xl}"
    padding: 12px
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
    padding: 16px
  menu:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
    padding: 6px
---

# LLM Atlas

The complete clickable design is `docs/design/atlas-preview.html`: open it in a browser. This file says why it looks as it does and what to keep to. `lib/design/rules.test.ts` checks the parts a machine can.

## Overview

**Quiet where you work, rich where you explore.** Chat and Code are as calm as a sheet of paper: one column, one message box, nothing that asks for attention. Colour, movement and pictures live in answers and in data, where they carry something.

The one thing people should remember is **the map**: every model by price and by capability, drawn as terrain. The same contour lines draw the home page, the covers of projects, the course and the Atlas mark. Anything else that wants to be memorable is probably in the way.

People come to finish something. Every screen has one obvious next step, and every state (loading, empty, slow, offline, needs a key, limit reached, broken) says what happened and what to do.

## Colors

- **Grey surfaces** carry almost everything. Three steps up from the page: `surface` for menus and cards, `surface-2` for a row under the pointer, `surface-3` for what is chosen.
- **One orange**, `action`, for the main action on a screen and for work that is live. If two things on a screen are orange, one of them is wrong. It is never decoration.
- **Teal**, `accent`, says "free here" and "open weights". Nothing else.
- **Text** has four strengths: `foreground` for what is read, `soft` for a sentence under a heading, `muted-foreground` for notes, `faint` for placeholders. All four pass 4.5 to 1 on the page and on cards.
- **Charts** use `chart-1` to `chart-4`, always from the first on, in this order. A fifth series is a second chart. They were chosen by measurement for people who see red and green alike, and the test repeats it.
- **Success, warning, danger** describe a state, always beside a word or an icon, never as the colour of a series.
- Light and dark are separate choices, not an inversion. Look at both.

## Typography

- **Fraunces** is for titles from 24 px: `text-title`, `text-headline`, and the home page. Never for a label, a button or a card's title. Weight 400; the browser picks the cut for the size.
- **Inter** is for everything else. Weight says importance: 400, then 500 or 600. Not size, not colour, not capitals.
- **JetBrains Mono** is for code, paths and what a terminal prints. A number in a table is Inter with `tnum`.
- Reading text is 15 px with lines of at most 75 characters. Interface text is 14, notes 12. Nothing is smaller.

## Layout

- One frame on every page: the menu at the left, a 48 px bar, then the content. Up to 1,060 px wide for pages one looks things up on, 736 px for conversations, 760 px for reading.
- **Rows and thin lines before boxes.** A list is rows. A card is for one thing that stands alone, and there is never a card in a card.
- Space groups things: 4 and 8 inside a control, 12 and 16 inside a group, 24 and more between groups. Equal spacing everywhere means nothing belongs together.
- Panes open beside the conversation from 780 px on, and as tabs in one stack below that. On a phone the menu is a drawer.

## Elevation & Depth

Depth comes from the surface steps and a line, not from shadow. Only what floats has one: `shadow-pop` for menus and notes, `shadow-window` for windows. A surface has a border or a shadow, not both, except where it floats over its own colour.

## Shapes

Controls 8 to 9 px, cards and menus 14, windows and the message box 20. Full rounding only for switches, filter chips and the send button. A corner inside another is smaller by the gap between them.

## Components

- **Message box** (`components/conversation/composer-box.tsx`): the same one in Chat, Code, Ask Atlas and on the home page. One "+" menu holds what can be added, `/` opens commands, a setting that is not the usual one shows as a chip that can be removed.
- **Steps** (`components/conversation/steps.tsx`): what Atlas did, as one line that opens. While it works, the line says what it is doing now.
- **Panes** (`components/workbench/`): Browser, Changes, Terminal, Files, Plan, Side chat, Background. Each opens by itself once at most.
- **Page** (`components/page/page.tsx`): bar, title, one sentence, then the content. **Empty** and **Broken** (`states.tsx`) for the states without content.
- **Charts** (`components/charts/`): a ranked list with bars, the map, the timeline, a legend. Every chart has its text version on the same page, and every mark answers to the pointer and to the keyboard.
- **Movement** shows what changed: rows glide to a new order (`use-glide.ts`), numbers run to a new value (`roll.tsx`), panes slide in. 120 ms for a press, 200 to open or close, 280 to reorder, all on `ease-atlas`. "Reduce motion" turns it off.

## Do's and Don'ts

**Do**
- Write what a button does: "Save changes", then "Changes saved".
- Say what happened and what to do next when something fails.
- Show content at once. Use the shape of the content while it loads, not a spinner.
- Take every number from one place: `lib/catalog/stats.ts` for counts, `lib/catalog/score.ts` for scores. A model without a score is "Not rated".
- Give every control its hover, focus, pressed, disabled and busy state.

**Don't**
- Don't use capital-letter labels, wide letter spacing, small headings above headings, or facts joined with dots.
- Don't put an arrow after the words of a link, or a coloured bar down the side of a box.
- Don't use glass, glow, gradients on text, or little charts that say nothing.
- Don't hide content until an animation has run, or make a page move by itself.
- Don't open a window for something that fits on the page.
- Don't write a colour in a component. If one is missing here, add it here.
