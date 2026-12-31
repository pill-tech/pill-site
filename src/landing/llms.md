# Pill

> What if all your agents operated as a singular hive mind? Pill is a free, open-source AI workspace for macOS and Linux. In each project, your agents share one memory and work in parallel: what one learns, the others can use. Decisions and finished work come back to Inbox. It comes with {{count}} built-in integrations, from Google Workspace to GitHub. Free and open source under the MIT License.

Pill is made by Pill Technologies OÜ, Tallinn, Estonia. The website is pill.dev. Every statement below is taken from the pages it links to.

## What Pill is

- One mind, a hundred threads: every project is its own hive mind, and inside a project you talk to that mind in as many threads as you like, at the same time. It is not one crowded chat that every job waits its turn in, and not ten separate chats that know nothing of each other.
- Each project has its own memory, wiki and board. A software product, a fund, a studio’s campaign, a research study, an online shop or a wedding can each run as a separate project, side by side. Open projects can request handoffs. Sealed compartments block sharing across their boundary. Inbox brings your Asks and Notices together.
- Inside a project, every thread knows what the others are doing. Threads share the project’s memory, its wiki and what every thread is doing right now, so what changes in one thread reaches the rest without you carrying it.
- Stale work catches itself: when a decision changes in one thread, the threads that depend on it update their own work to match.
- Parallel work folds together: when two pieces of work finish minutes apart, the thread that needs both waits, so they go out as one release, or one email, and not two.
- One ask goes all the way: Pill can build, test, update what would be out of date, write the release notes and draft the announcement. You can have another model review the work. Asks arrive whenever agents need a decision, access or approval. Notices bring finished work.
- You ask in plain words and approve results. You do not need to know how to code.
- Pill has no managers: inside a project, every agent sees what every thread is doing, shares the same memory and can ask another directly.

## How it works

- You live in two places. In Discussions you ask, steer and check in: open five or a hundred in a project, they are all that project’s mind, so each one knows what the rest are doing. Inbox holds asks and notices: an ask is a decision, an approval or a sign-off that waits for your yes, and a notice brings you what is finished, such as a deliverable, a report or an update.
- It hands back real files, which Pill calls deliverables: spreadsheets (.xlsx), documents (.docx), slide decks (.pptx), PDFs, pictures, audio, video, 3D models, data tables and code. Each opens in Pill on your own computer, beside its discussion or full screen.
- You work on a deliverable together with the agents: change a number or a sentence directly, pin a note on a cell, a slide, a paragraph or a picture, or say it out loud, and send it all back at once. Agents never write over your changes: they propose a revision, and you compare the two. The finished deliverable arrives in your Inbox as a notice.
- Set your project’s rules for what needs approval. Routine work can continue while decisions wait in Inbox. Integration access and payment cards have settings of their own.
- Just text it: alongside your projects, a personal assistant lives in iMessage, WhatsApp or Telegram. It handles your own life in a space of its own, separate from every project, and can text you about urgent project updates. Choose which contacts it can answer and which replies wait as drafts in Inbox.
- Bring the AI you already pay for: sign in with a Claude, ChatGPT or Gemini subscription, or add an API key. It also works with Muse, OpenCode and Pi. One is enough to start. Choose a model, harness (the agent CLI that runs it) and effort for each role. You can have another model review the work.
- Add machines and sandboxes: each computer or cloud sandbox you connect runs more threads at once, each in its own project’s mind.
- Use our built-in tools, or build your own: {{count}} integrations are built in. {{open}} of them need no sign-in. Setup varies by tool. Some need a browser extension or local permission. Others use sign-in or a key. The catalog includes Email, Calendar, Slack, WhatsApp, iMessage, Flighty, Web Browser, Uber, WHOOP, Google Workspace, Notion, PDFs, Shopify, Xero, HubSpot, Zoho CRM, Bookkeeping, GitHub, GitLab, Figma, Cloudflare, AWS, Google Cloud, Vercel and Docker.
- You can add several accounts for one tool, such as work and personal, and choose which project may use which.
- If a tool is missing, ask Pill to build and test the plugin. Approve it on its integration page, then choose which projects can use it.
- Pill is fully extensible with your own plugins: anyone can build one, or ask Pill to.
- Built-in computer use: agents can see and drive the browsers and desktop apps on your connected machines. The first time on a machine, Pill asks in your Inbox for the permissions it needs, and shows you where to turn them on.
- Teach it once with Playbooks and Wikis: tell Pill in a Discussion how you want the work done. Agents keep the agreed steps in a Playbook and update the project wiki as decisions change. Every thread in the project works from both automatically.

## Privacy and architecture

- It runs on your computer, not ours. Your Hub stores project history and encrypted credentials. Your chosen providers receive the context you send them. Device traffic through pill.link is end-to-end encrypted. If you or an agent creates a temporary download link, the relay can read that file in transit over HTTPS.
- A request to an AI goes straight from your computer to the company that runs it, never through us.
- Your sign-ins stay sealed on your computer.
- When an agent needs an API key or a password, it asks you in a sealed card in your Inbox. The secret never appears in a chat, and it stays locked on your computer.
- The Pill apps contain no client-side telemetry, analytics or crash reporting. For updates and runtime components, Pill contacts releases.pill.dev: the Hub checks for updates at startup and about every 6 hours on the stable track, the desktop app checks at launch and about hourly, retrying every five minutes after a failed check, with a User-Agent that identifies the desktop release (`pill-desktop/<version>`) without an account or device ID, a node with Isolated VM enabled downloads the signed Isolated VM guest image once when none is installed (served without being counted), and when you add cloud sandboxes, the Hub downloads pill-node from releases.pill.dev if a sandbox lacks it. Optional Pill services (the pill.link relay, push notifications and the QuickBooks Online sign-in broker at oauth.pill.dev) run only if you turn them on. See the [Privacy policy](https://pill.dev/privacy/) and [Security policy](https://github.com/pill-tech/pill/blob/main/SECURITY.md) for full network details.
- The pill.dev website sets no cookies and runs no third-party analytics, advertising or tracking scripts. Visits are counted in aggregate by pill.dev itself.

## Platforms, price and license

- Version 1.0 runs on macOS and Linux. Windows is not supported yet.
- The iPhone and iPad app is on the [App Store](https://pill.dev/dl/ios). The Android app is on [Google Play](https://pill.dev/dl/android), [Xiaomi GetApps](https://global.app.mi.com/details?id=dev.pill.app) and vivo V-Appstore, and available from [fdroid.pill.dev](https://fdroid.pill.dev/), through F-Droid or as an APK. The phone app is a companion: it pairs with the Hub on your Mac or Linux computer, where the work runs, so install Pill there first. You can also text Pill from iMessage, WhatsApp or Telegram.
- Pill is free and open source under the MIT License. You pay your providers for any paid AI, tools or cloud machines you choose.
- What you need: a Mac or Linux computer and one supported AI account or API key. For example, you can sign in with Claude, ChatGPT or Gemini.

## Key links

- [Home](https://pill.dev/): what Pill is, how it works, and the download
- [Download](https://pill.dev/#download): Pill for macOS and Linux
- [iPhone and iPad app](https://pill.dev/dl/ios): Pill on the App Store
- [Android app (Google Play)](https://pill.dev/dl/android): Pill on Google Play
- [Android app (F-Droid and APK)](https://fdroid.pill.dev/): Pill's F-Droid repository and direct APK
- [简体中文](https://pill.dev/zh/): what Pill is, how it works, and the download, in Simplified Chinese
- [繁體中文](https://pill.dev/zh-tw/): the same in Traditional Chinese
- [Local-first AI workspace](https://pill.dev/use-cases/local-first-ai-workspace/): what your Hub stores, what AI providers receive, how agents share project memory, and how projects stay separate and when they can share work
- [Compare desktop AI agents](https://pill.dev/compare/desktop-agents/): how Pill compares with Claude Desktop, Claude Code, Cursor (now Grok Build) and Goose across shared memory, AI models, MCP integrations, approvals, licensing and telemetry
- [Compare self-hosted AI workspaces](https://pill.dev/compare/self-hosted-ai-workspaces/): how Pill compares with OpenClaw, AnythingLLM and LibreChat across shared memory, AI models, MCP integrations, approvals, storage and telemetry
- [Architecture](https://pill.dev/architecture/): how the hub, nodes, gateway and sync split state from execution, how libkrun Isolated VMs keep credentials out, how releases are signed on hardware YubiKeys, and the measurements behind the design
- [Privacy policy](https://pill.dev/privacy/): what Pill Technologies OÜ collects, why, and your rights
- [Terms of use and EULA](https://pill.dev/terms/): the terms for using Pill and pill.dev, and the End-User License Agreement
- [Support](https://pill.dev/support/): Discord, email, GitHub issues, docs, and pairing the mobile app with your Hub
- [Integrations](https://pill.dev/integrations/): all {{count}} built-in integrations, each with its setup, what Pill can reach and where the data goes
- [QuickBooks Online](https://pill.dev/integrations/quickbooks/): how sign-in works, what Pill can reach, and where the data goes
- [Disconnect QuickBooks Online](https://pill.dev/integrations/quickbooks/disconnect/): from Pill or from QuickBooks
- [Connect or reconnect QuickBooks Online](https://pill.dev/integrations/quickbooks/reconnect/): QuickBooks Online documentation for existing connections. New connections are unavailable on standard Pill hubs.
- [GitHub organization](https://github.com/pill-tech): public Pill repositories (pill, pill-router, pill-link, home-sandbox, pill-dia-mcp, pill-site, homebrew-tap)
- [Source code on GitHub](https://github.com/pill-tech/pill): public open-source Pill repository (MIT License)
- [Docs](https://github.com/pill-tech/pill/tree/main/pill/docs)
- [Security policy](https://github.com/pill-tech/pill/blob/main/SECURITY.md)
- [MIT License](https://github.com/pill-tech/pill/blob/main/LICENSE)
- [Discord](https://pill.dev/discord): official Pill community server
- [Press kit](https://pill.dev/press-kit): logos, app icon, product shots and a fact sheet, as a zip
- Contact: support@pill.dev, security@pill.dev, [@pilldotdev on X](https://x.com/pilldotdev)

## Integrations

The {{count}} built-in integrations, by category: {{cli}} command-line (CLI) tools, {{localMcp}} local Model Context Protocol (MCP) servers and {{hostedMcp}} hosted MCP integrations. CLI tools and local MCP servers run on your own machines; hosted MCP integrations connect straight from your Hub to each service’s MCP server. Each page says how to connect it, what to ask with it, what Pill can reach and where the data goes.

<!--INTEGRATIONS-->

## Questions

<!--FAQ-->
