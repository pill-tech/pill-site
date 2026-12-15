---
name: pill.dev site
description: One flat, calm page in two tones, where a single red capsule marks what reaches you.
colors:
  ink: "#121311"
  ink-2: "#1D1E1B"
  ink-3: "#2A2B27"
  ink-4: "#383933"
  ash: "#9FA197"
  graphite: "#5A5C54"
  paper: "#F4F4F1"
  paper-2: "#E7E7E2"
  paper-3: "#D9D9D2"
  signal: "#FF4019"
typography:
  display:
    fontFamily: "Instrument Sans, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "clamp(40px, 3.9vw, 72px)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Instrument Sans, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "clamp(30px, 3.3vw, 46px)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: "-0.03em"
  statement:
    fontFamily: "Instrument Sans, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "clamp(22px, calc(10px + 1.9vw), 36px)"
    fontWeight: 500
    lineHeight: 1.14
    letterSpacing: "-0.022em"
  title:
    fontFamily: "Instrument Sans, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "clamp(20px, 1.8vw, 26px)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.022em"
  lede:
    fontFamily: "Instrument Sans, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "clamp(18px, 1.4vw, 21px)"
    fontWeight: 400
    lineHeight: 1.4
  body:
    fontFamily: "Instrument Sans, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Instrument Sans, -apple-system, BlinkMacSystemFont, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1
  code:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.875em"
    fontWeight: 400
rounded:
  capsule: "999px"
  stacked-pill: "44px"
  frame: "20px"
  bubble: "18px"
  tile: "16px"
  card: "12px"
  row: "10px"
  inset: "8px"
  detail: "6px"
  focus: "4px"
spacing:
  gap: "8px"
  pad: "20px"
  column: "clamp(12px, 1.4vw, 20px)"
  margin: "clamp(16px, 2.3vw, 32px)"
  section: "clamp(88px, 10vw, 152px)"
components:
  button-primary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.capsule}"
    height: "48px"
    padding: "0 22px"
  button-quiet:
    backgroundColor: "{colors.ink-3}"
    textColor: "{colors.paper}"
    rounded: "{rounded.capsule}"
    height: "48px"
    padding: "0 22px"
  button-download:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.ink}"
    typography: "{typography.title}"
    rounded: "{rounded.capsule}"
    height: "clamp(56px, 4.6vw, 68px)"
  count:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.capsule}"
    height: "22px"
    padding: "0 8px"
  chip:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.capsule}"
    height: "32px"
    padding: "0 14px"
  thread:
    backgroundColor: "{colors.ink-4}"
    textColor: "{colors.paper}"
    typography: "{typography.label}"
    rounded: "{rounded.capsule}"
    height: "20px"
    padding: "0 8px"
  frame:
    backgroundColor: "{colors.ink-2}"
    textColor: "{colors.paper}"
    rounded: "{rounded.frame}"
  card:
    backgroundColor: "{colors.ink-3}"
    textColor: "{colors.paper}"
    rounded: "{rounded.card}"
    padding: "20px"
---

# Design System: pill.dev site

Component colours above are the dark-mode values. Every role flips in light mode; the table in Colors gives both.

## Overview

**Creative North Star: "One dose"**

The product's promise is that it does the work and brings back only what needs your yes. The page is built the same way. Almost everything on it is quiet: two warm neutrals, flat tiles one tone apart, one typeface. Then one small red capsule says "this one is yours". Red is never decoration, so wherever it appears, a visitor has learned what it means by the second screen.

The pill is the only shape with a meaning. Buttons, counts, chips, the dial and the download are all capsules, the same form as the red descender in the logo. Since Round 7 so is a thread, wherever another thread names it: the page's claim is one mind in a hundred threads, and the proof it can show is one thread's name turning up inside another thread's work. Since Round 7.1 the first screen draws a whole project that way: every thread it holds is a capsule, so a hundred threads are a hundred of the page's one shape. Since Round 7.2 those capsules carry no words, so the first screen stays quiet: one sentence is read at a time. Everything else is a plain rounded rectangle that holds a picture of the product. Those pictures are the argument: each one shows what a person asked, what the product did, and the calm thing it handed back. No abstract diagrams.

The page follows the reader's system setting, dark or light, with the same roles in both.

**Key Characteristics:**
- Flat. No shadows, no gradients, no glass, no thin rules. Depth is one tone step.
- One accent, used only for what reaches you.
- Capsules for anything you can press or count; rounded rectangles for anything you look at.
- Pictures of the real product doing real work, in plain words. Where threads work together, each picture is a different kind of work: the principle is general, so no one story is told twice. Each of those pictures stays inside one project, because a project is its own hive mind.
- Sentence case, plain English, no jargon before the lower half of the page.

## Colors

Warm near-black and warm near-white, with one orange-red.

### Primary
- **Signal** (#FF4019): the dose. It marks what waits for you: the Inbox count (the asks that wait for your yes), the threads that wait for you among a project's capsules on the first screen, the strips of the two text tiles that reach your phone or wait for your yes, and the one download capsule for the computer you are on. On the dial it is the dose taken: the red fills the pill as you let go, so there it marks what runs on its own. Text on Signal is always Ink.

### Neutral
- **Ink** (#121311), **Ink 2** (#1D1E1B), **Ink 3** (#2A2B27), **Ink 4** (#383933): the dark ground and its three steps up.
- **Paper** (#F4F4F1), **Paper 2** (#E7E7E2), **Paper 3** (#D9D9D2): the light ground and its two steps down.
- **Ash** (#9FA197): secondary text on dark. **Graphite** (#5A5C54): secondary text on light.

### Roles

| Role | Token | Dark | Light |
|---|---|---|---|
| Page | `--bg` | Ink | Paper |
| Frame, tile | `--tile` | Ink 2 | Paper 2 |
| Card on a tile | `--raise` | Ink 3 | #F9F9F7 |
| Raised again | `--raise2` | Ink 4 | #FFFFFF |
| Panel inside a frame | `--well` | Ink | Paper 3 |
| Text | `--fg` | Paper | Ink |
| Secondary text | `--mut` | Ash | Graphite |
| Primary action, "you" | `--inv` / `--inv-fg` | Paper / Ink | Ink / Paper |
| Reaches you | `--dose` / `--dose-fg` | Signal / Ink | Signal / Ink |

### Named Rules
**The One Dose Rule.** Red means "this reaches you". If a new element is not something waiting for the person, it is not red. The dial is the one exception, by design since Round 5: there the red is the pill being taken, and it grows over the kinds of work that run on their own.

**The Dark Text Rule.** Text on Signal is Ink, never white. Signal is never used as text on Paper; the brand's text-safe red is Signal Deep (#C42B08), and this site sets no red text at all.

**The Inverse Rule.** The inverse fill (light on dark, dark on light) is for the primary action and for things that are "you": your message, the row that waits for you, a tool you have connected. The download section is the one whole field in the inverse colours.

**The Paper Rule.** A file shown in a picture (a sheet, a page, a slide) is paper, in dark mode as in light: Paper with Ink text in dark mode, white with Ink text in light mode (`--pp`). It is the one surface that does not flip, because a real file does not. A sheet's lines are a tone step showing between its cells (`--pl`: Paper 3 in light mode, #CDCDC5 in dark mode, the one step below Paper 3), its own heads are a tone down (`--pp2`: Paper in light mode, Paper 2 in dark mode), and a note pinned on it is an Ink circle with a Paper number. White (#FFFFFF) is already the page's lightest raised tone in light mode (`--raise2`).

## Typography

**Display and Body Font:** Instrument Sans (with -apple-system, BlinkMacSystemFont, Segoe UI, system-ui)
**Code Font:** the system's monospace (`ui-monospace, SFMono-Regular, Menlo`), on `code`, `pre` and `kbd` only. No page has any of the three, so no code face is shipped. The brand's code face is JetBrains Mono. It comes back with the first code block, and its file is kept in `out/unused/fonts/`.

**Character:** One friendly, slightly condensed sans at two weights, set tight and large for headings and open for reading. Numbers are tabular so counts and amounts line up.

### Hierarchy
- **Display** (600, `clamp(40px, 3.9vw, 72px)` from 900px, `clamp(34px, 9.6vw, 64px)` below, line height 1.02, tracking -0.035em): the first words of each page and the last heading of the home page. On the home page the first words say what the product is, in two lines ("One mind." / "A hundred threads."), and since Round 7.1 they are the largest thing on the page: `clamp(54px, 6.1vw, 120px)` from 900px, where they stand at the start of the first row with the words beside them, and `clamp(56px, 7.6vw, 80px)` from 600px. Neither line may break, so each is set on one line (the longer is 18 characters, about 8.5 times the type size wide). Under 354px the size keeps shrinking with the window (`10.4vw`), where the step would otherwise stop at 34px and the second line would be as wide as the measure.
- **Headline** (600, `clamp(30px, 3.3vw, 46px)`, 1.02, -0.03em): one per section.
- **Statement** (500, `clamp(22px, calc(10px + 1.9vw), 36px)`, 1.14, -0.022em): a sentence that carries a part of the page by itself: the one the download field is written into, and the last tile of the footer on the plain pages. The open thread's sentence on the first screen is drawn at this step.
- **Title** (600, `clamp(20px, 1.8vw, 26px)`, 1.1, -0.022em): names inside tiles and on the two-places and outcome buttons. The sentence above the dial is this size too, at weight 500 and line height 1.3 because it is read as a sentence and takes two lines on a phone.
- **Lede** (400, `clamp(18px, 1.4vw, 21px)`, 1.4): the sentence under a headline, and small headings. Its measure is 36ch unless a section sets its own so the sentences break cleanly: 34ch in the hero on a phone, 40ch there on a tablet and the width of its column (31rem) beside the two lines, 40ch under the heading about threads, 46ch over the outcomes, 44ch over the text messages, 54ch beside the deliverables heading, 38ch beside the catalog of integrations, 58ch over the dial. Where a lede opens with the sentence that matters most, that sentence stands as its own line at title size and weight 600 (`.lede strong`): "Every project is its own hive mind." in the hero, "Let go of control." over the dial.
- **Body** (400, 16px, 1.55): running text, always in the full text colour.
- **Label** (600 or 400, 13 to 15px): inside pictures of the product, and for the name that stands over a capsule of the first screen while it is pointed at (13px).

### Named Rules
**The Two Lines Rule.** A headline holds two lines or fewer at every width. Write it shorter before setting it smaller.

**The Six Steps Rule.** The page reads in six sizes: small, text, lede, title, statement, head. A new size needs a reason a visitor would notice.

## Layout

One page of sections, each a full-width band with the same outer margin on both sides (`--m`, 16 to 32px) and the same step between sections (`--sec`, 88 to 152px). Inside a section the content sits on a 12-column grid with one column gap (`--col`, 12 to 20px). Tiles in a group are 8px apart (`--gap`).

Each section is one heading, a short paragraph under it (three plain sentences at most), and one picture or control that does the explaining. Neighbouring sections do not share a layout: the hero is two lines across the top with the words beside them, over six projects and one picture of the open one at the page's full measure, the next is one comparison of three statements, each over its own picture, then a heading with three choices beside it over one picture of three panels at the page's full measure, a letter, a switchable app view, a heading beside its paragraph over one open file at the page's full measure, the dial, a table, a catalog beside its words, a wall of text messages, six cells, a list of questions, and the download.

The page is ordered by what a newcomer asks. The first screen says what it is and shows six projects side by side, as different as work gets (a software product, a fund, a studio's campaign, a research study, an online shop, a wedding). The one that is open is drawn as every thread it holds, with its own Inbox. Then why it is built this way (the comparison, what threads do together, the letter), where you live in it, what comes back, how much it may do alone, whole jobs, what it works with, the assistant, and only then where it runs and what it needs. Technical depth sits in the lower half. Since Round 7.4b nothing stands between the first screen and the comparison: the sentence that said how it goes, with the paragraph under it on what you bring and where it runs, was taken out at the owner's asking. Both are still said where the page gets to them ("Bring the AI you already pay for." and "It runs on your computer, not ours.").

Controls line up by their outer start edge with the heading or label above them. Nothing hangs out to the left of its heading.

The main change of layout is at 1000px: below it sections stack into one column and switchable pictures become full-width. The dial lies down as one horizontal pill only from 1200px, where its five titles hold one line each; below that it stands upright, each kind's title beside its sentence from 600px and above it on a phone. 600px and 900px adjust columns inside sections. The hero puts the words beside its two lines from 900px. Its six projects are capsules in one row; on a phone that row is pushed sideways, out to the screen's edges, and it is the one row on the page that is. The picture under them reads its own width: Inbox stands under Discussions on a phone and a tablet (two asks side by side from 560px of picture) and beside it from 900px, and a thread's capsule is 12px tall on a phone (9px under 340px), 16px from 560px, 20px from 900px and 24px from 1500px. The text tiles go two across from 560px and four across from 1100px. The top bar stays at the top of the window on every page, on the page's own ground (`--bar` is the height it keeps: 76px, 56px on a phone); anchors and sticky columns are measured from under it. Under 700px the bar is one row on every page: the lockup, Menu and Download, its two ends on the page's margins. Under 360px the two capsules stand closer, and under 340px the lockup is a tenth smaller and the capsules a pixel tighter, so the row still ends on the margin at 320px, with 7px to spare for an engine that sets the same words wider (WebKit does, by 4px). A phone held sideways is a short screen (500px of height or less): from 700px its bar has the links again, still in 56px, and it keeps Download, because the first step is under the fold there; a tablet, which has the first step on its first screen, keeps the bar it had. A browser without popovers keeps the older bar there: its links wrap onto a second row, the lockup's row scrolls away and only the row of section links stays (45px), spread over the measure under 480px and without GitHub under 420px. In that older bar the home page has no Download capsule on a phone, because the first step is on the first screen, and the three plain pages keep theirs in the lockup's row; while keyboard focus is in it, the whole bar shows (`.top:has(:focus-visible)`), so a focused link is never under the window's edge. The page itself never scrolls sideways at any width.

The comparison is read across. From 900px its three statements share one line and their three pictures the next, so the pictures start level whatever the statements run to. From 600 to 899px each statement stands beside its picture. On a phone the three statements are text and only the last, Pill's, keeps its picture: the two ways it is done today are said, and the one on offer is shown. The two pictures of today are one chat with every job in it, drawn as the chat, and ten chats, each drawn as the message you opened it with. A boss bot and a bot for each team have no picture of their own since Round 7: each is the same trap as one of the two, and is said in that statement.

What threads do together (Round 7) puts its heading and sentence at the start and three choices beside them from 1000px, each choice one line (what it is called, then the example that shows it) so the picture under them never moves; on a phone the example stands under what it is called. The picture is three panels read left to right: where it started, the thread that acted on it, what reached you. It reads its own width: one column on a phone, two panels with Inbox under them from 600px of picture, three across from 960px, where all three pictures keep one height (372px) so choosing another moves nothing below.

On a phone the page has its own composition (Round 7.4, see The phone's own composition): the first screen is the two lines, the sentence and the picture, and the first step and the two store tiles follow the picture as one block with one start edge. The picture there is one column: the sentence, the threads right under it, then Inbox.

The file bench (deliverables) reads its own width, not the window's. From 860px of picture the discussion stands beside the open file; under that the file stands under the discussion and the two other files lose their crops, so the open sheet is the picture. Under 520px the sheet hides column B and its row numbers, the way a sheet hides a column (the letters keep their names, so the cell that was changed is still E6); under 346px of picture (a window under 378px) the amounts and the bar's count of notes go too, so no word in the sheet or its bar is cut. From 1000px the section's heading and paragraph share a row, the paragraph's first line on the heading's first baseline, and the bench takes the whole measure under them.

The catalog (integrations) puts each kind of tool beside its tools from 560px of picture and over them below that. The tools of a kind are set as a line of words is, so their rows are balanced: nine make five and four, never eight and one. From 1000px the words stand beside the catalog, and the two lines under it (where sign-ins are kept, and that Pill takes plugins of your own) stand at the foot of the words, level with the picture's foot, so the two columns end together. Below 1000px those two lines come under the picture.

## Elevation & Depth

Flat. There are no shadows, at rest or on hover, and no blurs. Depth is said with tone: page, then a frame one step off the page, then a panel, then a card, each a single step from the one it sits on. In dark mode steps go lighter; in light mode a card on a tile goes lighter too, so cards read as paper on a desk in both.

### Named Rules
**The One Step Rule.** A surface is one tone step from what it sits on. If two surfaces need telling apart, change the tone, never add an outline or a shadow.

## Shapes

Two shapes. The capsule (`border-radius: 999px`) is for anything you press or count: buttons, counts, chips, the dial, the handle on the dial. Below 1200px the dial stands upright and is too tall for a capsule, so there it takes 44px corners. The rounded rectangle is for anything you look at: frames at 20px; question rows, the two place rows and message tiles at 16px; cards and cells at 12px; rows inside a picture at 10px; a picture inside a card at 8px; and the smallest pieces (a line in a ledger, a marked word, inline code) at 6px. A corner inside a corner is always the smaller of the two, so nested shapes stay concentric. Chat bubbles are 18px with one tight corner on the speaker's side. Yours is on the right, in the inverse tone. What comes in, from a person or from Pill itself, is on the left, in the card's tone. The ten chats in the comparison are that same bubble with its tight corner on your side, each the message you opened it with. A thread named inside another thread's work is a small capsule, because pressing it opens that thread.

No borders. The only lines on the page are the focus ring (2px, the text colour, 2px off the element), the underline on text links, and the top bar's lower edge once the page has scrolled under it (1px, one tone step, `--t2`; transparent at rest). On a phone the bar is one row and the line appears as soon as the page moves under it. (A browser without popovers keeps the older two rows there, and the line waits until the lockup's row has scrolled away.)

## Motion

Movement says one of three things: this has arrived, this answered your touch, this is working. Nothing moves for decoration.

- **Arrival.** Each part arrives once, as it is first seen. Words rise 22px, a picture settles from 97.5% of its size, and the two largest lines come up from behind their own lower edge. Opacity takes 0.7s on `cubic-bezier(.22,1,.36,1)`, transform 0.9s on `cubic-bezier(.16,1,.3,1)`. Parts seen together arrive in reading order, no more than four steps apart.
- **The first screen** arrives in beats, in plain CSS: the two lines, the sentence, the first step with its two store tiles and the line under them, then the six projects and the picture. In the picture the threads come in as one soft wave from the first capsule (about half a second for a hundred), then what waits for you lands in Inbox and is counted. It plays again each time a project is chosen. Only the chosen project is laid out, so the arrival belongs to a choice and never to a change of width. The script gives the picture the height of its tallest project, and a project's lines the height of its longest, so choosing a project or a thread, or the picture changing by itself, moves nothing below.
- **The picture takes turns (signature).** One thread is open at a time: its capsule takes the inverse tone, its sentence stands over the capsules, and the threads that sentence names are lit. With script, three threads of a project open in turn, slowly (3.6 seconds each), then the next project arrives, and the six are gone through once, back to the first. It waits while the pointer or the focus is on it, while it is off screen and while the tab is hidden. A press anywhere on the picture, or a project or a thread chosen by hand, ends it at once, and with reduced motion it never starts. Nothing else on the first screen moves: no capsule pulses.
- **An ask, answered.** The card turns into its notice at once. Then the three threads it touches open in turn, 2.8 seconds each, the first being the ask's own: the same change of sentence and capsule the picture's turn-taking uses, so nothing new moves. A choice of thread or project ends it. A deliverable's sheet rises 12px as it opens, and the page behind it steps back without a blur.
- **The comparison** arrives as one: three statements with their pictures, 90ms apart. It is not pinned and nothing in it follows the scroll.
- **The three panels** play once as they are first seen and each time one is chosen, in the order things happened: the first panel is there, the thread beside it does its steps one after another, then what reached you lands in Inbox and is counted.
- **The file** settles like any picture, then its two notes land on their cells in the order they are numbered.
- **The catalog** arrives a kind at a time, in the order it is read, 70ms apart. Then the connected tools are ticked.
- **The dial (signature).** It starts at "everything waits" and lets go one kind of work at a time, up to the setting the page is written with. Then the handle moves twice, to say it can be taken. A hand on the dial ends that at once. Each time the setting changes, only the words that changed in the sentence above the pill come in again; its opening words hold still, and so does the pill.
- **Touch.** A press scales to 0.97 (a wide row to 0.985) over 140ms. Hover changes tone over 180ms. A panel changes over 240ms; the seam of the dial travels over 700ms.
- **Working.** The three-dot mark pulses while its row says "Working", and rests while it is off screen. A working thread's capsule on the first screen carries the same mark.

### Named Rules
**The Waiting Rule.** A part is out of sight only while it waits within one screen below the window. Anything already on screen when it is first met, anything further down the page, and everything in print, without script or with reduced motion, is simply there. So a jump, a capture of the whole page or an observer that never fires cannot leave a blank stretch.

**The Plain Movement Rule.** Only position, size and opacity move. No bounce, no blur, no parallax, nothing that loops for its own sake.

## Components

### Buttons
- **Shape:** capsule, 48px tall, 22px side padding; a small size at 38px.
- **Primary:** the inverse fill with the inverse text colour, weight 600 at 16px.
- **Quiet:** a neutral tone two steps off the page, text colour unchanged.
- **Download:** the same capsule at 56 to 68px with title-size text and a download arrow. Red for the computer you are on, the page's own colours for the other.
- **The first step, in two wordings:** "Download" on a computer (`.dl`) and "Email me the download link" on a phone (`.ml`), never both. The second is an inline email field with a send capsule ("Email me the download link" in the hero, where nothing beside it says what is sent; "Email me the link" in the download field, where the sentence above names it) and a quiet "Copy link" capsule beside it, which becomes "Share link" where the phone has a share sheet. The address goes once to `POST /a/send-link`, which mails the download link through Resend (see the privacy policy for what Resend and the rate limit keep, and for how long); one status line under them answers (sent, copied, or what went wrong). That line is always rendered, empty at rest, so a screen reader hears each answer; a bad address marks the field (`aria-invalid`) and points it at the line. In the download field the send is the red capsule, as tall as its row. There is no first step under the outcomes since Round 5. Under 600px the home page chooses by width, so it holds without script; the script then names the machine, so a phone on its side keeps the link and a narrow window on a computer keeps the download.
- **Store tile:** where a phone app will be. A tile at the card radius (12px), as tall as the button it stands beside (48px), with the store's name over "Coming soon". A tile, not a capsule, because nothing there can be pressed yet.
- **Hover / Focus / Press:** hover mixes 14% of the ground into the fill (the red lightens instead, so its dark text gains contrast). Focus shows the 2px ring. Press scales to 0.97 over 140ms.

### Counts and chips
- **Count:** a 22px red capsule with a dark number, only beside "Inbox" and on rows that wait for you. It counts asks, never notices: a notice asks nothing of you. A count of anything else (the notes on a file) is the same capsule in a neutral tone (`--t3`).
- **Chip:** a 32px capsule naming an action inside a picture (a picture of a button, except on the first screen, where the two on an ask are buttons). Inverse for the one to press ("Go live", "Approve"), neutral for the second choice ("Comment", "Send back") and for "Coming soon". The second choice takes `--t3`, the one neutral that differs from both surfaces a chip sits on (the card, `--raise`, and the Inbox panel, `--well`) in both themes; `--t2` equals one of them in each theme and the capsule disappears.
- **Thread capsule:** another thread, named inside a thread's work ("Retaking 3 screenshots to match Friday release"). A 20px neutral capsule (`--t3`, the one neutral that differs from the tile, the card and the panel in both themes), 12 to 13px at weight 600, never broken over two lines. The same name is always somewhere beside it, as a row in the list or the head of the next panel, so the eye joins the two. It is never red: knowing about another thread asks nothing of you. On the first screen every thread of a project is a capsule of its own (see The hive): there a thread that waits for you is red itself, and the Inbox beside it counts the same ones.
- **Tool capsule:** a 36px capsule naming one integration in the catalog, in the card tone. Connected, it takes the inverse fill and a tick. A capsule, because one press connects it.
- **Revision:** a 24px neutral capsule on a file's bar ("Rev 12"). A file's state is a word beside it ("Saved"), never a dot.

### Frames and cards
- **Frame:** a 20px-radius tile holding a picture of the product. Inside it, a darker panel holds lists and a lighter card holds the thing that waits for you.
- **A picture's head** names what it shows: "Discussions", with how many are open, and "Inbox", with the red count of what waits.
- **Where a job came from.** A job opens with the message that started it. When that message was not typed in the app, one small line under the bubble, on the bubble's own side, says where it came from: "Started by Pill, when the first one finished", "From the airline, by email" or "Suggested by Pill, from your shop's analytics" under one that came in.
- **A list of threads that know about each other.** A thread's name and where it stands share one line, and what it is doing runs the row's whole width under them, so a line that names another thread has room for its capsule. It is used wherever the claim is that threads see each other: the last picture of the comparison, the panels, the Discussions list. The first screen says the same with capsules.
- **Cell:** a 12px-radius tile with a small heading, one sentence, and a small real example under it.
- **Group label:** inside a picture, a list may be named by one small line over it, starting where its rows' words start: "Asks" and "Notices" in Inbox, the four kinds in the catalog. It is part of the product's own screen, never a label over one of the page's headings.
- **Internal padding:** 20px, growing with the viewport on the large frames.

### Navigation
- **Top bar:** the logo at the left, four section links in the secondary colour that turn to the text colour on hover, then GitHub and one Download capsule. It stays at the top of the window. Under 700px (Round 7.4) it is one row of 56px: the logo, a quiet "Menu" capsule and the Download capsule, so the way to get it is in reach on every screen of a phone. "Menu" opens the five links as a sheet from the foot of the screen (large rows, 56px each); the list is a popover, so it opens, and closes at a press outside it, without script. A browser without popovers keeps the two rows the bar had before: the logo's row, which scrolls away, and the row of links, which stays.
- **Footer:** tiles. What the product is, every section and document (nine sections since Round 7, with One mind), how to reach us, and the name at full width.

### The hive (signature)
The first screen's picture: six projects to choose from, and the one that is open. Round 7.1 put a name on every one of a hundred capsules, with a mark on each that was working and a second panel of asks and notices, and the owner's word for it was overwhelming. Round 7.2 keeps the hundred and takes the words off them.

The six projects are six capsules in one row (radio buttons; on a phone one row that is scrolled sideways, the next name cut by the screen's edge), the chosen one in the inverse tone: Growth Fund II, Booking app, Summer campaign, Sleep study, Ceramics shop, Our wedding. Growth Fund II is first since Round 7.4, at the owner's asking, because its deliverable is the one to show; it is also the project with 104 threads, so the first screen holds the hundred the headline names. They are as different as work gets, on purpose. Each is a separate hive mind, so a thread only ever names threads of its own project, and the home project is a project of its own.

The open project is one frame holding the app's two places, with nothing drawn around either. Discussions is one sentence and one block. The sentence is the thread that is open, at the size of a statement: its own name, then what it is doing, with the threads it names (`[Annual meeting] Holding its slides for [Q3 investor letter]`). The block is every thread the project holds, a capsule each, thirteen to a row, so a project is always whole rows: eight rows for 104 threads, seven for 91, six for 78, five for 65, four for 52, three for 39. The capsules are all one size and carry no words. Their tone says where a thread stands: done, a tone step further from the ground while it works, Signal when it waits for you, the inverse tone when it is the open one, and the secondary text tone (`--mut`) when the open sentence names it. The names in the sentence wear the same tones, so the eye joins a name to its capsule. That pair is the claim, drawn: one thread knows about another. Beside Inbox the block stands at the foot of its panel and grows upward, so a smaller project is a lower block and the sentence never moves. Inbox is only what waits for your yes: two asks, each with the one answer it needs. The red count, the red capsules and the asks are always the same number.

It is not a diagram: every capsule is a thread with a name. Point at one, touch it or reach it with the keyboard, and its name stands over it as the small capsule a thread's name is everywhere on the page (plain CSS, the name is in the page). Eight threads of each project have a sentence, and each of those capsules is a radio button whose label is the whole capsule, so a thread is opened with a press, with the arrow keys, and without script. The script adds the rest: it lights the threads the open sentence names (without it only the first sentence's are lit, written into the page), takes turns (see Motion), and keeps the picture one height.

### An ask you can answer, a deliverable you can open (Round 7.3)
The hive's resting state is as quiet as Round 7.2 left it. What changed is that its Inbox is real. Each ask carries two capsules: its one answer in the inverse tone ("Go live", "Approve", "Pay", "Send", "Confirm", "Book") and, quiet beside it, the deliverable that comes with it ("Release notes", "Letter and numbers", "3 routes"). Both are pictures of buttons until the script makes them buttons, as chips are everywhere else on the page, so nothing on the first screen is a control that does nothing.

**Answering.** Press the answer and the ask becomes a notice: it lies flat on the picture with a tick and says what happened ("Release 4.2 is live"), the red count goes down by one, the thread's capsule and its name in every sentence stop being red, and the few threads it matters to say so, one after another, in the same sentence the hive always speaks in. Never every thread: three. Going live tells the help center and the thread that watches for outages; paying hands the invoice from Payments to Accounting; approving a letter releases the slides that were waiting for it. Each of those threads has a second sentence for the occasion, shown in place of its first, and takes the working tone. Each stays lit while the next one speaks, so when the last has spoken the three it reached are all in sight; a thread or a project chosen by hand puts that away. The card is kept as tall as the taller of its two states, so an answer moves nothing on the page, and on a phone, where Inbox lies under Discussions, the sentence is brought back into sight if the press was made with it scrolled away. With both asks answered the count is gone, "Nothing waits for you" stands in its place, and no red is left in the picture, which is the product's promise in one frame. The one capsule left on a notice, "Undo", takes the answer back.

**Opening.** The second capsule opens the deliverable as a sheet over the page (a `dialog`: the keyboard stays in it, Escape or a press outside closes it, and the focus returns to where it was). Its bar names the file, and two files are two capsules; its body is the file on paper, by the Paper Rule; its foot has where the file stands and the same answer the ask has, so it can be answered from inside. There are five kinds of file. A page (a letter, an invoice, a contract, a menu, release notes, a report, with a drawn figure where the work has one). An email, with who it goes to and what it is called over the message. A key visual in three routes on a paper mount, drawn in the brand's own neutrals and chosen with three capsules that name them: one line ("Stay out longer.") carried by a picture (the low sun, cut by the water it sets into), by type (the hour it sets on the longest day, as large as the sheet takes) and by the product (the can, with the same sun on it). Three pieces of a shop as its own page will show them. And a spreadsheet that works: every cell is a field, a cell that starts with `=` is worked out (numbers, cells, `+ - * /`, brackets, and SUM, AVERAGE, MIN, MAX and ROUND over cells or a range), the bar over the grid shows what a cell really holds, Enter and the arrows move along a column, and Escape first takes back what was being typed and only then closes the sheet. An empty cell counts as nothing, "$1,200" is a number, and a cell that leads back to itself says #ERR instead of looping. No figure is cut short at any width; on the narrowest phones it is the names that give way. What a sheet's cells feed follows them at once: change a valuation and the investor letter beside it changes its figures; change a quantity and the ask says the new amount to pay.

A file's own art takes none of the page's red: Signal is for what waits for you, and a campaign's key visual does not.

### The phone's own composition (Round 7.4)
Most people meet the page on a phone, and until this round the phone had the desktop's page poured into one column: its first screen was a headline, a form and six buttons, with the picture a screen further down. From 600px up nothing of this section applies, and that page is pixel for pixel the one that was approved.

**The first screen.** The two lines, the sentence (its opening line at 20px, the rest at the text size, 16px, so it holds three lines), the six projects and the picture, in that order. "A hundred threads." is set as wide as the measure at every width (`calc((100vw - 2 * margin) / 8.65)`: the line is 8.47 ems wide in Instrument Sans and 8.59 in the widest face that could stand in for it). At 390 by 664, a phone with its browser's bars showing, every thread of the open project is in sight; at 390 by 844 so is the first ask with its two answers. The first step (the email field, its send and the link to share) follows the picture, and the bar's Download capsule stands in for it until then. In the page the first step still comes before the picture, as on a desktop; only its place on the screen changes, and where a browser can (`reading-flow`) the keyboard follows what is seen.

**The picture.** The six projects are one row pushed sideways, out to the screen's edges, and the script keeps the chosen one in the middle. The sentence is sized to the picture's width (`5.587cqw`, 20px at 390), so it breaks the same way on every phone; every sentence of every project, before and after an answer, is written to fit two lines there, so the threads stand right under it and nothing moves as the lines change. A capsule is 12px tall. An ask's two answers share the card's width and are 46px tall. The picture keeps the height of its tallest project, as everywhere; a smaller project's room is left between its threads and Inbox, so Inbox and its answers keep their place under the thumb whichever project is open.

**A finger on the threads.** A capsule is too small to aim at with a thumb, so on a touch the threads answer wherever the touch lands: the nearest thread grows half again and says its name well above the fingertip, a finger drawn across reads one after another, and lifted on a thread that has a sentence it opens that sentence. A swipe up or down over them still moves the page and shows nothing (`touch-action: pan-y`). Because nothing on a phone can be pointed at, the picture says this once by itself: before the first turn, five threads beside the open one say their names in turn and the open one says its own last. A finger that only moves the page over the picture does not end the turn-taking; a press does.

**A deliverable** is a sheet from the foot of the screen, as wide as the screen, with the page's first lines still in sight over it and a small bar at its head. Pulled down by its head it follows the finger: let go past a third of its height, or with a flick, and it goes, otherwise it comes back. It leaves downwards however it is closed, and it keeps clear of the bar a phone draws at the foot of its screen (the page is laid out to the screen's edges, `viewport-fit=cover`, and the one pair of margins is never less than what a phone held sideways takes at its ends). While a cell of a spreadsheet is typed in, the sheet stands on the keyboard (`visualViewport`), and a cell that holds a figure asks for the number pad. The key visual is recomposed square there, the shape a campaign is first seen in on a phone.

**What was tried and left out.** The eight texts of Just text it as one row pushed along with a thumb: it took two screens off the page, but a tile cut by the screen's edge reads as clipped, with its words against the edge, and the page's own rule is against that. They stay one under another. The six projects are the one row on the page that is pushed sideways, because there the row is what leaves the first screen to the picture, and it moves by itself as the projects take their turns.

### The dial (signature)
One pill divided into five kinds of work, in the order people let go of them: routine tasks, creative visuals, going live, emails and posts, spending money. From 1200px it lies across the page as one wide capsule; narrower than that it stands upright, one kind to a row. The red is the dose taken. It is one layer the size of the pill, moved by the setting: it covers the kinds that run on their own and comes a fifth further in with each kind you let go of, from the first kind's end. With everything waiting, the pill is neutral from end to end, and with everything let go it is all red. Words that lie on the red are Ink. There is no key above the pill: the sentence above it says the setting, and each kind says its own state. The handle on the seam is a capsule with two arrowheads that point the way it moves, inside a 44px target. Drag it, tap a kind of work, or use the arrow keys, and the sentence directly above the pill says the setting in plain words ("At this setting, routine tasks run on their own."). It opens at the setting every other picture on the page is drawn at: routine tasks run, and visuals, going live, messages and money wait. Underneath it is a range input, so it works with a keyboard and a screen reader, and without script it is a still picture of that setting.

### The file bench (signature)
The deliverables picture: the discussion that made three files on one side, and one of them open on the other, as the app shows a deliverable. The open file has a bar (its name, the revision in view, its state as a word, the count of its notes), one row for a revision the agents propose while it is open ("Rev 13 is proposed", with "Compare"), the sheet itself on paper with its column letters and row numbers, then what waits to be sent (a note by its number, an edit by its cell's address, the old value struck out before the new) and the one capsule row that sends all of it ("2 notes, 1 cell edit ready", "Send"). One note is typed and one was said aloud, drawn as the Inbox picture draws a voice note. The two files that are not open are each shown as the file itself, cropped, on paper: the top of a document and the top of a slide. It is the November books of the outcomes table, opened: the two receipts that did not match are its first two rows, and the $240 printer invoice is the one the dial pays. Nothing in it is red: none of it waits in Inbox.

### The catalog
The integrations picture: the app's own catalog under its own head ("All integrations"), with 26 of the 80+ as capsules in four kinds (everyday, documents, business, engineering), then one quiet line for the rest. Each is named the way people name it: a service by its brand, a job by its plain name ("Email", "Calendar", "PDFs", "Bookkeeping", "Web Browser"), never by a protocol or a program. No logos: none are ours to show. Five are connected, the ones the page's own jobs run on (the airline's email, the dinner in the calendar, the bug report in Slack, the shop's own numbers, the code the release is made of). Beside the catalog, two lines in the full text colour: where the sign-in is kept, behind a lock, and that Pill is fully extensible with your own plugins (anyone can build one, or ask Pill to), behind a tick. The tool no catalog has is built on the spot: that exchange is the fifth cell under the hood.

### The outcome table
One sentence at the top, as a chat bubble, then what came of it: six rows of when, what happens and which AI did it. A plan is not one line of steps: two rows share a time where two threads ran at once ("At the same time"), and one row in each plan is work nobody asked for, done because another thread's work called for it (the help center and the release notes, the prices on the pricing page, the review deck, the dinner moved for a late flight). In three plans the sentence is yours. In the sale's it is Pill's own suggestion, on the incoming side and at most 34em wide, with where it came from under it. Four tabs choose the outcome, one for each kind of visitor. Beside the picture (from 1000px) they read as an index. Above it, under 1000px, they are a grid of tiles that could pass for more content, so each carries the mark of a choice: a ring at its foot, filled on the one that is shown, drawn as the radio button each tile is. The row that waits for you carries the red count. From 600px the three columns stand under a header row ("When", "What happens", "Done by"). On a phone each row puts the time and the name on one line with the step under them, and the header keeps "When" and "Done by" over those two ends.

### Text tiles
Eight tiles in the assistant section. Each starts with a strip of two lines, what the exchange is about and the app it was sent from, and the exchange sits under it, read from the top. Two strips are red, and their second line says why: "It texts you first" and "Waits for your yes". A label always comes before the thing it names.

### The download field (signature)
The last section is the one field in the inverse colours. A sentence with a blank, "Download Pill 1.0 for", and two capsules that fill it: macOS and Linux. Under it, one line says what you need (a Mac or Linux computer and your own AI account) and one that it is free and open source. Beside them, two cells for the App Store and Google Play, each marked "Coming soon". The field ends with what happens after the download, three counted cells: "Install it", "Sign in", "Ask". On a phone the sentence reads "Pill 1.0 runs on a Mac or Linux computer." and under it are the email field, the red "Email me the link" capsule and "Copy link".

### The share card
`assets/og.png`, 1200 by 630, on Ink: the lockup, the page's first heading in its two lines ("One mind. A hundred threads."), one line under it in Paper 3 ("Every project is its own hive mind."), at 36px so it is still read at the 500px a feed shows the card at, and, at the top of the far side, a hundred threads: ten rows of ten small capsules in Ink 3, two of them in Signal, the two that reach you. It is a picture, drawn once in a browser from `ops/og/card.html`, which takes the brand kit's own on-dark lockup file, unchanged, and the site's typeface: serve the repository root, open that page at 1200 by 630 and capture it as a PNG into `src/landing/static/assets/og.png`. If the heading or that line changes on the page, the card is drawn again.

## Do's and Don'ts

### Do:
- **Do** show the product doing something a visitor recognises: an ask in plain words, what happened, and what came back.
- **Do** show that threads know about each other with the thread capsule: where a line of work depends on another thread, that thread is named in it, and its name is in sight beside it.
- **Do** keep every picture of threads inside one project. A project is its own hive mind: a thread never names a thread of another project, and nothing personal is put in a work project. Personal life is a project of its own, or the assistant's.
- **Do** keep the first screen quiet: two lines, one sentence at a time, one block of capsules, and what waits for you. A hundred of anything may be in sight only if ninety-nine of them say nothing until they are asked.
- **Do** let the first screen be used. An ask answers, a deliverable opens, a spreadsheet adds up. But only on a press: at rest nothing of it shows.
- **Do** keep red for what reaches the person, on a capsule, with Ink text.
- **Do** separate surfaces by one tone step.
- **Do** keep every headline to two lines at every width, and every heading in sentence case.
- **Do** line controls up with the start edge of the heading above them.
- **Do** write "Pill" for the product in prose (house style since 11 December 2026). `pill.dev` stays for the drawn logo, the domain, addresses and `support@pill.dev`, always in lowercase, and the command is `pill`.
- **Do** give every moving thing a still state for people who ask for reduced motion, and every scripted thing a whole state without script. A sentence that tells you to use a control needs a second wording for when the control is a still picture. Since Round 5 the page has no such sentence: the dial's paragraph is one wording, with script and without.

### Don't:
- **Don't** use shadows, gradients, glass, blurs, 1px outlined boxes or thin rules.
- **Don't** use red as text, as a background wash, as a status dot, or on anything that does not wait for the person. The dial's fill is the one exception (the One Dose Rule).
- **Don't** put white text on red.
- **Don't** use monospace outside code, small uppercase tracked labels, a label above a headline, or numbered section markers.
- **Don't** draw abstract diagrams of the product. If a picture needs a caption to be understood, replace the picture. Threads working together are never arrows between boxes: they are the app's own panels side by side, with the times in their heads.
- **Don't** tell one story in every picture. Until Round 6 one small shop's four jobs ran through seven sections, and the product read as a tool for that shop. The first screen has six projects of its own (a booking app, a fund, a summer campaign, a sleep study, a ceramics shop, a wedding), the comparison is a rebrand, and the three panels are a price change, a client proposal and a feature.
- **Don't** lead with how many agents there are. The claim is one mind in every thread; "agents" is for the letter and for what is under the hood.
- **Don't** use developer terms in the top half of the page, or the words "pre-1.0", "build from source" or "web app" anywhere.
- **Don't** open with the slogan. The first heading says what the product is; "Take the pill." heads the dial, where a visitor can do it, with "Let go of control." as the first words under it, and "Now take the pill." closes the page.
- **Don't** mix vocabularies. It is "go live" (not ship), "AI" (not AI model), "brand guide" (not brand kit), "the company that runs it" (not provider), "ChatGPT" (not GPT), and "Inbox" for the place things wait (not "the app", and not "Needs you", its name until Round 6). Inbox holds "asks" (what waits for your yes) and "notices" (what is finished). A file that comes back is a "deliverable", a tool that is built in is an "integration", a mark pinned on a file is a "note" (not a comment), and your mail is "your email" (never "your inbox": Inbox is a place in Pill).
- **Don't** name a tool by its protocol or its program. It is "Email", "Calendar", "PDFs", "Bookkeeping", "Web Browser"; a service people know keeps its brand ("Slack", "GitHub", "Stripe", "Notion").
- **Don't** invent customers, quotes, logos or numbers about the business.
