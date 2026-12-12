# Product

<!-- impeccable:product-schema 1 -->

Written from the Round 3 brief (board thread 2691, 2026-12-10), the owner's feedback on Round 2, the brand kit (`pill-dev-brand/MARKETING.md`, `BRAND.md`, `DESIGN.md`), the project wiki page `product-philosophy` and the live `/privacy/` text. No live interview was run; lines marked (inferred) are my reading.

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

pill.dev is one shared AI hive mind that runs your projects and your life. You ask in plain words; many agents do the work at once; only the decisions that are yours come back, in one inbox. The page must make that click for all four visitors and get them to download version 1.0.

## Positioning

Not ten chat tabs to babysit, not a boss bot that everything queues behind, not a bot per department. One hive mind with one memory. Two places for you (Discussions and Needs you) and a dial for how much reaches you.

## Operating Context

Read once, top to bottom, in dark or light mode. Round 1 mixed pitch and demo; Round 2 was "very beautiful, but it's not clear": five pages, developer vocabulary, abstract graphics. Round 3 is one page whose pictures show what was asked, what the product is doing, and what comes back.

## Capabilities and Constraints

- Presented as the main release, version 1.0, for macOS and Linux. Windows is not offered in 1.0.
- iPhone and Android apps are "Coming soon" on the App Store and Google Play.
- Self-hosted and open source (MIT). One sign-in account or API key per AI provider.
- The software has no telemetry, analytics or crash reporting; the desktop app's daily update check is disclosed in `/privacy/`. Requests to AI providers go from the user's machine to the providers they set up, so copy never says "nothing leaves your computer".
- The site has no forms, no cookies and no third-party requests. In this preview every Download action points at `#download`.

## Brand Commitments

- Always lowercase `pill.dev`. Lockup, wordmark and Glossy Buddy used as supplied (no blush, 12° lean, the only glossy thing).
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
- Every picture shows the ask, the work and what comes back.
- One hive mind, no managers.
- You choose how much reaches you.
- Yours to run: on your own machines, open source, no tracking.

## Accessibility & Inclusion

WCAG 2.2 AA: 4.5:1 text contrast, visible focus, full keyboard use, `prefers-reduced-motion` honoured, nothing hidden when scripts fail. Native controls with real names.
