# Product

<!-- impeccable:product-schema 1 -->

Written from the Round 3 design brief (2026-12-10), feedback on Round 2, the pill.dev brand and marketing guidelines, the product philosophy and the live `/privacy/` text. No live interview was run; lines marked (inferred) are my reading. Round 6 (2026-12-13) brought it up to date: Inbox with its asks and notices, built-in integrations, and deliverables. Round 7 (2026-12-15) moved the page onto what the product is really for: one mind you talk to in as many threads as you like, at once. Round 7.1 (the same day) scoped that mind to a project: every project is its own hive mind, and the first screen shows six of them. Round 7.2 quieted that first screen, which the owner found "far too cluttered and noisy": the hundred threads are still in sight, without words on them, and one sentence is read at a time. Round 7.3 made that screen usable, at the owner's asking: an ask can be answered, and the threads it matters to say so; a deliverable opens, and where it is a spreadsheet it works. Round 7.4 gave the phone its own composition, because most people meet the page there: its first screen is the two lines and the picture, a thumb drawn across the threads reads their names, a deliverable is a sheet from the foot of the screen, and Growth Fund II is the first project.

## Platform

web

## Stack

Static HTML, CSS and vanilla JS, built by a small Node script (`ops/build-flagship.mjs`, from `src/landing/`). No framework, no packages, no third-party requests. Ships under the live site's CSP (`script-src 'self'`).

## Users

Four kinds of visitor, all arriving cold from a link, on a laptop or a phone. Each must understand the product within seconds:

- A technical founder or engineer who is tired of scheduling work between AI coding tools.
- A marketer or brand lead who wants campaigns, visuals and posts made from what actually shipped.
- An accountant, finance or operations person who wants receipts, statements and invoices reconciled privately.
- Someone who wants a personal assistant for life and work, reachable by text.

Most are not developers. They know chat assistants; they do not know agent tooling vocabulary. (inferred)

## Product Purpose

Pill gives every project its own hive mind. Inside a project you talk to that mind in as many threads as you like, at the same time. Every thread shares the project's live mind, so each knows what the others are doing: they plan around each other, put their own work right when something changes in another thread, and carry a job through to the end without being prompted for each step. Only the decisions that are yours come back, in that project's Inbox, beside the finished work. Separate projects stay separate, and a personal assistant stands beside them in the user's messaging apps, in a space of its own. The page must make that click for all four visitors and get them to download version 1.0.

## Positioning

Not one crowded chat that every job waits its turn in (a boss bot over other bots is the same queue), and not ten chat tabs that know nothing of each other (a bot per department is the same silo). One mind in every thread of a project: its threads share the same memory, the same wiki and what every thread is doing right now, so what changes in one reaches the rest without the user carrying it. And not one brain for everything: a project's mind holds that project and nothing else. Two places for you (Discussions and Inbox) and a dial for how much reaches you. Inbox holds asks (what waits for your yes) and notices (what is finished).

## Operating Context

Read once, top to bottom, in dark or light mode. Round 1 mixed pitch and demo; Round 2 was "very beautiful, but it's not clear": five pages, developer vocabulary, abstract graphics. Round 3 is one page whose pictures show what was asked, what the product is doing, and what comes back.

## Capabilities and Constraints

- Presented as the main release, version 1.0, for macOS and Linux. Windows is not offered in 1.0.
- iPhone and Android apps are "Coming soon" on the App Store and Google Play.
- Self-hosted and open source (MIT). One sign-in account or API key per AI provider.
- Projects are separate hive minds, each with its own memory, wiki, files, Inbox and dial setting. A personal assistant (iMessage, WhatsApp or Telegram) handles personal life in a scope of its own and brings the user what is urgent in a project.
- Threads of a project know about each other. A thread sees what the others are doing, waits for work that belongs with its own so the two go out together, puts its own files right when a decision changes in another thread, and carries a job through checks, release notes, documents and drafts without being asked for each step. Each computer or cloud sandbox the user connects runs more threads at once.
- 80+ integrations are built in and connected with a click and a sign-in, named the way people name them (Email, Calendar, PDFs, Bookkeeping, Web Browser, and services by their brand). Several accounts per tool; which project may use which is the user's choice. Sign-ins stay sealed on the user's computer. A tool that is not built in is built on request, and Pill is fully extensible with the user's own plugins: anyone can build one, or ask Pill to.
- Work comes back as deliverables: real files (spreadsheets, documents, slide decks, PDFs, pictures, audio, video, 3D models, data tables, code) that open in the app on the user's computer, beside a discussion or full screen. The user changes a file directly or pins typed or spoken notes on a cell, a slide, a paragraph or a picture, and sends them back in one batch. An agent never writes over a file the user has open: it proposes a revision, and the two are compared. A finished deliverable arrives in Inbox as a notice.
- The software has no telemetry, analytics or crash reporting; the desktop app's update check (every 6 hours) is disclosed in `/privacy/`. Requests to AI providers go from the user's machine to the providers they set up, so copy never says "nothing leaves your computer".
- The site sets no cookies and makes no third-party requests. Its one form sends an email address to the site itself (`POST /a/send-link`) so a phone can mail itself the download link; the two downloads are `/dl/mac` and `/dl/linux`.

## Brand Commitments

- "Pill" (capital P) for the product in prose, since 11 December 2026; `pill.dev` in lowercase for the drawn logo, the domain, addresses and email. Lockup, wordmark and Glossy Buddy used as supplied (no blush, 12° lean, the only glossy thing).
- Instrument Sans for text, JetBrains Mono for code only.
- Dark and light mode (never "Ink" or "Paper" in copy), flat surfaces, full-pill controls, 12px panels.
- Signal red is restrained and means one thing: it reaches you. Text on it is dark; never red text on a light ground.
- Voice: plain, exact, sentence case. No hype words, no exclamation marks, no mid-dots, no invented customers, quotes or numbers.

## Evidence on Hand

- The product's own interface, rebuilt as HTML fragments with sample content.
- The brand kit and the product philosophy.
- No customers, quotes, press or benchmarks. None may be invented.

## Product Principles

- Say what it is in everyday words first; technical depth comes lower on the page.
- Every picture shows the ask, the work and what comes back. What comes back is the real file.
- One mind for each project, in every thread of it, and no managers. The claim is never how many agents there are.
- Examples come from the principle, not from one story: each picture of threads working together is a different kind of work (a booking app, a fund, a summer campaign, a sleep study, a ceramics shop, a wedding, a rebrand, a price change, a client proposal). Each stays inside one project: a personal errand is never put in a work project's mind.
- You choose how much reaches you.
- Yours to run: on your own machines, open source, no tracking.

## Accessibility & Inclusion

WCAG 2.2 AA: 4.5:1 text contrast, visible focus, full keyboard use, `prefers-reduced-motion` honoured, nothing hidden when scripts fail. Native controls with real names.
