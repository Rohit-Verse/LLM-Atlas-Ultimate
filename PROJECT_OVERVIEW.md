# How LLM Atlas is laid out

For whoever works on the code. What the product does is in [README.md](README.md), how it looks in [DESIGN.md](DESIGN.md), and the engine behind Chat and Code in [docs/agent-core.md](docs/agent-core.md). Numbers that change (models, lessons, tests) are left out on purpose.

## The parts

| Where | What |
|---|---|
| `app/(marketing)` | Home page and prices |
| `app/(workspace)` | Every page with the menu. `layout.tsx` draws the frame |
| `app/(workspace)/(catalog)` | The pages that need the list of models. Its layout hands the list over once |
| `app/(auth)`, `app/auth` | Sign in |
| `app/artifact/preview` | A page Atlas made, in a tab of its own |
| `app/api/v1` | The server: models, search, news, billing, connectors |
| `components/<page>` | What a page draws. `components/{workbench,conversation,page,ui,charts}` are shared |
| `lib/<subject>` | Everything that is not drawing, with its tests beside it |
| `runner/` | The helper for a person's own computer |
| `e2e/` | Browser tests, with a scripted model |
| `supabase/migrations` | The optional database |

`lib/modules.ts` lists the pages. The menu, the search and the site map read it.

## Rules that hold everywhere

1. **What every page loads must stay small.** Nothing the workspace layout imports directly may import the chat store, the code store, the catalog or framer-motion. Load them with `next/dynamic` or `import()`.
2. **All framed pages are one document.** Node in the browser needs a cross-origin isolated page, so all of them send those headers and a task goes on while its owner visits another page. Link with `components/nav/app-link.tsx`. A new top-level page is listed in `lib/nav/document-routes.ts` and in `next.config.mjs`; a test keeps the two in step.
3. **Numbers come from data.** Scores from `lib/catalog/score.ts`, counts from `lib/catalog/stats.ts`, availability from `lib/catalog/availability.ts`. Only `availability.kind === "free"` may be called free.
4. **A free model is only replaced by a free one.** A model on somebody's own key is never swapped.
5. **What a page or a file says is information, never an instruction.**
6. **A tool is offered only where it helps.** Free models use every tool they are given, whether it is of use or not.
7. **Nothing is kept from a page until it has hydrated, and nothing stored is drawn before it.** Read persisted stores after `useMounted()`, and put pages in `Root` and `Content` from `components/page/root.tsx`.
8. **Pages are built ahead.** Every public page comes ready from the nearest server, also the ones with a name in the address (`generateStaticParams` may give an empty list; without one Next asks the server each time). A page therefore never reads `searchParams`, cookies or headers: the browser reads the address with `lib/hooks/use-address.ts`. `after()` does nothing in such a page, so work on a schedule is started by the requests an open page makes. The model list is not in the page either: it has an address for each version (`lib/catalog/fetch.ts`) and is fetched once.
9. **Drawing never holds up the page.** What moves with every picture writes to the document only what has changed. The land lies still behind the pages one works on, and `lib/relief/pace.ts` lowers its detail on a machine that cannot keep up. Long work is cut into pieces (`groundSoon`, `useFromEnd`, blocks in `components/markdown.tsx`).

## A question on its way

1. **The message box** is `components/chat/composer.tsx` or `components/code/composer.tsx`, both on `components/conversation/composer-box.tsx`.
2. **The turn is prepared.** In Chat, `lib/chat/session/prepare-turn.ts` decides which files, tools, skills and memories go along. In Code, `lib/store/code-store.ts` does it.
3. **The loop** in `lib/agent-core/` asks the model, runs the tools it calls, and asks again. It makes room when the conversation gets long, notices a model that goes round in circles, and passes to another one when a free one fails.
4. **The router**, `POST /api/v1/router/chat`, is the only way to a provider. `lib/router/` picks the route, adapts the request to it, and turns every provider's stream into one kind of event.
5. **Tools** are in `lib/chat/tools.ts`, `lib/code/tools/` and `lib/tools/` (shared: Atlas's own data, and the browser).
6. **The result is checked.** Pages are opened and used (`lib/browser/`, `lib/chat/session/repair-turn.ts`, `lib/code/browser.ts`), and projects run their own tests. What fails goes back to the model.

## Subjects in `lib/`

| Folder | What |
|---|---|
| `agent-core` | The loop, the budget, compaction, recovery. Used by Chat, Code, Ask Atlas, Flow, helpers and Side chat |
| `chat` | Message tree, sessions, attachments, artifacts and their sandbox, files, memory, export |
| `code` | Projects, the three workspaces (in memory, Node in the browser, the helper), tools, permissions, checkpoints |
| `browser`, `computer` | The pages Atlas can use, in a frame and in real Chrome |
| `changes`, `plan`, `side`, `terminal`, `work`, `workbench` | What is behind the panes, for Chat and Code alike |
| `handoff`, `projects` | From Chat to Code and back; projects both share |
| `research`, `skills`, `python`, `mcp`, `voice`, `ask` | Research, recipes, Python in the browser, connectors, voice, Ask Atlas |
| `catalog` | The list of models. `models.ts` holds what is written by hand and what ships with the app; `sync/` renews it from the providers once a day |
| `news`, `learn`, `compare`, `flow`, `bench`, `eval`, `cost`, `playground` | One for each page |
| `auth`, `billing`, `quota`, `keys`, `crypto`, `supabase` | Accounts, plans, limits, keys |
| `design` | The rules of `DESIGN.md` that a test can check |

## Where things are kept

| Place | What |
|---|---|
| IndexedDB `atlas-chat` | Chats and the files made in them |
| IndexedDB `atlas-code` | Code projects, tasks and checkpoints |
| IndexedDB `atlas-agent` | Files of projects, saved results, memories |
| IndexedDB `atlas-crypto` | The key that people's own provider keys are encrypted with |
| `localStorage` | Settings and small lists: the stores in `lib/store/` |
| Supabase, optional | Accounts, chats on every device, plans and use. Rows belong to their owner (row level security) |

The lists of models and stories are kept by the server, on disk or in Supabase, and renewed when they are old. `POST /api/v1/catalog/sync` and `/api/v1/news/sync` do it on a timetable, behind a secret.

## Who may do what

- `middleware.ts` lets everybody into the pages, and only admins into `/admin`. `SIGN_IN_FOR_TOOLS` in the same file would ask for an account everywhere.
- `ATLAS_REQUIRE_AUTH` guards the server's own keys: `off` for a private installation, `operator` to ask for an account where the host pays, `all` for every call.
- Plans and their limits are in `lib/billing/`. The price page shows with `NEXT_PUBLIC_ATLAS_PRICING=1`.
- In Code, `lib/code/engine/permissions.ts` decides what needs a yes. Protected files and a push always do.

## Settings of the server

`.env.example` names every variable and says what it is for. `npm run doctor` shows which are set.

## Tests

- **Unit tests** stand beside what they test. `*.test.ts` run in Node, `*.test.tsx` in jsdom.
- **Browser tests** in `e2e/` need a production build. The model is scripted (`e2e/fixtures.ts`), so they cost nothing and always say the same. `design.spec.ts` opens every page at three widths, in dark and light, and fails on cut text, sideways scrolling, errors and accessibility faults.
- **Rules for the design** in `lib/design/rules.test.ts` fail on capital-letter labels, stray colours and the like.
- `scripts/agent-probe.mjs` tries the free models themselves.

## What it cannot do

- **Go on with the browser closed.** Tasks run in the browser; scheduled tasks and shared pages would need a server of their own.
- **Reach every page.** A web page that forbids frames opens only in Chrome through the helper.
- **Install native packages in the browser.** Those need the helper too.
- **Keep a task going in Safari while you visit other pages.** Safari protects `/code` alone, so leaving it loads a new page.
