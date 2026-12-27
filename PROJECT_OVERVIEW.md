# LLM Atlas — Project Overview

> **An exhaustive technical reference for the LLM Atlas codebase.**
> Companion to `README.md`. Where the README describes *what the product claims to do*, this document describes *how the code is actually organized, what every seam is, and which parts are real vs. seeded demo data*.
>
> First written from a full read of the repository at commit `289049d` ("Initial commit: LLM Atlas Ultimate").
>
> **Corrected on 2026-11-21, after the agent-platform rebuild.** Chat, Code and Ask Atlas now run on one engine, `lib/agent-core/`. These sections were rewritten against the current source: §1, §3, §4 (the `lib/` part), §9, §10, §11, the stores and flags in §13, browser storage in §14, §17, the affected rows of §18, and the glossary. The rest (routes, the API reference, the router, the catalog, design and configuration) still describes the initial commit and has **not** been re-checked line by line; counts there may be stale. For the engine itself, see [`docs/agent-core.md`](docs/agent-core.md).

---

## Table of contents

1. [What this is](#1-what-this-is)
2. [Quick start](#2-quick-start)
3. [Architecture at a glance](#3-architecture-at-a-glance)
4. [Directory map](#4-directory-map)
5. [Routing & pages](#5-routing--pages)
6. [API reference](#6-api-reference)
7. [The Atlas Router](#7-the-atlas-router)
8. [Model catalog](#8-model-catalog)
9. [The agent core](#9-the-agent-core)
10. [Atlas Code — browser coding workspace](#10-atlas-code--browser-coding-workspace)
11. [Atlas Chat](#11-atlas-chat)
12. [The other modules](#12-the-other-modules)
13. [State management](#13-state-management)
14. [Data & persistence](#14-data--persistence)
15. [Design system & UI conventions](#15-design-system--ui-conventions)
16. [Configuration](#16-configuration)
17. [Testing](#17-testing)
18. [Reality check — gaps, risks & demo data](#18-reality-check--gaps-risks--demo-data)
19. [Glossary](#19-glossary)

---

## 1. What this is

**LLM Atlas** is a self-hostable Next.js 15 application that puts the entire LLM lifecycle — learn, research, compare, cost, and build — behind one workspace, one model catalog, and one OpenAI-compatible inference gateway.

It is built in a design language the README calls **"Cartographic Intelligence"**: dark-first, a cyan→violet accent gradient, an interactive Canvas constellation hero, and disciplined Framer Motion with `prefers-reduced-motion` fallbacks throughout.

### Headline numbers

| Metric | Count | Source of truth |
|---|---|---|
| Product modules | 16 | `lib/modules.ts` (14 `live`, 2 `soon`) |
| Page routes | 27 | `page.tsx` files under `app/` |
| API endpoints | 32 | `app/api/**/route.ts` |
| Catalog models | 97 | `lib/catalog/models.ts` |
| Model brands | 20 | derived from `provider` field |
| Route providers | 5 | `lib/catalog/providers.ts` |
| Benchmark suites | 8 | `lib/catalog/benchmarks.ts` |
| Postgres tables | 13 | `supabase/migrations/` (9 + 4) |
| Zustand stores | 19 | `lib/store/*-store.ts` |
| Feature flags | 7 | `lib/flags.ts` (`atlasDock` on, the rest off) |
| Tests | 5,046 passing, 40 skipped (2026-11-21) | `lib/**/*.test.ts` (node) + `components/**/*.test.tsx` (jsdom) |

### How the pieces fit

A user lands on a marketing page (`app/(marketing)/`), then enters a workspace shell (`app/(workspace)/`) whose sidebar, top bar, and ⌘K palette are all generated from a single module registry (`lib/modules.ts`). Every workspace page is a thin server component that mounts one `"use client"` root from `components/<module>/`. Those client roots never talk to providers directly — they stream through `app/api/v1/` route handlers, which are the only code allowed to touch the server-only **Atlas Router** (`lib/router/`). The Router resolves a catalog model id to a concrete provider + upstream model id, decides whether the operator's key or the user's BYOK key pays for it, and normalizes five different providers into one typed event stream.

Beside that spine sits the **agent core** (`lib/agent-core/`): one tool-use loop, one approval gate and one message vocabulary (ordered `parts`). Chat (`lib/chat/session/`), Code (`lib/code/engine/`) and the Ask Atlas dock and voice mode (`lib/agent/ask-turn.ts`) all run their turns on it. It is plain TypeScript with injected ports, tested under node. Code runs projects in WebContainer (real Node), Pyodide (Python), or a real folder on disk through the local runner (`runner/atlas-runner.mjs`).

Storage is local-first. Chat history lives in the `atlas-chat` IndexedDB database, attachments in `atlas-agent`, and Code projects, files, checkpoints and sessions in `atlas-code`. Supabase is an optional second driver for chat and playground.

---

## 2. Quick start

```bash
npm install
```

```bash
cp .env.example .env.local
```

```bash
npm run dev
```

The app runs at `http://localhost:3000` with **zero configuration** — the catalog, leaderboard, cost engine, playground UI, and every static module work without any key. To enable live inference, set **one** of these in `.env.local` and restart:

```bash
NVIDIA_API_KEY=...                      # build.nvidia.com — serves the free open catalog
OPENROUTER_API_KEY=...                  # openrouter.ai/keys
LOCAL_BASE_URL=http://localhost:11434/v1  # Ollama / vLLM / llama.cpp
```

Closed/frontier models are **BYOK by default** — each user pastes their own OpenRouter key in the app's Vault, and it never touches the server's disk or logs.

### npm scripts

| Script | Command | Notes |
|---|---|---|
| `dev` | `next dev` | Port 3000 |
| `dev:preview` | `set NEXT_DIST_DIR=.next-preview&& next dev -p 3105` | Second dev server with its own build dir. **Windows-only `set` syntax** — see §18 |
| `build` | `next build` | Type errors fail the build; lint does not |
| `start` | `next start` | Production server |
| `lint` | `next lint` | Run separately from build |
| `typecheck` | `tsc --noEmit` | |
| `test` | `vitest run` | 114 cases, Node environment |
| `test:watch` | `vitest` | |
| `verify` | `npm run typecheck && npm run test` | The pre-commit gate |

### Claude Code launch configs

`.claude/launch.json` defines two dev servers — `atlas` (port 3000) and `atlas-alt` (port 3105). This is the only Claude Code integration in the repo: there is no `CLAUDE.md`, no `.claude/agents/`, no `.claude/skills/`, and no `settings.json`.

---

## 3. Architecture at a glance

```mermaid
graph TD
    subgraph Surfaces["SURFACES — app/"]
        M["(marketing)<br/>landing page"]
        W["(workspace)<br/>17 module routes"]
    end

    subgraph API["API v1 — app/api/v1/"]
        RC["router/chat<br/>SSE inference"]
        CMP["compare<br/>fan-out + synthesis"]
        SRCH["search"]
        KT["keys/test"]
        CE["cost/estimate"]
        MOD["models"]
        PRV["providers"]
        PER["persistence"]
    end

    subgraph Domain["DOMAIN — lib/"]
        CAT["catalog/<br/>97 models, 8 benchmarks"]
        RTR["router/<br/>server-only gateway"]
        ENG["agent-core/<br/>one agent loop"]
        CODE["code/<br/>workspace + agent"]
        CHAT["chat/<br/>message DAG"]
        COST["cost/<br/>pure functions"]
        EVAL["eval/ + bench/"]
    end

    subgraph Substrate["SUBSTRATE"]
        P1["NVIDIA NIM"]
        P2["OpenRouter"]
        P3["Google AI"]
        P4["Groq"]
        P5["Local OpenAI-compat"]
        WC["WebContainer<br/>Node 20"]
        PY["Pyodide<br/>Python"]
        SB["Supabase<br/>Postgres + pgvector"]
        LS["localStorage"]
    end

    M --> W
    W --> API
    RC --> RTR
    CMP --> RTR
    CE --> COST
    MOD --> CAT
    PRV --> RTR
    RTR --> CAT
    RTR --> P1 & P2 & P3 & P4 & P5
    W --> ENG
    ENG --> CODE
    CODE --> WC & PY
    CHAT --> SB & LS
    CODE --> SB & LS
```

### The three cross-cutting seams

1. **`lib/router/` is server-only.** It reads `process.env` for operator keys and is imported exclusively by `app/api/v1/*/route.ts`. Nothing in `components/` can reach a provider directly. The browser's counterpart is `lib/sse-client.ts`, a 60-line `postSSE()` async generator.

2. **`lib/agent-core/` is the engine↔app boundary.** `runAgentLoop(messages, deps, emit)` takes everything that touches the world as `deps` (the model stream, the tool runner, budget and trimming hooks), and every surface wraps its tool runner in `withGate`, which fixes the order deny → pre-hook → ask → run → post-hook. No React, no store, no `fetch`, so the whole engine is testable under `environment: "node"`. See [`docs/agent-core.md`](docs/agent-core.md).

3. **The dual-driver repo pattern.** `lib/chat/repo.ts` and `lib/playground/repo.ts` each export an interface, a local driver, a Supabase driver, and a selector keyed on `isSupabaseConfigured()`. Callers never know which is active. Code is local-only (`lib/code/project/repo.ts`, IndexedDB).

---

## 4. Directory map

```
D:\claude\Llm Atlas Ultimate\
├── app/                          # Next.js App Router — 30 files
│   ├── layout.tsx                # Root: 3 Google fonts → CSS vars, metadata, viewport, <Providers>
│   ├── globals.css               # 345 lines — Tailwind layers + design tokens (light & dark)
│   ├── (marketing)/              # Public landing — layout + page, composes 8 landing sections
│   ├── (workspace)/              # App shell — sidebar + topbar + 17 module routes
│   └── api/v1/                   # 8 route handlers, all runtime = "nodejs"
│
├── components/                   # 83 .tsx files, ~17,600 lines — nearly all "use client"
│   ├── ui/                       # 19 hand-written shadcn-style primitives on Radix + cva
│   ├── shell/                    # sidebar, topbar, model-switcher, mobile-nav, page-transition
│   ├── landing/                  # 11 marketing sections incl. the Canvas constellation
│   ├── motion/                   # Reveal, CountUp, Magnetic — reduced-motion aware
│   ├── brand/                    # AtlasMark logo SVG, generative ModuleGlyph
│   ├── chat/ code/ compare/ …    # one dir per module, each with a <module>-client.tsx root
│   ├── providers.tsx             # next-themes + Radix TooltipProvider — the only global provider
│   ├── command-palette.tsx       # ⌘K, cmdk, two-page state machine
│   ├── shortcuts.tsx             # global keybindings + shared ARIA live region
│   └── markdown.tsx              # react-markdown + GFM + KaTeX + Mermaid + highlight.js
│
├── lib/                          # 83 .ts files — all domain logic
│   ├── catalog/                  # models.ts (91 KB, 97 models), benchmarks, providers, selectors
│   ├── router/                   # index.ts (server-only gateway) + sse.ts
│   ├── agent-core/               # THE agent loop, gate, part types, snapshots, text-protocol tools
│   ├── agent/                    # Ask Atlas turn (dock + voice), surface context, dock errors
│   ├── engine/                   # verify, debug, changeset, orchestrator roles, security, templates
│   ├── code/                     # project storage, tools, engine (turn, permissions, review), env/local-runner
│   ├── chat/                     # message DAG, session/ (prepare, run, tools), repo, attachments, memory
│   ├── playground/               # config types, repo, cURL/TS/Python code generators
│   ├── cost/engine.ts            # pure cost functions — API, self-host TCO, break-even
│   ├── eval/graders.ts           # shared grading implementation
│   ├── bench/suites.ts           # 3 eval suites, 7 cases
│   ├── store/                    # 11 Zustand stores
│   ├── supabase/                 # lazy browser client, server client, row types
│   ├── hooks/                    # useMediaQuery, useProviders, useUserKeyHeaders, useSpeech
│   ├── flow/ learn/ news/        # static data modules for Flow, Learn, News
│   ├── modules.ts                # THE module registry — drives all navigation
│   ├── flags.ts                  # 7 feature-flag definitions
│   ├── sse-client.ts             # postSSE() + SSEHttpError
│   ├── diff.ts                   # LCS line diff, shared by 3 consumers
│   ├── motion.ts                 # framer-motion easing/spring/variant tokens
│   ├── atlas-events.ts           # app-wide event bus + ARIA announce()
│   └── utils.ts                  # cn(), formatters, clamp, hash01
│
├── runner/atlas-runner.mjs       # the local runner: a Node CLI for work on a real folder (with programs.mjs, preview.mjs, chrome.mjs)
├── docs/                         # agent-core.md, auth-setup.md, repo-setup.md
├── supabase/migrations/          # 0001_init.sql (9 tables), 0002_depth_v2.sql (4 tables)
├── .claude/launch.json           # two dev-server configs
├── next.config.mjs               # distDir override, COOP/COEP headers scoped to /code
├── tailwind.config.ts            # CSS-variable token system, 9 keyframes
├── vitest.config.ts              # two projects: lib (node) and components (jsdom)
└── .env.example                  # 18 documented env vars
```

---

## 5. Routing & pages

### The uniform pattern

Every workspace route follows the same shape:

```tsx
// app/(workspace)/<module>/page.tsx  — server component
export const metadata: Metadata = { title: "…", description: "…" };

export default function Page() {
  return <ModuleClient />;   // the single "use client" root
}
```

The server page's entire job is to export `metadata` and mount one client root from `components/<module>/<module>-client.tsx`. Routes that accept URL state use the Next 15 **async `searchParams: Promise<…>`** signature and `await` it before passing typed props down.

### All 18 routes

| Route | File | Type | `searchParams` | Client root | Title |
|---|---|---|---|---|---|
| `/` | `app/(marketing)/page.tsx` | Server | — | 8 landing sections | *(root default)* |
| `/chat` | `app/(workspace)/chat/page.tsx` | Server → client | `?model=` → `initialModelId` | `ChatClient` | Chat |
| `/code` | `app/(workspace)/code/page.tsx` | Server → client | — | `CodeClient` | Atlas Code |
| `/flow` | `app/(workspace)/flow/page.tsx` | Server → client | — | `FlowClient` | Atlas Flow |
| `/playground` | `app/(workspace)/playground/page.tsx` | Server → client | `?prompt=` → `initialPrompt` | `PlaygroundClient` | Atlas Playground |
| `/compare` | `app/(workspace)/compare/page.tsx` | Server → client | `?models=a,b,c` split/trim | `CompareClient` | Compare |
| `/bench` | `app/(workspace)/bench/page.tsx` | Server → client | — | `BenchClient` | Atlas Bench |
| `/leaderboard` | `app/(workspace)/leaderboard/page.tsx` | Server → client | `?access=free\|byok` | `LeaderboardClient` | Leaderboard |
| `/cost` | `app/(workspace)/cost/page.tsx` | Server → client | `?model=` → `initialModelId` | `CostClient` | Cost |
| `/news` | `app/(workspace)/news/page.tsx` | Server → client | `getNewsSnapshot()` | `NewsClient` | Atlas News |
| `/router` | `app/(workspace)/router/page.tsx` | Server → client | — | `RouterClient` | Atlas Router |
| `/hub` | `app/(workspace)/hub/page.tsx` | Server → client | — | `HubClient` | Atlas Hub |
| `/learn` | `app/(workspace)/learn/page.tsx` | Server → client | — | `LearnClient` | Atlas Learn |
| `/prompt` | `app/(workspace)/prompt/page.tsx` | Server → client | — | `PromptClient` | Atlas Prompt |
| `/vault` | `app/(workspace)/vault/page.tsx` | Server → client | — | `VaultClient` | Atlas Vault |
| `/datasets` | `app/(workspace)/datasets/page.tsx` | **Fully server** | — | `ModulePlaceholder` | Atlas Datasets |
| `/notebooks` | `app/(workspace)/notebooks/page.tsx` | **Fully server** | — | `ModulePlaceholder` | Atlas Notebooks |
| `/docs` | `app/(workspace)/docs/page.tsx` | **Fully server** | — | inline JSX (3 cards) | Docs & Help |

`/datasets` and `/notebooks` are the two modules marked `status: "soon"` in `lib/modules.ts`, which is exactly why they render the server-safe `ModulePlaceholder` instead of a client root. `/docs` is the one workspace page with real inline JSX and is deliberately a placeholder pointing at a future `apps/docs`.

### Layouts

| File | Role |
|---|---|
| `app/layout.tsx` | Root. Loads Inter → `--font-sans`, Space Grotesk → `--font-display`, JetBrains Mono → `--font-mono`. Sets `metadataBase`, a title template (`%s · LLM Atlas`), OpenGraph, Twitter card, and dual `themeColor` viewport queries (`#0A0B0F` / `#F8F9FC`). `suppressHydrationWarning` on both `<html>` and `<body>` because `next-themes` mutates classes pre-hydration. |
| `app/(marketing)/layout.tsx` | `<LandingNav />` + `<main>` + `<Footer />` |
| `app/(workspace)/layout.tsx` | `<Sidebar />` alongside `<Topbar />` + `<main class="flex-1 pb-24 lg:pb-0">` wrapping children in `<PageTransition>`, then four layout-level overlays that persist across navigation: `MobileTabBar`, `MobileDrawer`, `CommandPalette`, `Shortcuts`. The `pb-24 lg:pb-0` reserves space for the mobile tab bar. |

### What is *not* present

There is **no `middleware.ts`** anywhere in the repo, **no server actions** (`grep -r "use server"` returns zero hits), **no dynamic segments, catch-alls, parallel routes, or intercepting routes**, and **no `error.tsx` / `loading.tsx` / `not-found.tsx` / `global-error.tsx` / `template.tsx`** in any of the 18 pages. All loading and error UI lives inside the client roots. There is also no `sitemap.ts`, `robots.ts`, `manifest.ts`, or `opengraph-image` file convention, and no `generateMetadata()` — every page's metadata is static.

---

## 6. API reference

All 8 endpoints live under `app/api/v1/` and export `runtime = "nodejs"`.

### Authentication model

**There is no session auth, no bearer token, and no middleware on any endpoint.** The only credential is an optional per-request header:

```
x-openrouter-key: sk-or-v1-…
```

This is the user's own OpenRouter key (BYOK). It is read from the header, passed into `resolveRoute()`/`streamChatEvents()` as `UserKeys`, forwarded upstream, and — per explicit comments in every handler — never logged, persisted, or echoed. Operator keys live in `process.env` and are read only inside `lib/router/index.ts` and `lib/supabase/server.ts`.

### Endpoint summary

| Method | Path | `dynamic` | Response | In-repo consumers |
|---|---|---|---|---|
| POST | `/api/v1/router/chat` | force-dynamic | SSE | chat, playground, bench, learn, router, code agent |
| POST | `/api/v1/compare` | force-dynamic | SSE | compare |
| POST | `/api/v1/search` | force-dynamic | JSON | chat |
| POST | `/api/v1/keys/test` | force-dynamic | JSON | vault |
| GET | `/api/v1/providers` | force-dynamic | JSON | `useProviders()` hook |
| GET | `/api/v1/persistence` | force-dynamic | JSON | **none** |
| GET | `/api/v1/models` | — | JSON | **none** (public/SDK surface) |
| POST | `/api/v1/cost/estimate` | — | JSON | **none** (public/SDK surface) |

---

### `POST /api/v1/router/chat`

**`app/api/v1/router/chat/route.ts` — the core inference endpoint.** Every streaming feature in the app funnels through it.

**Request body**

```ts
{
  modelId: string;                  // required — a catalog model id
  messages: ChatMessage[];          // required
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens?: number;
  stop?: string[];
  seed?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  reasoningEffort?: "low" | "medium" | "high";
  responseFormat?: { type: "text" } | { type: "json_object" }
                 | { type: "json_schema"; json_schema: Record<string, unknown> };
  tools?: ToolDef[];
  toolChoice?: "auto" | "none" | "required" | { type: "function"; function: { name: string } };
}
```

**Design note — pre-flight routing.** `resolveRoute()` runs *synchronously before the stream opens*, so a routing failure returns a clean JSON error with a real HTTP status rather than a half-open SSE stream:

| Failure | HTTP | `code` |
|---|---|---|
| Malformed JSON | 400 | — |
| Missing `modelId` / non-array `messages` | 400 | — |
| Unknown model | 404 | `model_not_found` |
| Model has no routable provider | 422 | `no_route` |
| Closed model, no user key, `OPERATOR_SERVE_PAID` unset | **402** | `key_required` |
| Free model, no operator key configured | **503** | `no_provider_configured` |

**SSE event protocol** (headers: `text/event-stream`, `no-cache, no-transform`, `X-Accel-Buffering: no`)

| Event | Payload | Meaning |
|---|---|---|
| `meta` | `{ provider }` | Emitted first, optimistically, from the pre-flight resolve |
| `delta` | `{ text }` | Visible content token. **Named `delta`, not `token`,** for back-compat with existing clients |
| `reasoning` | `{ text }` | Chain-of-thought token (from `reasoning_content` or `reasoning`) |
| `tool_call` | `{ id, name, arguments }` | Flushed once fully accumulated |
| `usage` | `{ promptTokens, completionTokens, totalTokens }` | |
| `done` | `{ finishReason }` | |
| `meta` *(again)* | `{ provider }` | **Correction.** A free model can fail over to a backup provider mid-stream (first choice 429/5xx); the optimistic first `meta` is superseded |
| `error` | `{ message, code }` | Mid-stream failures emit this rather than tearing down the connection; `code` defaults to `upstream_error` |

`controller.close()` runs in a `finally` block, and `req.signal` is threaded into the router so client aborts propagate upstream.

---

### `POST /api/v1/compare`

**`app/api/v1/compare/route.ts` — multi-model fan-out plus synthesis.** The largest route handler at 142 lines.

**Request body**

```ts
{ query: string; modelIds: string[]; temperature?: number; synthesisModelId?: string }
```

Returns `400` on malformed JSON, empty `query`, or an empty `modelIds` array.

**Phase 1 — concurrent fan-out.** A `Promise.all` over `modelIds` streams every model at the same time, each emitting into the shared SSE channel tagged with its `id`. The system prompt is fixed (`"Answer the user's question clearly and concisely. Be direct."`) and temperature defaults to `0.6`. Unknown ids and per-model failures emit `model_error` carrying the `RouterError` code — so a mixed fan-out of free and BYOK-only models is legal, and closed models without a key surface `key_required` in their own column instead of failing the whole request.

**Phase 2 — synthesis.** Answers with non-empty text are collected. If at least one survives, the synthesizer is chosen as: the caller's `synthesisModelId` if it resolves in the catalog, else `pickSynthesizer()` — a helper that walks `modelIds` in order and returns the first one `resolveRoute()` accepts, falling back to `modelIds[0]`. The prompt builds a corpus of `### <model name>\n<answer>` blocks and **mandates an exact markdown skeleton**:

```
## Synthesis
<a single best merged answer, 2-5 sentences>

## Agreements
- <points most/all models agree on>

## Divergences
- <points where models disagree or differ in emphasis>
```

It runs at `temperature: 0.3` under a *"careful synthesis agent… Never invent facts"* system prompt. The client (`components/compare/compare-client.tsx`) parses those exact headings back out with a regex section splitter, falling back to raw text if the model didn't comply.

**Nine event types:** `model_start` · `model_meta` · `model_delta` · `model_done` · `model_error` · `synthesis_start` · `synthesis_delta` · `synthesis_done` · `synthesis_error`. Always terminates with `{ type: "done" }`.

---

### `POST /api/v1/search`

**`app/api/v1/search/route.ts` — keyless web search** backing chat citations.

Body: `{ query: string; count?: number }` — `count` clamped to `[1, 8]`, default 5. Scrapes `https://html.duckduckgo.com/html/` with a form-encoded `q`, a spoofed desktop Chrome `User-Agent`, and `AbortSignal.timeout(9000)`. Parsing is **regex-based over the returned HTML**: `a.result__a` for href + title, `a.result__snippet` for snippets, zipped positionally. A `realUrl()` helper unwraps DuckDuckGo's `/l/?uddg=<encoded>` redirect wrapper; a `decode()` helper strips tags, un-escapes 7 HTML entities, and collapses whitespace. Ad links matching `duckduckgo.com/y.js` are filtered out.

Response: `{ sources: Array<{ title, url, snippet }> }`.

**Failure policy is total and deliberate.** A non-200, a timeout, a network error, or a DuckDuckGo markup change all degrade to `{ sources: [] }`. Only malformed request JSON returns a 400. The design note in the file is explicit: *never fail the chat over search*.

---

### `POST /api/v1/keys/test`

**`app/api/v1/keys/test/route.ts` — BYOK key validation** for the Vault.

Reads and trims `x-openrouter-key`; missing → `400 { ok: false, error: "No key provided" }`. Calls `GET {OPENROUTER_BASE_URL || default}/key` with `Authorization: Bearer <key>`, `cache: "no-store"`, and `AbortSignal.timeout(12_000)`.

**Status mapping is intentional:**

| Upstream | This endpoint returns |
|---|---|
| Unreachable / transport failure | HTTP **502** |
| `401` / `403` | HTTP **200** with `{ ok: false, error: "Key was rejected by OpenRouter" }` |
| Other non-OK | HTTP **200** with `{ ok: false, error: "OpenRouter responded <status>" }` |
| OK | HTTP 200 with the sanitized projection below |

Only a transport failure is a real error status — a rejected key is a normal, renderable outcome. Success returns a **sanitized projection, never the raw key**: `{ ok: true, label, usage, limit, limitRemaining, isFreeTier, rateLimit }`, mapped from OpenRouter's snake_case fields with defensive defaults (`label ?? "OpenRouter key"`, `usage` coerced to `0` unless numeric).

---

### `GET /api/v1/providers`

Reports operator configuration **without ever exposing keys**. Calls `configuredProviderIds()`.

```ts
{
  any: boolean,          // ≥1 provider configured
  freeReady: boolean,    // nvidia OR openrouter OR local configured
  servePaid: boolean,    // OPERATOR_SERVE_PAID === "true" AND openrouter configured
  configured: ProviderId[],
  providers: Array<{ id, name, configured }>   // all 5, flagged
}
```

Consumed by `lib/hooks/use-providers.ts`, which feeds `components/provider-banner.tsx` (the amber "connect a provider" callout shown by Chat, Compare, Playground, Bench, and Learn when `!loading && !any`).

---

### `GET /api/v1/models`

Catalog read API, driven purely by query params applied as successive filters:

| Param | Effect |
|---|---|
| `license` | Exact match on `open` / `proprietary` |
| `access` | `free` / `byok`, via `modelAccess(m)` |
| `minContext` | Numeric `contextWindow >= n` |
| `caps` | Comma-separated. Recognizes `vision`, `reasoning`, `tools`. Unrecognized values are ignored |

Returns `{ count, models }`. Self-described in a comment as backing docs/SDK examples; no in-repo client calls it.

---

### `POST /api/v1/cost/estimate`

Body is entirely optional — malformed JSON silently falls back to defaults:

```ts
{ workload?: Partial<Workload>; modelIds?: string[] }
```

Merges `{ ...DEFAULT_WORKLOAD, ...body.workload }`. The model set is the given `modelIds` mapped through `getModelById` and filtered, else all `MODELS` excluding `status === "upcoming"`. Computes `apiMonthlyCost(model, workload)` and returns `{ workload, results }` where results are `{ id, name, provider, license, cost }` **sorted ascending by `cost.total`**. No in-repo client calls it.

---

### `GET /api/v1/persistence`

The smallest handler at 9 lines. Returns `{ configured: isSupabaseServerConfigured() }` — a pure feature-flag probe with no secrets. No in-repo client calls it; browser code reads `lib/supabase/client.ts` directly.

---

## 7. The Atlas Router

**`lib/router/index.ts`** (456 lines, server-only) is a unified, OpenAI-compatible inference gateway. Five providers share one adapter.

### Providers

| `ProviderId` | Default base URL | Key env | Notes |
|---|---|---|---|
| `nvidia` | `https://integrate.api.nvidia.com/v1` | `NVIDIA_API_KEY` | Nemotron + broad open catalog; the recommended operator key |
| `openrouter` | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` | The only provider that accepts a **user** BYOK key |
| `google` | `https://generativelanguage.googleapis.com/v1beta/openai` | `GOOGLE_API_KEY` | Gemini + Gemma |
| `groq` | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` | LPU-speed Llama / Qwen / GPT-OSS |
| `local` | `http://localhost:11434/v1` | `LOCAL_API_KEY` *(optional)* | Ollama / vLLM / llama.cpp |

Base URLs are resolved dynamically as `process.env[`${id.toUpperCase()}_BASE_URL`] || meta.defaultBaseUrl`, so `NVIDIA_BASE_URL`, `OPENROUTER_BASE_URL`, `GOOGLE_BASE_URL`, `GROQ_BASE_URL`, and `LOCAL_BASE_URL` are all honored.

Two provider-specific behaviors in `getProviderRuntime()`:
- **`local` is "configured" only when `LOCAL_BASE_URL` is explicitly set** — it is the one provider whose availability is signalled by a URL rather than a key.
- **OpenRouter adds attribution headers** — `HTTP-Referer` from `OPENROUTER_SITE_URL` (default `https://llmatlas.xyz`) and `X-Title` from `OPENROUTER_SITE_NAME` (default `LLM Atlas`).

### `resolveRoute()` — the access decision

```mermaid
graph TD
    A["resolveRoute(modelId, userKeys)"] --> B{"model in catalog?"}
    B -->|no| E1["RouterError model_not_found · 404"]
    B -->|yes| C{"routes.length > 0?"}
    C -->|no| E2["RouterError no_route · 422"]
    C -->|yes| D{"modelAccess(model)"}

    D -->|byok| F{"user supplied<br/>OpenRouter key?"}
    F -->|yes| G["Route via user's key"]
    F -->|no| H{"OPERATOR_SERVE_PAID<br/>=== 'true'?"}
    H -->|yes| I["Route via operator key"]
    H -->|no| E3["RouterError key_required · 402"]

    D -->|free| J["First operator-configured<br/>route in model.routes"]
    J -->|found| K["Route via operator key"]
    J -->|none| E4["RouterError no_provider_configured · 503"]
```

The governing rule, stated in a source comment: *the operator key must never silently pay for frontier models.* `OPERATOR_SERVE_PAID` is the deliberate single-operator escape hatch, checked as the exact string `"true"`.

### `RouterError` codes

| Code | Status | When |
|---|---|---|
| `model_not_found` | 404 | id not in catalog |
| `no_route` | 422 | model has no routable provider (or no OpenRouter route for a BYOK model) |
| `key_required` | 402 | closed model, no user key, operator-serve-paid off |
| `no_provider_configured` | 503 | free model, zero operator providers configured |
| `upstream_error` | *(upstream status)* | all candidate providers failed |

### `streamChatEvents()` — the typed event generator

An `AsyncGenerator<RouterEvent>` yielding `token` · `reasoning` · `tool_call` · `usage` · `done` · `provider`.

- **Candidate list.** For **free** models, every additional configured route becomes a fallback candidate. BYOK models get exactly one candidate — there is nothing to fail over to.
- **Fallback is narrow by design.** The loop retries the next candidate **only on `429` or `5xx`**. Any other status (400, 401, 403) breaks immediately, because those would fail identically everywhere.
- **A `provider` event is emitted only when a fallback actually served the request** — the API layer turns it into a corrective second `meta` frame.
- **Reasoning is a separate stream.** `delta.reasoning_content ?? delta.reasoning` becomes `reasoning` events. DeepSeek R1/V4, o-series, and gpt-oss models stream visible text there.
- **Tool calls arrive as indexed fragments** accumulated in a `toolAcc` map and flushed once at `[DONE]` (or at stream end if the provider never sends `[DONE]`).
- **Partial JSON across chunk boundaries is swallowed** — the parse is wrapped in a bare `try/catch` since the remainder arrives on the next read.

### Provider parameter quirks

```ts
const UNSUPPORTED_PARAMS: Partial<Record<ProviderId, readonly string[]>> = {
  groq:   ["top_k"],
  google: ["top_k", "seed", "frequency_penalty", "presence_penalty"],
};
```

These params are deleted from the request body for those providers — a comment notes the 400s were verified live.

### Companion exports

| Export | Purpose |
|---|---|
| `streamChat(params)` | Back-compat wrapper yielding plain text. **If a reasoning model emits no content at all, it flushes the buffered reasoning at the end** so the model never appears silent |
| `completeChat(params)` | Collect a full non-streamed string |
| `routeProviderFor(modelId, userKeys?)` | UI helper — which provider *would* serve this right now |
| `configuredProviderIds()` / `isAnyProviderConfigured()` | Operator status |

### Client side

**`lib/router/sse.ts`** — `sse(event)` formats one JSON SSE frame; `SSE_HEADERS` is the shared header object.

**`lib/sse-client.ts`** (`"use client"`) — `postSSE<T>(url, body, signal?, extraHeaders?)` POSTs JSON and yields parsed event objects. Throws `SSEHttpError` (carrying `status` and `code`) on any non-2xx. Every caller in the app checks `code === "key_required" || status === 402` and opens the global key modal.

---

## 8. Model catalog

**`lib/catalog/`** is the single source of truth for models, pricing, benchmarks, and providers. `models.ts` alone is 91 KB — the largest file in the repository.

### `CatalogModel`

```ts
interface CatalogModel {
  id: string;                    // stable Atlas id, e.g. "deepseek-v4-pro"
  name: string;
  provider: string;              // brand, e.g. "DeepSeek" (NOT the route provider)
  family: string;
  license: "open" | "proprietary";
  access?: "free" | "byok";      // omitted ⇒ derived from license
  trending?: boolean;
  status: "ga" | "preview" | "upcoming" | "deprecated";
  releaseDate: string;
  addedAt?: string;
  contextWindow: number;
  maxOutput: number;
  modalities: ("text" | "vision" | "audio")[];
  capabilities: { toolUse: boolean; structuredOutput: boolean;
                  reasoning: boolean; caching: boolean };
  pricing: { inputPerM: number; outputPerM: number;
             cachedInputPerM?: number; effectiveFrom: string };
  benchmarks: { key: string; score: number; source: string;
                sourceUrl?: string; measuredAt: string }[];
  routes: { provider: ProviderId; model: string }[];   // real upstream model ids
  latencyMs?: number; throughputTps?: number; rating?: number;
  blurb: string;
  tags?: string[];
}
```

Two fields carry the design philosophy. **`benchmarks[].source` + `measuredAt`** make every number attributable — the README frames this as "transparency over authority" and notes the values are illustrative aggregates of public sources. **`routes[]`** maps one Atlas id to concrete upstream model ids across providers, which is what makes free-model failover possible.

### 97 models across 20 brands

| Brand | n | Brand | n | Brand | n | Brand | n |
|---|---|---|---|---|---|---|---|
| OpenAI | 18 | Mistral | 6 | xAI | 2 | StepFun | 1 |
| Google | 12 | DeepSeek | 6 | Perplexity | 2 | Databricks | 1 |
| Alibaba | 10 | NVIDIA | 5 | MiniMax | 2 | Cohere | 1 |
| Meta | 9 | Zhipu AI | 4 | Microsoft | 2 | AI21 | 1 |
| Anthropic | 8 | Moonshot AI | 3 | Groq | 2 | Amazon | 2 |

The file is sectioned by brand with a final `Upcoming` block, and its header notes the catalog was "refreshed 2026-06-30".

### Benchmarks — `lib/catalog/benchmarks.ts`

| Key | Label |
|---|---|
| `mmlu` | MMLU |
| `gpqa` | GPQA Diamond |
| `humaneval` | HumanEval |
| `swebench` | SWE-bench Verified |
| `math` | MATH |
| `aime` | AIME 2024 |
| `mmmu` | MMMU |
| `arena` | Arena Elo (max 1500) |

### Selectors — `lib/catalog/index.ts`

| Function | Behavior |
|---|---|
| `getModelById(id)` | Lookup |
| `modelAccess(m)` | Explicit `access`, else `open ⇒ free` / `proprietary ⇒ byok` |
| `isFree(m)` | `modelAccess(m) === "free"` |
| `routableModels()` / `freeModels()` / `byokModels()` | Filtered views |
| `trendingModels()` / `newModels(days = 60)` | Hub rails |
| `brandProviders()` | Distinct brands |
| `blendedPrice(m)` | `(input × 3 + output) / 4` — a 3:1 in:out assumption |
| `intelligenceIndex(m)` | Mean of mmlu/gpqa/humaneval/math; falls back to normalized Arena Elo |
| `catalogStats()` | Landing proof-strip figures. **`modelsTracked` is hard-coded to `195`** — see §18 |
| `providersForModel(m)` | Route providers for a model |

---

## 9. The agent core

**`lib/agent-core/`** is the one tool-use loop every surface runs on. The full reference, including where to make a change so it reaches every surface, is [`docs/agent-core.md`](docs/agent-core.md). In short:

| File | What it is |
|---|---|
| `loop.ts` | `runAgentLoop`: stream → run the tools asked for → stream again. Ordered parts, parallel batches of concurrency-safe calls, mid-run steering, continuation after a length cut, capability fallback, a final tool-less round when a cap is hit, and no execution of half-written calls |
| `gate.ts` | `withGate`: deny → pre-hook → ask → run → post-hook. A surface that cannot ask fails closed |
| `types.ts` | `MessagePart` (text, thinking, tool, image), `AgentEvent` (deltas), `AgentToolResult` |
| `snapshots.ts` | `snapshotEvents`: running totals ("the answer so far") for callers that repaint whole values |
| `protocol/text-tools.ts` | Tool calls carried in the prompt for routes without reliable native function calling; applied by the router |

The surfaces on top:

| Surface | Turn | Gate rules |
|---|---|---|
| Chat | `lib/chat/session/run-turn.ts` (+ `prepare-turn`, `tool-runner`, `repair-turn`) | `lib/tools/policy.ts`; connector tools via `lib/mcp/bridge.ts` |
| Code | `lib/code/engine/turn.ts`: loop → verify → fix (twice at most) → optional review on a second model | `lib/code/engine/permissions.ts`: modes `ask` / `acceptEdits` / `plan` / `auto`, per-tool rules, `bash(<prefix>:*)` rules |
| Ask Atlas, voice | `lib/agent/ask-turn.ts`: graph retrieval, Atlas tools, the `lib/orchestra/run.ts` fan-out | Write and spend tools ask (`needsApproval`) |

### What is left of `lib/engine/`

The closed-loop task machine (intake → clarify → plan → execute ⇄ verify → deliver), its `TaskPorts` seam and its flags were deleted in the rebuild. Code's verification moved into its turn. The modules that remain are libraries the turn uses:

| Module | What it does |
|---|---|
| `verify.ts` | `detectChecks` reads the project's own `package.json` scripts into a ladder (typecheck → lint → unit → build), rejects npm's placeholder test script, and falls back to `npx tsc --noEmit` or `node test.js`; `runChecks` returns `Verdict`s with a capped evidence tail |
| `debug.ts` | Stack-trace parsing (V8, vitest/jest, Python), workspace frames first, and the fix protocol sent after a failed check |
| `changeset.ts` | LCS hunk splitting and position-based per-hunk revert |
| `orchestrator.ts` | Built-in sub-agent roles and `.atlas/agents/*.md` parsing |
| `security.ts` | The 11-rule secret scanner that gates file writes |
| `templates.ts` | Slash-command templates |
| `context.ts`, `trace.ts`, `types.ts` | Token estimation and the shared `Verdict` / `Todo` types |

---

## 10. Atlas Code — browser coding workspace

**`lib/code/` + `components/code/`.** `/code` is a project picker, and `/code/[projectId]` is the workspace: file tree, editor tabs (Monaco), a terminal (xterm), a preview, a Changes view, and the agent panel.

### Cross-origin isolation — the `/code` coupling

WebContainer needs `SharedArrayBuffer`, which needs cross-origin isolation, which needs COOP + COEP. `next.config.mjs` sets them **only for `/code/:path*`**: `require-corp` applied globally would block every cross-origin subresource that lacks CORP/CORS across the app. Headers apply on a full document load only. Links into `/code` use `AppLink`, which does a document navigation, and `useCrossOriginIsolationReload()` in `code-client.tsx` reloads once as a backstop. A browser that cannot isolate falls back to the in-memory workspace. Previews render in a plain iframe with `allow="cross-origin-isolated"`.

### Projects and storage — `lib/code/project/`

Projects live in the `atlas-code` IndexedDB database (stores `projects`, `files`, `checkpoints`, `sessions`). `persist.ts` writes every change through and reconciles with the workspace after each command, so a reload brings the project back. Starters: Node, Static, React + Vite, Python, Empty (`templates.ts`). Import from a zip, a folder or a GitHub repository (through `/api/v1/github`); export as a zip (`transfer.ts`, fflate).

A **local folder** project stores no files in the browser at all: the disk is the source of truth, and the pairing token stays in the tab's sessionStorage.

### Three workspaces — `lib/code/workspace.ts`, `lib/code/env/local-runner.ts`

All three implement `Workspace` (files, `exec`, `spawn`, `openShell`, ports):

| Workspace | When | What you get |
|---|---|---|
| WebContainer | the page is cross-origin isolated | Real Node 20 + `jsh`, a persistent shell, dev-server ports for the preview |
| In-memory | fallback | Files only; commands explain why they cannot run |
| Local runner | a folder connected through `node runner/atlas-runner.mjs --root <folder>` | Your real disk, your shell, server-side search (ripgrep when present), git, your own servers in the Browser pane, and a Chrome window Atlas can use. The terminals are real ones where `@lydell/node-pty` is installed, and work line by line where it is not |

The runner binds 127.0.0.1 only and requires a pairing token, an allowed origin and a matching Host header. It confines every path to the folder by real path, refuses writes inside `.git`, and runs git from a fixed list of commands without a shell. `--read-only` and `--no-exec` restrict it further. `SECURITY.md` has the threat model.

### Tools — `lib/code/tools/`

`list_files`, `read_file` (line ranges, numbered), `write_file`, `edit_file` (unique match), `multi_edit`, `delete_file`, `glob`, `grep`, `bash` (with `run_in_background`, `bash_output`, `kill_shell`), `run_python` (two-way file sync), and `git` on a local folder. The engine adds `todo_write`, `task` (sub-agents), `ask_user` and `exit_plan_mode`, and `engine/external.ts` adds chat's web search, web fetch, skills and MCP connector tools. File writes are secret-scanned.

### The turn — `lib/code/engine/turn.ts`

`runCodeTurn` runs the agent loop, then runs the project's checks. On a failure it sends the failures back for at most two more attempts. It can then run a reviewer, which gets a real diff and can use a different model. The result is a `TurnReport` with an explicit verification state, including "unverified" when there are no checks. Each user turn saves a checkpoint (a partial one for local folders), and **rewind** restores the code, the conversation, or both.

### Permissions — `lib/code/engine/permissions.ts`

Modes `ask` / `acceptEdits` / `plan` / `auto`, per-tool allow/ask/deny, and command rules such as `bash(npm test:*)`, which "Always allow" adds for that kind of command only. Reading git never asks, changing it follows the mode, and `git push` always asks. Pre-hooks (for example blocking `rm -rf`) and post-hooks come from settings.

### The UI — `components/code/`

`projects-client.tsx` (picker), `code-client.tsx` (workspace shell), `file-tree.tsx` (context menus, inline rename), `editor-tabs.tsx` + `editor.tsx`, `bottom-panel.tsx` (terminal, Problems fed by verification, output), `xterm-terminal.tsx`, `changes-view.tsx` (Monaco diff, per-hunk revert), `preview-pane.tsx` (port picker), `connect-folder.tsx` (runner pairing), and `agent/` (panel, header with the mode switcher and context meter, timeline, composer).

---

## 11. Atlas Chat

**`lib/chat/` + `components/chat/`.** Routes are `/chat` and `/chat/[id]`. The client is split into `components/chat/hooks/` and `components/chat/shell/`, and the send path lives outside React in `lib/chat/session/`, so a reply keeps streaming when you switch conversations. A message carries ordered `parts` (thinking, text, tool steps, images) next to its denormalised `content`, and `components/chat/turn/turn-steps.tsx` renders them inline.

### The message DAG — `lib/chat/tree.ts`

Chat history is **not a list**. It is a directed acyclic graph:

```ts
const ROOT = "__root__";
interface Tree { nodes: Record<string, ChatMessage>; active: Record<string, string> }
```

`nodes` holds every message keyed by id (each carrying a `parentId`); `active` maps a parent id to which of its children is currently being viewed. Pure helpers: `childrenMap`, `activePath`, `siblingsOf`, `activeLeafId`, `selectSibling`, `putNode`, `patchNode`, and `treeFromList` (which upgrades legacy flat histories to a linear chain).

This is what makes both branching gestures fall out naturally:
- **Regenerate** — `regenerate(asstId, modelId?)` creates a new assistant node sharing `node.parentId`. It becomes a sibling. Optionally with a different model.
- **Edit-fork** — `editUser(userId, newText)` forks a new user node under the same parent, plus a fresh assistant child.

`siblingsOf(tree, id)` then drives the `‹ n/m ›` navigator rendered in each message bubble. Which sibling is being viewed persists separately in `localStorage` under `atlas-chat-branch` (`lib/chat/branch-state.ts`), independent of whichever persistence driver is active.

### The send path — `lib/chat/session/`

First send, regenerate, edit and resume all go through it:

1. `prepare-turn.ts` builds the request: system prompt, recalled memories, history with attachments, the tools offered, and a `BuildBudget`.
2. `run-turn.ts` runs `runAgentLoop` with `snapshotEvents`, paints the message on a 48 ms timer while it streams, saves it with its `parts` as it goes, and retries with backoff (`retry.ts`).
3. `tool-runner.ts` executes tools behind `withGate`: web search and fetch, Python, artifacts, the build workspace, skills, MCP connectors, `ask_user`, `todo_write` and read-only sub-agents.
4. `after-turn.ts` names the conversation, records the reply's artifacts, mirrors a build's workspace and indexes the thread for search. Memory proposals and artifact repairs are their own modules (`memory-proposals.ts`, `repair-turn.ts`).

### Attachments — `lib/chat/attachments.ts`

All parsing happens client-side, with every parser dynamically imported so none of it lands in the initial bundle:

| Kind | Library | Result |
|---|---|---|
| `image` | — | data URL for vision models |
| `pdf` | `pdfjs-dist` | extracted text |
| `docx` | `mammoth` | extracted text |
| `csv` | `papaparse` | tabular text |
| `xlsx` | `xlsx` | tabular text |
| `text` / `code` | — | raw |

Text is truncated at `MAX_CHARS = 24_000`. **Parsing never throws** — a failure attaches a note instead. `attachmentsToPromptText()` wraps each in `<attachment name= type=>` blocks.

### Other chat subsystems

| Module | What it does |
|---|---|
| `repo.ts` | Dual-driver persistence — IndexedDB `atlas-chat` (v12, with full-text chunks for search) or Supabase `conversations`/`messages`. Attachment bytes live in `atlas-agent` (`lib/agent-db.ts`), referenced from the row |
| `memory.ts` | Keyless local recall. `recallMemories` scores token overlap normalized by fact length, with a ~30-day-halflife recency prior. New memories are *proposed* by a model after a turn (`session/memory-proposals.ts`) and saved only when the user accepts |
| `health.ts` | `measureHealth(messages, modelId, systemChars)` → estimated tokens ÷ context window. `ok` < 0.6, `warning` ≥ 0.6, `critical` ≥ 0.8. Summarising lives in `compact.ts`, which folds messages in place rather than replacing the transcript |
| `escalate.ts` | Chat → Code promotion. Extracts fenced code blocks into `artifact_N.<ext>`, builds a brief from the last 3 user messages, compacts a summary, filters to ≤10 text/code/csv attachments. Stashes via sessionStorage `atlas-escalation-payload`. **Gated behind the `chatEscalation` flag** |
| `cost.ts` | `messageCostUsd` / `sessionCostUsd` from catalog pricing; `formatUsd` with adaptive precision |
| `export.ts` | `toMarkdown`, `toJSON`, `downloadText`, `slugify` |

### Artifacts v2 — `components/chat/artifact-panel.tsx`

`extractArtifact(content)` scans fenced blocks in priority order: html / `<!DOCTYPE` / `<html` → svg → mermaid → jsx/tsx/react → any block ≥ 12 lines → standalone documents. Versions accumulate as assistant messages stream, and the panel auto-follows the newest via a `lastLen` ref. Three tabs: **preview / code / diff**. It renders as a 460 px animated desktop aside and as a bottom sheet on mobile.

### Web search citations

When enabled, the client POSTs to `/api/v1/search`, takes the top 5 sources, and injects them as a **second system message** carrying `[1]`, `[2]` citation instructions. `components/chat/sources.tsx` renders the collapsible numbered list.

---

## 12. The other modules

| Module | Client root | Lines | Data source | Notable technique |
|---|---|---|---|---|
| **Playground** | `components/playground/playground-client.tsx` | 1,179 | Live SSE | Deep-clones config, then `Promise.all` over models on a **shared AbortController**. Each column has its own 48 ms coalescing timer. Measures **real TTFT** (`performance.now()` at first delta) and derives tok/s from `completionTokens / (totalMs − ttft)`. `{{variables}}`, `parseTools()` validation that disables Run on parse error, presets, starred run history, and cURL/TypeScript/Python export |
| **Compare** | `components/compare/compare-client.tsx` | 504 | Live SSE | One `postSSE("/api/v1/compare")` stream multiplexes all N columns **plus** the synthesis, switching on 9 event types. `parseSynthesis()` regex-splits the mandated headings, falling back to raw text |
| **Cost** | `components/cost/cost-client.tsx` | 579 | Catalog + pure functions | Every figure is a `useMemo` over `apiMonthlyCost` / `selfHostEstimate` / `breakEvenRequestsPerDay`, so the whole page recomputes live on any slider move. Recharts scatter plots monthly cost (x) vs. a selectable benchmark (y). `exportCSV()` builds a Blob download. Break-even compares the cheapest **open-license** API model against self-host monthly |
| **Leaderboard** | `components/leaderboard/leaderboard-client.tsx` | 704 | Catalog only | Zero network. **FLIP re-ranking** via `LayoutGroup` + `motion.div layout` + `AnimatePresence initial={false}`. Six sort keys; upcoming models are pushed to the end on price sort. One `filterPanel` element renders twice — sticky desktop rail and mobile dialog. Expanded rows lazily mount `ModelDetail` through `next/dynamic({ ssr: false })` to keep Recharts out of First Load JS |
| **Bench** | `components/bench/bench-client.tsx` | 475 | Live SSE | 3 suites × 7 cases from `lib/bench/suites.ts`; grades with the shared `gradeText()` from `lib/eval/graders.ts`; renders a model×suite score matrix |
| **Router** | `components/router/router-client.tsx` | 462 | Mixed | Provider cards from `useProviders()` (real), cost-aware routing controls, real test requests via `postSSE` — but the "live request log" initializes from a hardcoded `SEED_LOG`. See §18 |
| **Flow** | `components/flow/flow-client.tsx` | 565 | Local state only | Graph editor seeded from `SEED_NODES` / `SEED_EDGES`. Drag via `dragRef`, port-connect via `connectRef`, `computeLayers()` (Kahn topological layering with cycle leftovers appended) drives the animated run. **Zero network calls — the run is simulated.** See §18 |
| **Learn** | `components/learn/learn-client.tsx` | 597 | Curriculum + live SSE | 9 tracks from `lib/learn/curriculum.ts`; the "Run this live" cell genuinely streams through the router; auto-graded quizzes; self-branded certificate |
| **News** | `components/news/news-client.tsx` | ~430 | **Live** | Corpus from `getNewsSnapshot()` as a server prop; `/api/v1/news` for the refresh path. 11 topics, cross-publisher clusters, provenance levels. See §18.4 |
| **Prompt** | `components/prompt/prompt-client.tsx` | 365 | localStorage | Versioned library over `usePromptStore` — `{{variable}}` extraction, live fill/preview, per-prompt changelog, tags, one-click into `/playground?prompt=` |
| **Hub** | `components/hub/hub-client.tsx` | 237 | Catalog only | Rails from `trendingModels`, `newModels(120)`, `freeModels`, `byokModels`, `intelligenceIndex`; each card jumps into Chat, Compare, or Cost |
| **Vault** | `components/vault/vault-client.tsx` | 753 | Live + localStorage | `ByokKeyCard` **live-tests** the key against `/api/v1/keys/test`. `ProvidersPanel` shows server truth. Every read/copy/test writes to an audit trail. Gated on `useMounted()` with a skeleton to avoid hydration mismatch |

---

## 13. State management

**Zustand only.** No React Query, no SWR, no Redux, no Context beyond `next-themes` and Radix's `TooltipProvider` (both in `components/providers.tsx`).

### The main stores

| Store | Persist key | Holds |
|---|---|---|
| `chat-store.ts` | **not persisted** — backed by `chatRepo()` | Conversations, the message `tree`, derived `messages` active path. Folds derived `costUsd` in via `withCost` |
| `code-store.ts` | `atlas-code` *(settings only; projects are in IndexedDB)* | The open project: files, editor tabs, shell, servers and preview port, problems, the agent session and its timeline, permission mode and rules, checkpoints, and the Changes review. Supplies the ports `runCodeTurn` runs on |
| `settings-store.ts` | `atlas-chat-settings` | `StyleId` + 6 `STYLE_PRESETS`, reasoning effort, aboutYou/responseGuidance/displayName, webSearch/memory/voiceAutoRead toggles, and `buildSystemPrompt(ctx)` |
| `keys-store.ts` | `atlas-keys` *(partialized to `openrouterKey`)* | The BYOK key, key-modal state, `getOpenrouterKey()`, `hasOpenrouterKey()`, `maskKey()` |
| `ui-store.ts` | `atlas-ui` *(partialized: `sidebarCollapsed`, `activeModelId`)* | Sidebar, command palette, mobile nav. Default model `"gpt-oss-120b"` |
| `playground-store.ts` | `atlas-playground-config` | Working config; presets and runs go through `playgroundRepo()` |
| `prompt-store.ts` | `atlas-prompts` | Versioned prompt library seeded with 4 prompts; `latest`, `extractVars`, `render` |
| `projects-store.ts` | `atlas-chat-projects` | Projects + files (truncated to 20,000 chars); `projectContext(p)` renders `<project_file>` blocks |
| `memory-store.ts` | `atlas-chat-memory` | `MemoryItem[]` with de-dup on add |
| `vault-store.ts` | `atlas-vault` | `VaultSecret` (base64-obfuscated at rest — **explicitly not a security boundary**), `AuditEntry` capped at 60 |
| `flags-store.ts` | `atlas-flags` | Feature-flag overrides; `isEnabled(id)` for non-React callers and `useFlag(id)` for components |

### Conventions

Selector-function subscriptions (`useX((s) => s.field)`) are the norm; `useX.getState()` is used inside async handlers to read fresh state rather than a stale closure. **Ephemeral streaming output deliberately stays out of the stores** — Playground columns and Compare columns live in plain `React.useState`.

**The hydration gotcha.** Components that pick a default model wait on `persist.hasHydrated()` / `onFinishHydration` before choosing a default model, because reading a persisted value before rehydration returns the initial empty state and would silently overwrite the user's saved choice.

### Cross-cutting event bus — `lib/atlas-events.ts`

A tiny pub/sub for UI events that shouldn't own store state: `AtlasEvent` is `new | stop | announce`, with `emitAtlas()`, `useAtlasEvent()`, and `announce()` writing to the shared ARIA live region mounted in `components/shortcuts.tsx`.

### Feature flags — `lib/flags.ts`

A flag covers a feature that is not ready for everyone, and is deleted once the feature ships. Only flags something reads are kept: the rebuild deleted 22 (the 8 whose features became the default, the 3 that belonged to the deleted task loop, and 11 that nothing read).

| Flag | `defaultOn` | Read by |
|---|---|---|
| `chatEscalation` | `false` | Chat's "Continue in Atlas Code" |
| `turnActions` | `false` | `lib/chat/session/prepare-turn.ts` |
| `atlasDock` | **`true`** | `components/agent/agent-dock-mount.tsx` |
| `voiceMode` | `false` | `agent-dock-mount.tsx` |
| `voiceWake` | `false` | `agent-dock-mount.tsx`, `voice-mode.tsx` |
| `voiceLexicon` | `false` | `components/voice/voice-mode.tsx` |
| `voiceCommands` | `false` | `voice-mode.tsx` |

The Serve-over-MCP route is switched by the server environment (`ATLAS_MCP_SERVER_ENABLED=1`), not by a flag.

---

## 14. Data & persistence

### The dual-driver pattern

Three subsystems implement it identically — interface, localStorage driver, Supabase driver, selector:

| Subsystem | File | Selector | localStorage | Supabase |
|---|---|---|---|---|
| Chat | `lib/chat/repo.ts` | `chatRepo()` | `atlas-chat-v1` | `conversations` + `messages` |
| Playground | `lib/playground/repo.ts` | `playgroundRepo()` | `atlas-playground-presets`, `atlas-playground-runs` | `playground_experiments` + `playground_runs` |

The selector reads `isSupabaseConfigured()`. **The app is fully functional with zero Supabase configuration.**

### IndexedDB databases

| Database | Owner | Holds |
|---|---|---|
| `atlas-chat` (v12) | `lib/chat/idb.ts` | Conversations, messages, artifacts and their versions, project and search chunks, memory files, skills, connectors, plugins, the chat build workspace, folded context, the graph overlay and sub-agent runs. **Pinned at v12**: a tab still running the old code would otherwise fall back to localStorage and appear to lose history |
| `atlas-agent` | `lib/agent-db.ts` | Attachment and generated-file bytes |
| `atlas-code` (v1) | `lib/code/project/repo.ts` | Code projects, files (`[projectId, path]`), checkpoints, sessions |
| `atlas-crypto` | `lib/crypto/secret-box.ts` | The non-extractable AES-GCM key that encrypts browser-held provider keys |

### Supabase clients

| File | Role |
|---|---|
| `lib/supabase/client.ts` (`"use client"`) | `getSupabaseBrowser(): Promise<SupabaseClient \| null>` — **dynamically imports `@supabase/supabase-js` on first use** to keep ~70 kB gzipped out of First Load JS. Cached promise, `persistSession: true`, `autoRefreshToken: true`. Returns `null` when env is absent; every caller must degrade gracefully |
| `lib/supabase/server.ts` | `getSupabaseServer()` using `SUPABASE_URL \|\| NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (**bypasses RLS**), `persistSession: false` |
| `lib/supabase/types.ts` | Hand-written row interfaces mirroring migration 0001 only — see §18 |

### Schema — `supabase/migrations/0001_init.sql`

Extensions: `pgcrypto`, `vector`.

**`projects`** — `id` uuid PK · `user_id` uuid · `name` text NOT NULL · `instructions` text NOT NULL DEFAULT `''` · `created_at` · `updated_at`

**`project_files`** — `id` uuid PK · `project_id` uuid NOT NULL **→ `projects(id)` ON DELETE CASCADE** · `name` text NOT NULL · `mime` text · `content` text · `size_bytes` int · `created_at`
Index: `project_files_project_idx (project_id)`

**`conversations`** — `id` uuid PK · `user_id` uuid · `project_id` uuid **→ `projects(id)` ON DELETE SET NULL** · `title` text NOT NULL DEFAULT `'New chat'` · `model_id` text · `pinned` boolean NOT NULL DEFAULT false · `style` text · `created_at` · `updated_at`
Indexes: `conversations_project_idx (project_id)`, `conversations_updated_idx (updated_at DESC)`

**`branches`** — *a branch is a line through the message DAG* — `id` uuid PK · `conversation_id` uuid NOT NULL **→ `conversations(id)` CASCADE** · `parent_message_id` uuid *(no FK declared)* · `created_at`
Index: `branches_conversation_idx (conversation_id)`

**`messages`** — `id` uuid PK · `conversation_id` uuid NOT NULL **→ `conversations(id)` CASCADE** · `branch_id` uuid **→ `branches(id)` CASCADE** · `parent_id` uuid **self-FK → `messages(id)` CASCADE** · `role` text NOT NULL **CHECK IN ('system','user','assistant','tool')** · `content` text NOT NULL DEFAULT `''` · `reasoning` text · `model_id` text · `tool_calls` jsonb · `attachments` jsonb · `artifacts` jsonb · `prompt_tokens` int · `completion_tokens` int · `cost_usd` numeric · `created_at`
Indexes: `messages_conversation_idx`, `messages_branch_idx`, `messages_parent_idx`

**`playground_experiments`** — `id` uuid PK · `user_id` uuid · `name` text NOT NULL · `config` jsonb NOT NULL · `created_at` · `updated_at`

**`playground_runs`** — `id` uuid PK · `experiment_id` uuid **→ `playground_experiments(id)` CASCADE** · `model_id` text NOT NULL · `input` jsonb · `output` text · `metrics` jsonb · `starred` boolean NOT NULL DEFAULT false · `note` text · `created_at`
Index: `playground_runs_experiment_idx (experiment_id)`

**`code_sessions`** — `id` uuid PK · `user_id` uuid · `name` text NOT NULL DEFAULT `'Session'` · `model_id` text · `mode` text NOT NULL DEFAULT `'ask'` · `state` jsonb · `created_at` · `updated_at` *(+ `trace` jsonb added by 0002)*

**`embeddings`** — `id` uuid PK · `user_id` uuid · `scope` text NOT NULL · `ref_id` uuid · `content` text NOT NULL · `embedding` **`vector(1536)`** · `metadata` jsonb · `created_at`
Indexes: `embeddings_embedding_idx` — **ivfflat (embedding vector_cosine_ops) WITH (lists = 100)**; `embeddings_scope_idx (scope)`

> 1536 dims = OpenAI `text-embedding-3-small`. The migration comment notes: change it to match your embedding model, then rebuild the index.

**Function `match_embeddings`** — `language sql stable`:

```sql
match_embeddings(
  query_embedding vector(1536),
  match_scope     text default null,
  match_user      uuid default null,
  match_count     int  default 6
) returns table (id uuid, ref_id uuid, content text, metadata jsonb, similarity float)
```

Computes `1 - (embedding <=> query_embedding)` as similarity, filters by optional scope and user, orders by cosine distance, limits to `match_count`.

**Function `touch_updated_at()`** — `plpgsql` trigger setting `new.updated_at = now()`. Applied as `<table>_touch` BEFORE UPDATE FOR EACH ROW to `projects`, `conversations`, `playground_experiments`, `code_sessions`.

### Schema — `supabase/migrations/0002_depth_v2.sql`

**`eval_datasets`** — `id` uuid PK · `user_id` uuid · `name` text NOT NULL · `rows` jsonb NOT NULL DEFAULT `'[]'` *(shape: `[{ id, input, vars?, expected? }]`)* · `created_at` · `updated_at`

**`eval_suites`** — `id` uuid PK · `user_id` uuid · `name` text NOT NULL · `dataset_id` uuid NOT NULL **→ `eval_datasets(id)` CASCADE** · `prompt_template` text NOT NULL DEFAULT `''` · `grader` jsonb NOT NULL *(exact/contains/regex/json/json-schema/wordcount/llm-judge)* · `n_samples` int NOT NULL DEFAULT 1 · `seed` int · `version` int NOT NULL DEFAULT 1 *(bumped on prompt/grader/dataset change)* · `created_at` · `updated_at`
Index: `eval_suites_dataset_idx (dataset_id)`

**`eval_runs`** — `id` uuid PK · `suite_id` uuid NOT NULL **→ `eval_suites(id)` CASCADE** · `suite_version` int NOT NULL *(pinned at run time so deltas compare like with like)* · `model_ids` jsonb NOT NULL DEFAULT `'[]'` · `cells` jsonb NOT NULL DEFAULT `'[]'` *(`[{ modelId, rowId, samples: [{ output, pass, score?, latencyMs, costUsd }] }]`)* · `aggregate` jsonb NOT NULL DEFAULT `'[]'` *(`[{ modelId, mean, stddev, ci95 }]`)* · `cost_usd` numeric · `created_at`
Index: `eval_runs_suite_idx (suite_id, created_at DESC)`

**`prompt_versions`** — `id` uuid PK · `user_id` uuid · `prompt_id` **text** NOT NULL *(client-side nanoid, not a uuid)* · `version` int NOT NULL · `body` text NOT NULL · `tags` jsonb NOT NULL DEFAULT `'[]'` · `created_at` · **UNIQUE (prompt_id, version)**
Index: `prompt_versions_prompt_idx (prompt_id, version DESC)`

**Alter:** `code_sessions ADD COLUMN IF NOT EXISTS trace jsonb`
**Triggers:** `<table>_touch` for `eval_datasets`, `eval_suites`

### Row-level security

Both migrations enable RLS on every table they create, then attach a **single permissive policy per table**:

```sql
create policy <table>_all on <table> for all using (true) with check (true);
```

Both files carry the same header warning: *"RLS is enabled with permissive policies so the app works out of the box for a single-tenant / local / single-operator deploy. Before any multi-user deploy, HARDEN every policy to scope rows by `user_id = auth.uid()` and wire an auth layer."* See §18.

### localStorage key inventory

| Key | Written by |
|---|---|
| `atlas-chat-v1` | `lib/chat/repo.ts` |
| `atlas-chat-branch` | `lib/chat/branch-state.ts` |
| `atlas-chat-settings` | `lib/store/settings-store.ts` |
| `atlas-chat-memory` | `lib/store/memory-store.ts` |
| `atlas-chat-projects` | `lib/store/projects-store.ts` |
| `atlas-playground-config` | `lib/store/playground-store.ts` |
| `atlas-playground-presets` | `lib/playground/repo.ts` |
| `atlas-playground-runs` | `lib/playground/repo.ts` (`MAX_RUNS = 100`; starred runs never evicted) |
| `atlas-code` | `lib/store/code-store.ts` (settings: model, mode, rules, hooks) |
| `atlas-keys` | `lib/store/keys-store.ts` |
| `atlas-vault` | `lib/store/vault-store.ts` |
| `atlas-prompts` | `lib/store/prompt-store.ts` |
| `atlas-flags` | `lib/store/flags-store.ts` |
| `atlas-ui` | `lib/store/ui-store.ts` |
| `atlas-workspace` | `lib/code/workspace.ts` |
| `atlas-escalation-payload` | `lib/chat/escalate.ts` — **sessionStorage**, not localStorage |
| `atlas-runner:<projectId>` | `lib/store/code-store.ts` — **sessionStorage**: the local runner's address and pairing token, for this tab only |

---

## 15. Design system & UI conventions

### Tokens

`tailwind.config.ts` defines every color as an RGB CSS variable with `<alpha-value>` support, so `bg-surface/50` works: `border`, `border-strong`, `input`, `ring`, `background`, `foreground`, `surface` (+ `surface-2`, `surface-3`), `muted`, `muted-foreground`, `primary`, `accent`, `cyan`, `violet`, `amber`, `success`, `warning`, `danger`, `card`, `popover`. The variable values live in `app/globals.css` for both themes.

Fonts map to the three CSS variables set by `app/layout.tsx`: `sans → --font-sans` (Inter), `display → --font-display` (Space Grotesk), `mono → --font-mono` (JetBrains Mono).

Extras: font sizes `2xs`, `display-sm` (2.5rem), `display-md` (4rem), `display-lg` (6rem); a `3xl: 1920px` screen; shadows `hairline`, `glow`, `glow-primary`, `glow-violet`, `lift`, `float`; background images `gradient-primary`, `gradient-primary-soft`, `gradient-aurora`, `grid`; and 9 keyframes (`shimmer`, `gradient-x`, `float`, `pulse-ring`, `pulse-dot`, `fade-up`, `border-flow`, `caret-blink`, `spin-slow`). Plugins: `tailwindcss-animate`, `@tailwindcss/typography`.

`darkMode: "class"`, and `components/providers.tsx` sets `defaultTheme="dark"` with `enableSystem={false}` — dark is a deliberate default, not a system preference.

### Primitives — `components/ui/`

19 hand-written shadcn/ui-style primitives. **Not CLI-generated** — there is no `components.json`. All use `cn()` (clsx + tailwind-merge), `React.forwardRef`, and `displayName`, built on 13 Radix packages plus `class-variance-authority`.

Four deliberate divergences from the shadcn baseline:

| Extra | Where |
|---|---|
| `Button` default variant is **`secondary`**, not `default`; adds `glass` and `danger` variants | `ui/button.tsx` |
| `StatusPill` — maps `ga`/`preview`/`upcoming`/`deprecated` to a variant + pulse dot | `ui/badge.tsx` |
| `Card` takes an `interactive?: boolean` prop adding hover lift/translate | `ui/card.tsx` |
| `DialogContent` takes a `hideClose` prop (used by the command palette) | `ui/dialog.tsx` |

`cmdk` powers both the ⌘K palette and every model picker. `lucide-react` is the only icon set.

### Motion discipline

Three rules applied consistently:

1. **Every animated wrapper branches on `useReducedMotion()`** to an opacity-only variant — `Reveal`, `CountUp`, `PageTransition`.
2. **Shared tokens from `lib/motion.ts`** — `EASE`, `EASE_OUT`, `springSoft`, `springSnappy`, `staggerContainer`, `fadeUp`, `fadeIn`, `scaleIn`, `pageTransition`. Panels use `stiffness: 300–320, damping: 34`.
3. **Shared-layout animation** — `layoutId="nav-active"` for the sidebar's gradient rail, `LayoutGroup` + `layout` for the leaderboard's FLIP re-ranking.

### Performance patterns

| Pattern | Where | Why |
|---|---|---|
| 48 ms token-flush coalescing | chat, playground | Avoids a store patch per token |
| `rehype-highlight` skipped while streaming | `components/markdown.tsx` | Highlighting every partial chunk is wasteful; it runs once at the end |
| `next/dynamic({ ssr: false })` | `ModelDetail` (Recharts), `CodeEditor` (Monaco) | Keeps heavy libs out of First Load JS |
| Lazy `mermaid` with a `parse()` guard | `components/mermaid.tsx` | A partially-streamed diagram would otherwise throw |
| Dynamic import of `@supabase/supabase-js` | `lib/supabase/client.ts` | ~70 kB gzipped, only when actually configured |
| Dynamic import of every attachment parser | `lib/chat/attachments.ts` | pdfjs/mammoth/xlsx are large and rarely needed |
| `useMounted()` guards | model switcher, vault, prompt, news | Prevents hydration mismatch on localStorage-backed state |
| `optimizePackageImports` | `next.config.mjs` | `lucide-react`, `recharts`, `framer-motion` |

### Data fetching in components

Only two patterns exist. **No React Query, no SWR, no server actions, no RSC data loading.**

1. **SSE streaming** via `postSSE()` from `lib/sse-client.ts`. Every caller owns an `AbortController` ref and checks `code === "key_required" || status === 402` to open the global key modal.
2. **Plain `fetch`** in exactly two places — `/api/v1/search` (chat) and `/api/v1/keys/test` (vault).

Plus two shared hooks: `useProviders()` for server-truth provider status and `useUserKeyHeaders()` for the BYOK header map passed into every stream. Everything else is a direct import from a typed data module (`lib/catalog`, `lib/modules`, `lib/news/data`, `lib/learn/curriculum`, `lib/bench/suites`, `lib/flow/graph`, `lib/cost/engine`).

---

## 16. Configuration

### Environment variables

All 18 are documented in `.env.example`. **None are strictly required** — the app boots with an empty `.env.local`.

| Variable | Purpose | Notes |
|---|---|---|
| `NVIDIA_API_KEY` | NVIDIA NIM operator key | Recommended — serves the free open catalog |
| `NVIDIA_BASE_URL` | Override NIM base URL | Commented; default `https://integrate.api.nvidia.com/v1` |
| `OPENROUTER_API_KEY` | Operator OpenRouter key | Optional. End users' BYOK keys do **not** need this |
| `OPENROUTER_BASE_URL` | Override | Commented; default `https://openrouter.ai/api/v1` |
| `OPENROUTER_SITE_URL` | Sent as `HTTP-Referer` attribution | Default `https://llmatlas.xyz` |
| `OPENROUTER_SITE_NAME` | Sent as `X-Title` attribution | Default `LLM Atlas` |
| `GOOGLE_API_KEY` | Google AI Studio operator key | Gemini + Gemma |
| `GOOGLE_BASE_URL` | Override | Commented |
| `GROQ_API_KEY` | Groq operator key | |
| `GROQ_BASE_URL` | Override | Commented |
| `OPERATOR_SERVE_PAID` | `"true"` lets the operator key serve closed models when a user has none | Commented out. **Leave unset for public multi-user** |
| `LOCAL_BASE_URL` | Local OpenAI-compatible endpoint | **Its presence alone makes `local` "configured"** |
| `LOCAL_API_KEY` | Optional key for the local endpoint | Commented |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (browser) | Optional |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (browser) | Optional |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only, **bypasses RLS** | Never sent to the browser |
| `SUPABASE_URL` | Distinct server-side URL | Commented; falls back to the public one |
| `NEXT_PUBLIC_SITE_URL` | Public base URL for share links + metadata | Example `http://localhost:3000` |

**Not in `.env.example` but read by code:** `NEXT_DIST_DIR` (`next.config.mjs`, used by the `dev:preview` script).

### `next.config.mjs`

| Setting | Value | Why |
|---|---|---|
| `distDir` | `process.env.NEXT_DIST_DIR \|\| ".next"` | Lets a second dev server or a build coexist with the primary one |
| `reactStrictMode` | `true` | |
| `eslint.ignoreDuringBuilds` | `true` | Lint runs separately |
| `typescript.ignoreBuildErrors` | **`false`** | Types stay strict at build time |
| `experimental.optimizePackageImports` | `["lucide-react", "recharts", "framer-motion"]` | |
| `headers()` | COOP + COEP **scoped to `/code`** | See §10 |

### `tsconfig.json`

`target: ES2022` · `strict: true` · `noEmit: true` · `module: esnext` · `moduleResolution: bundler` · `jsx: preserve` · `isolatedModules` · `incremental` · `allowJs` · `skipLibCheck` · `resolveJsonModule` · `esModuleInterop`. Path alias `@/* → ./*`. Include covers `**/*.ts`, `**/*.tsx`, `.next/types/**`, `next-env.d.ts`, and `.next-preview/types/**` (the preview build dir).

### `vitest.config.ts`

Two projects: `lib` runs `lib/**/*.test.ts` in node, and `components` runs `components/**/*.test.tsx` in jsdom (setup in `components/test-setup.ts`).

### Dependencies

**Runtime (41)** — `next@^15.1.6`, `react@18.3.1` and `react-dom@18.3.1` (both **pinned**, not caret-ranged), 13 `@radix-ui/*` packages, `@supabase/supabase-js`, `@webcontainer/api`, `@monaco-editor/react`, `zustand`, `framer-motion`, `recharts`, `cmdk`, `lucide-react`, `next-themes`, `class-variance-authority`, `clsx`, `tailwind-merge`, `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `rehype-highlight`, `katex`, `mermaid`, `highlight.js`, `pdfjs-dist`, `mammoth`, `papaparse`, `xlsx`, `nanoid`.

**Dev (13)** — `typescript@^5.7.3`, `tailwindcss@^3.4.17` + `@tailwindcss/typography` + `tailwindcss-animate`, `postcss`, `autoprefixer`, `eslint@^8.57.1` + `eslint-config-next`, `vitest@^4.1.9`, and four `@types/*` packages.

---

## 17. Testing

Vitest with two projects: `lib` (node, `lib/**/*.test.ts`) and `components` (jsdom, `components/**/*.test.tsx`). On 2026-11-21: 5,046 passing, 40 skipped. `npm run verify` (typecheck + tests) is the gate after every change.

```bash
npm run verify
```

The suites that guard the engine:

| Tests | Cover |
|---|---|
| `lib/agent-core/loop-harness.test.ts` | Chat's original loop tests, run against the core through `snapshotEvents`: rounds, caps, continuation, trimming, capability fallback |
| `lib/agent-core/loop.test.ts`, `gate.test.ts` | Parts, parallel batches, steering, truncated calls; the gate order and fail-closed behaviour |
| `lib/agent-core/protocol/text-tools.test.ts` | Parsing tool calls out of text, including Nemotron's markup |
| `lib/chat/session/*.test.ts` | Whole chat turns with a scripted model and `fake-indexeddb` |
| `lib/code/engine/turn.test.ts` | Edit → verify → fix → checkpoint → rewind |
| `lib/code/env/runner.test.ts`, `local.test.ts` | The local runner against a real folder: auth, origin and Host checks, path confinement (symlinks and junctions), git rules |
| `lib/agent/ask-turn.test.ts` | The dock's fan-out, approvals and parts |
| `components/**/*.test.tsx` | Smoke tests for the chat transcript, composer and turn steps |

`lib/catalog/sync/live.test.ts` and `lib/news/sync/live.test.ts` call real third parties. They fail when listings change, so a failure there is not by itself a regression.

---

## 18. Reality check — gaps, risks & demo data

Everything below was verified by reading the named file.

### 18.1 Demo/seeded, not live

> **News is no longer on this list.** It was the worst offender — a static array of
> twelve hand-authored items with frozen `ago:` strings and a Refresh button that
> only replayed CSS animations. It is now a real pipeline: ~30 curated RSS/Atom
> sources swept hourly, de-duplicated into clusters, provenance-scored, and served
> from `/api/v1/news`. See §18.4.

| Claim | Reality | Proof |
|---|---|---|
| Router has a "live request log" *(README)* | The log state initializes from a hardcoded `SEED_LOG: LogEntry[]` at line 52 and animates. Real requests *are* made via `postSSE`, and the provider status cards *are* real — but the log's contents are seeded | `components/router/router-client.tsx:52,70` |
| Flow's "Run animates execution through the graph" | The run is **entirely simulated**. `grep -c "fetch(\|postSSE"` returns **0**. `computeLayers()` drives a timed animation over local state | `components/flow/flow-client.tsx` |
| Landing social proof — 2,438 stars, 312 forks, 86 contributors, 147 hub submissions | Hardcoded constants | `components/landing/social-proof.tsx:8-11` |
| Landing proof strip — "195+ models tracked" | Hardcoded, and inconsistent with the catalog (see 18.3) | `components/landing/proof-strip.tsx:7` |
| Topbar notifications and account identity | Hardcoded demo items; the account shows a real name and email address baked into source | `components/shell/topbar.tsx:126-128` |
| Sidebar workspace switcher | Hardcoded "Personal workspace" / "Acme Inc · Team" | `components/shell/sidebar.tsx:117,128,135` |

None of this is hidden — it is scaffolding for a product demo. It matters only because the README describes these surfaces in present-tense operational language.

### 18.2 Security & production readiness

**No authentication on the API routes.** `middleware.ts` exists but sets `gatingEnabled = false`, and the route handlers do no session or bearer-token check of their own. When `freeReady` is true (any operator provider configured), **any anonymous caller can spend the operator's provider budget** through `POST /api/v1/router/chat` or `POST /api/v1/compare`. The compare endpoint amplifies this — one request fans out to N models concurrently plus a synthesis pass. If `OPERATOR_SERVE_PAID=true` is also set, that exposure extends to frontier models. This is a reasonable posture for the intended single-operator/local deploy and a serious one for a public one.

**Permissive RLS on all 13 tables.** Every table gets `for all using (true) with check (true)`. Both migrations carry the warning themselves — *"HARDEN every policy to scope rows by `user_id = auth.uid()` and wire an auth layer"* — and no such hardening exists in the repo. Note also that `user_id` is nullable on every table and nothing ever populates it, because there is no auth layer to populate it from. Combined with `SUPABASE_SERVICE_ROLE_KEY` (which bypasses RLS entirely) being the server client's credential, a multi-user Supabase deploy today would give every user every row.

**Vault secrets are obfuscated, not encrypted.** `lib/store/vault-store.ts` base64-encodes secrets at rest in localStorage. The source comment says so explicitly: this is **not a security boundary**. A key in the vault is readable by any script running on the origin.

**`/api/v1/search` regex-scrapes DuckDuckGo HTML.** It parses `a.result__a` and `a.result__snippet` out of a third-party HTML page with regular expressions. Any markup change silently breaks it. The mitigation is deliberate and complete — every failure path returns `{ sources: [] }` so chat never fails over search — but web search will degrade silently rather than loudly.

**Positives worth stating.** BYOK keys genuinely never touch the server beyond the request that forwards them: no logging, no persistence, no echo in responses. `/api/v1/keys/test` returns a sanitized projection, never the raw key. `/api/v1/providers` reports configuration status without exposing key values. The agent's secret scanner gates `write_file`/`edit_file`. The destructive-command hooks are on by default.

### 18.3 Incomplete or inconsistent

| Issue | Detail | File |
|---|---|---|
| **Zero error/loading boundaries** | No `error.tsx`, `loading.tsx`, `not-found.tsx`, `global-error.tsx`, or `template.tsx` in any of the 18 pages. An uncaught render error hits Next's default error page; `/typo` hits the default 404 | `app/**` |
| **`code_sessions` is unused** | Code sessions moved to the `atlas-code` IndexedDB database; nothing writes the Supabase `code_sessions` table (or its `trace` column) any more | `supabase/migrations/` vs. `lib/code/sessions.ts` |
| **Row types lag the schema** | `lib/supabase/types.ts` exports 11 types covering migration 0001 only. There are **no** row types for `eval_datasets`, `eval_suites`, `eval_runs`, or `prompt_versions`, and `CodeSession` has no `trace` field | `lib/supabase/types.ts` |
| **`catalogStats()` hard-codes a number** | Returns `modelsTracked: 195` with the comment *"headline number rounds up to a 'tracked' figure incl. variants"* — while `MODELS.length` is **97**. The landing proof strip separately hardcodes `195` too | `lib/catalog/index.ts:100`, `components/landing/proof-strip.tsx:7` |
| **`/docs` is unreachable from nav** | The route exists at `app/(workspace)/docs/page.tsx`, but `docs` is not in `MODULES`. Since the sidebar, command palette, and ecosystem map are all generated from that registry, the page is only reachable by the sidebar footer link or direct URL | `lib/modules.ts` |
| **Three endpoints have no consumer** | `GET /api/v1/models`, `POST /api/v1/cost/estimate`, and `GET /api/v1/persistence` are never called by any in-repo client. The first two are self-described as public/SDK surface; `/persistence` appears to be genuinely orphaned since browser code reads `lib/supabase/client.ts` directly | `app/api/v1/` |
| **`dev:preview` is Windows-only** | `set NEXT_DIST_DIR=.next-preview&& next dev -p 3105` uses cmd.exe syntax. It fails on macOS and Linux, where `NEXT_DIST_DIR=.next-preview next dev -p 3105` would be needed | `package.json` |
| **No CI configuration** | There is no `.github/workflows/`, no CI config of any kind. `npm run verify` exists but nothing runs it automatically | repo root |
| **`/code` needs a document navigation** | COOP/COEP apply on full document load only. Links into `/code` use `AppLink`, which navigates the document; a client-side `Link` would land non-isolated and cost a forced reload | `next.config.mjs`, `components/nav/app-link.tsx` |
| **A hosted Atlas reaching the local runner is unverified** | The runner was tested with Atlas on localhost. From an https deployment, Chrome may prompt for local-network access and Safari blocks it | `SECURITY.md`, "The local runner" |

---

### 18.4 Atlas News — the live pipeline

The one surface in §18.1 that has been rebuilt rather than documented as a gap.

**Sources.** `lib/news/feeds.ts` registers ~32 active RSS/Atom endpoints across four
trust tiers — `first_party` (OpenAI, DeepMind, Meta, NVIDIA, Hugging Face, Qwen,
PyTorch, AWS…), `research` (arXiv cs.AI/cs.CL/cs.LG, BAIR, MIT, AI2, EleutherAI),
`analyst`, and `press`. Every one is public and keyless. Eight entries are
`enabled: false` with a dated reason — those publishers stopped serving a feed, and
the entries are kept so the next person does not re-test them.

> **Known gap: Anthropic.** No stable first-party feed exists. Pointing at a mirror
> would fail `publisher_domain_match` and make Anthropic news read as *less*
> trustworthy than everyone else's, so Anthropic is covered through the press tier
> and correctly reads as `corroborated` rather than `verified`.

**Pipeline.** `fetch` (conditional requests, byte-capped, timeout + retry) → a
dependency-free XML reader that cannot expand entities, so XXE is structurally
impossible → RSS 2.0 / Atom / RDF parsing → canonicalisation → extractive
summarisation → keyword topic classification → catalog entity linking through
`resolveModelId` → shingle clustering → provenance scoring → ranking.

**Verification is about provenance, not truth**, and the UI says so on every page.
`corroborated` is gated on distinct *registrable domains*, never on feed count, so
three sections of one publisher cannot manufacture agreement. A link that leaves the
publisher's own domain caps at `unconfirmed` regardless of tier.

**Syncing, four layered triggers.** On-read stale-while-revalidate (needs no
configuration and is why the feature works out of the box) · Vercel Cron at `:07` ·
GitHub Actions at `:17` · the public Refresh button. That button is the only
unauthenticated write-ish surface in the app, and it is bounded by a global cooldown
rather than by per-IP limits alone: however many clients click it, upstream sees at
most one sweep per `ATLAS_NEWS_MIN_REFRESH_MINUTES`.

**Images** are proxied through `/api/v1/news/image`, pinned to hosts the current
corpus references, `redirect: "manual"`, no SVG, size-capped on the stream. This is
why `next.config.mjs` still has no `images.remotePatterns` — a wildcard there would
be an open image-resizing proxy. Items with no usable image get deterministic
generated art rather than a hole in the grid.

**The bundled baseline is deliberately empty.** `lib/catalog/baseline.ts` ships ~400
real models; `lib/news/baseline.ts` ships zero articles. A seeded news corpus would
have to be invented, and putting fabricated headlines attributed to real publishers
behind this feature's own verification badges would contradict the only thing it is
for. Cold start shows an honest "first sync running" state instead, and lasts seconds.

**Tests.** ~340 assertions across `lib/news/**`, including the XXE and billion-laughs
cases, the full verification matrix, cluster false-positive regressions taken from
real live data, and hash stability. `lib/news/sync/live.test.ts` hits every registered
feed and is opt-in via `ATLAS_LIVE_TESTS=1` — CI must not depend on thirty third
parties being up, but feed rot is the most likely way this degrades, so the check
exists.

## 18b. Atlas Agent — the graph, the tool plane, the console and voice

Added in P18. Five areas, all of them `lib/`-first because `vitest.config.ts`
reaches only `lib/**`.

### `lib/graph/` — the Atlas Knowledge Graph

A property graph derived from data Atlas already ships. `build-catalog.ts` is
pure and **isomorphic** — no browser globals — because the same builder runs in
the browser and on the MCP route. `build-news.ts` does no entity extraction: it
turns the `models[]`, `orgs[]` and `clusterId` links `lib/news/sync/entities.ts`
already resolves into edges.

**The catalog graph is derived, not stored.** It is a pure function of a version
hash the app already tracks, so persisting it would buy milliseconds and cost a
class of staleness bugs. Only the user's own workspace overlay is persisted
(IndexedDB v11: `graph_nodes`, `graph_edges`).

`query.ts` gives budgeted traversal and personalised PageRank. Two rules carry
most of the behaviour: **a hub is admitted but never traversed through** (one hop
through `benchmark:mmlu` drags in the whole catalog), and **retrieval wants
locality, not global importance** — at PageRank's conventional 0.15 restart with
no degree penalty, the shared benchmark outranked the model the question named.

`retrieve.ts` seeds from verbatim mentions *and* similarity, expands, ranks and
renders a numbered block that `reconcileCitations` strips unbacked markers from —
the same code that already did it for web search.

`layout.ts` places the Map: deterministic and seeded, after `lib/canvas/field.ts`,
with coordinates rounded exactly as `components/brand/glyph.tsx` rounds its own.

### `lib/tools/` — one tool plane

`spec.ts` classifies every tool by side effect (`read` / `network` / `write` /
`spend`) in a table, with a test asserting it covers `TOOL_NAMES` exactly.
`policy.ts` generalises `lib/mcp/approval.ts` to every write or spend, delegating
connector names to the gate that already owns them. `atlas/` holds the four
Atlas-module tools, each thin over a function the UI already calls so the agent
and the page cannot disagree about a price.

### `lib/orchestra/` — sub-agents that are visible and durable

Five roles (cartographer, scout, analyst, builder, critic), each a *narrowing* of
what the turn already offers — `toolsFor` intersects, so a role can never switch
on a capability the user turned off. `agentCapacity()` replaces `MAX_AGENTS = 3`.
`trace.ts` is append-only with a monotonic `seq` and immutable timestamps;
`spansOf` projects it into swimlanes and never closes a lane green over a
failure.

### `lib/voice/` — voice as an interaction mode

`vad.ts` (pure DSP over PCM frames), `endpoint.ts` (turn-taking, with a longer
pause after a word that promises more), `lexicon.ts` (catalog-vocabulary
correction, biased hard towards leaving text alone), `normalize.ts` (spoken
quantities to written ones), `segment.ts` (streaming sentence chunking, chunk-size
independent), `speech-plan.ts` (what to say versus what to leave on screen),
`session.ts` (the five-phase machine, with barge-in).

### Surfaces

`components/chat/console/` renders Map, Agents and Log with an always-visible
ledger; `components/agent/agent-dock.tsx` is Ask Atlas, mounted once in the
workspace layout. Its turn is `lib/agent/ask-turn.ts`, on the agent core, and its
steps render with chat's `TurnSteps`. `app/api/v1/mcp/server/` exposes the four
read-only Atlas tools to external MCP clients when `ATLAS_MCP_SERVER_ENABLED=1`.

---

## 19. Glossary

| Term | Meaning |
|---|---|
| **Agent core** | `lib/agent-core/`: the one tool-use loop, gate and part vocabulary Chat, Code and Ask Atlas run on |
| **Atlas Brain** | Older name, still used in some copy, for the shared platform layer. The task state machine it once named was deleted |
| **Atlas Router** | The server-only inference gateway in `lib/router/` that normalizes 5 providers into one OpenAI-compatible typed event stream |
| **Verdict** | A structured, auditable verification outcome — `{ check, command, pass, evidence, durationMs, ts }`. Never a subjective judgment |
| **Report Card** | The delivery summary: files touched, commands run, verdicts, what was *verified* vs. merely *assumed*, what was left undone, cost, tokens |
| **Parts** | The ordered pieces of an assistant turn — thinking, text, tool (call + result), image — as `MessagePart[]` |
| **Hunk** | One contiguous diff region from `splitHunks()` (LCS with 2 lines of context), individually acceptable or rejectable |
| **Checkpoint** | A snapshot of a Code project saved per user turn (the files that turn changed, for a local folder); rewind restores code, conversation or both |
| **Local runner** | `runner/atlas-runner.mjs`: a small Node program that lets Atlas work in one folder on your computer, with your terminal, servers and a Chrome window. Atlas calls it the helper |
| **`ATLAS.md`** | Per-project agent memory, appended to Code's system prompt |
| **Steering** | A mid-run user message queued rather than blocking, injected at the next loop boundary |
| **BYOK** | Bring Your Own Key. Closed/paid models run on the *user's* OpenRouter key, held in the browser and sent per-request as `x-openrouter-key` |
| **Operator key** | A server-side provider key in `.env.local`. Serves free/open models for all users; serves paid models only if `OPERATOR_SERVE_PAID=true` |
| **Flagship module** | One of the five marked `flagship: true` in `lib/modules.ts`: Chat, Compare, Leaderboard, Cost, Hub |
| **Free vs. BYOK access** | `modelAccess(m)` — an explicit `access` field if present, else `open ⇒ free` / `proprietary ⇒ byok` |

---

*Generated from a full source read of the repository. For product-level positioning see [`README.md`](README.md); for setup see [`.env.example`](.env.example).*
