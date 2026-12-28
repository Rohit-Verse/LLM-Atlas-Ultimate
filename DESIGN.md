---
name: LLM Atlas
description: Quiet where people work, rich where they explore. A deep sea, one orange, and a living landscape in which every model is a peak.
colors:
  background: "#071216"
  surface: "#0F2229"
  surface-2: "#16303A"
  surface-3: "#1F3F4A"
  code: "#050E11"
  foreground: "#EFF5F3"
  soft: "#BCCDCD"
  muted-foreground: "#96AEB1"
  faint: "#8AA3A7"
  border: "#1B343D"
  border-strong: "#2C4C57"
  action: "#F07C38"
  action-hover: "#FF9353"
  action-foreground: "#200D02"
  accent: "#5CC4BC"
  success: "#7FD3A0"
  warning: "#E3BE4F"
  danger: "#FF8A93"
  chart-1: "#2FA8A2"
  chart-2: "#D9822F"
  chart-3: "#7497EE"
  chart-4: "#D2709F"
  light-background: "#F2F7F7"
  light-surface: "#FFFFFF"
  light-surface-2: "#E8F0F0"
  light-surface-3: "#D9E5E6"
  light-foreground: "#0A1D22"
  light-soft: "#2E474D"
  light-muted-foreground: "#486067"
  light-action: "#B4480C"
  light-accent: "#0C6F6A"
  light-chart-1: "#008A80"
  light-chart-2: "#BA630C"
  light-chart-3: "#4663CC"
  light-chart-4: "#AC4279"
typography:
  headline:
    fontFamily: Mona Sans, 112% wide
    fontSize: 32 to 46px
    fontWeight: 620
    lineHeight: 1.1
    letterSpacing: -0.03em
  title:
    fontFamily: Mona Sans, 112% wide
    fontSize: 24px
    fontWeight: 620
    lineHeight: 1.25
    letterSpacing: -0.03em
  body:
    fontFamily: Mona Sans
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.6
  ui:
    fontFamily: Mona Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.45
  small:
    fontFamily: Mona Sans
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
  md: 9px
  lg: 11px
  xl: 14px
  2xl: 20px
  3xl: 24px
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
    height: 40px
    padding: 0 16px
  button-primary-hover:
    backgroundColor: "{colors.action-hover}"
  button-secondary:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    height: 40px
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

The design is called Relief. It was chosen from the four in `docs/design/choices/`: open `1-relief.html` in a browser. This file says why it looks as it does and what to keep to. `lib/design/rules.test.ts` checks the parts a machine can.

## Overview

**Quiet where you work, rich where you explore.** Chat and Code are as calm as a sheet of paper: one column, one message box, nothing that asks for attention. Colour, movement and pictures live in answers and in data, where they carry something.

The one thing people should remember is **the landscape**: a living 3D land in which every rated model is a peak. A higher peak is a better score, further right costs more, nearer is newer. The home page opens on it, Models is the same land seen from above, a model's page stands before its peak, and an empty Chat, Code, Compare or Projects has it on the horizon. The camera flies from one to the next. Its contour lines draw the covers of projects, the course and the Atlas mark. Anything else that wants to be memorable is probably in the way.

It is there where nothing has been said yet, and gone once there is work: never behind a conversation, a table or a text.

People come to finish something. Every screen has one obvious next step, and every state (loading, empty, slow, offline, needs a key, limit reached, broken) says what happened and what to do.

## Colors

- **The deep sea** carries almost everything: a blue-green so dark that it reads as black, and by day a very light mist. Three steps up from the page: `surface` for the menu, panels and cards, `surface-2` for a row under the pointer, `surface-3` for what is chosen.
- **One orange**, `action`, for the main action on a screen and for work that is live. If two things on a screen are orange, one of them is wrong. It is never decoration.
- **The colours of height**, `elev-0` to `elev-5`, belong to drawings of land and to code. Never to a button.
- **Teal**, `accent`, says "free here" and "open weights". Nothing else.
- **Text** has four strengths: `foreground` for what is read, `soft` for a sentence under a heading, `muted-foreground` for notes, `faint` for placeholders. All four pass 4.5 to 1 on the page and on cards.
- **Charts** use `chart-1` to `chart-4`, always from the first on, in this order. A fifth series is a second chart. They were chosen by measurement for people who see red and green alike, and the test repeats it.
- **Success, warning, danger** describe a state, always beside a word or an icon, never as the colour of a series.
- Light and dark are separate choices, not an inversion. Look at both.

## Typography

- **Mona Sans** is the one family. Titles from 24 px are set in its wide cut (`font-display` with `text-title`, `text-headline` or a `text-display-*`). Never a label, a button or a card's title.
- Everything else is its normal width. Weight says importance: 400, then 500 or 600. Not size, not colour, not capitals.
- **JetBrains Mono** is for code, paths and what a terminal prints. Figures one compares have the class `tnum`, never `tabular-nums`: with it Mona Sans slashes its zeros.
- Reading text is 15 px with lines of at most 75 characters. Interface text is 14, notes 12. Nothing is smaller.

## Layout

- One frame on every page: the menu as a sheet of its own at the left, a 48 px bar, then the content. The bar says the page's name once its large title has been scrolled away. Up to 1,060 px wide for pages one looks things up on, 736 px for conversations, 760 px for reading.
- **Rows and thin lines before boxes.** A list is rows. A card is for one thing that stands alone, and there is never a card in a card.
- Space groups things: 4 and 8 inside a control, 12 and 16 inside a group, 24 and more between groups. Equal spacing everywhere means nothing belongs together.
- Panes open beside the conversation as sheets from 780 px on, and as tabs in one stack below that. On a phone the menu is a drawer.

## Elevation & Depth

Depth comes from the surface steps and a line, not from shadow. Only what floats has one: `shadow-pop` for menus and notes, `shadow-window` for windows. A surface has neither a border nor a shadow where its colour already sets it apart. What lies on the landscape is nearly solid, so that every word on it can be read.

## Shapes

Controls 9 to 11 px, menus 14, panels, windows and the message box 20, the large pieces of the home page 24. Full rounding only for switches, filter chips and the send button. A corner inside another is smaller by the gap between them.

## Components

- **Landscape** (`components/relief/`, `lib/relief/`): `ground.ts` makes the land, `scene.ts` draws it, `useLandscape("chat")` puts it behind a page of the frame. What is marked `data-keep` stays free of names, `data-room` is where the land has to fit. A machine without WebGL gets the flat map instead; a hidden, covered or idle landscape stops drawing.
- **Land in a part of a page** (`components/relief/scenery.tsx`, `lib/relief/scenery.ts`): for land with a job of its own, such as the three summits, the range of models that grows with time and the mountain of the plans on the home page. `lib/home/lands.ts` says where the peaks stand, `components/home/places.ts` puts names and paths on them. The words are in the page and the names are only a shortcut, so everything can be read and used without the picture. It is made when the page comes near and let go when that is far away. With reduced motion the camera jumps. Every such part has a flat version.
- **Order of the home page**: land and quiet parts take turns. Two lands never touch.
- **Makers' marks** (`components/brand/maker-mark.tsx`): beside a model's name wherever models are listed.
- **Message box** (`components/conversation/composer-box.tsx`): the same one in Chat, Code, Ask Atlas and on the home page. One "+" menu holds what can be added, `/` opens commands, a setting that is not the usual one shows as a chip that can be removed.
- **Steps** (`components/conversation/steps.tsx`): what Atlas did, as one line that opens. While it works, the line says what it is doing now.
- **Panes** (`components/workbench/`): Browser, Changes, Terminal, Files, Plan, Side chat, Background. Each opens by itself once at most.
- **Page** (`components/page/page.tsx`): bar, title, one sentence, then the content. **Empty** and **Broken** (`states.tsx`) for the states without content.
- **Charts** (`components/charts/`): a ranked list with bars, the plot of price and score, the timeline, a legend. Every chart has its text version on the same page, and every mark answers to the pointer and to the keyboard.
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
