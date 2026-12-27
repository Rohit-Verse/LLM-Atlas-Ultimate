# The agent core

Atlas has three surfaces where a model can use tools: **Chat** (`/chat`), **Code** (`/code`) and
**Ask Atlas** (the dock on every workspace page, plus voice mode). They all run on one engine,
`lib/agent-core/`. This page explains what that engine does, what each surface adds on top,
and where to make a change so that it reaches all three.

```
Surfaces      Chat                      Code                         Ask Atlas · voice
              lib/chat/session/         lib/code/engine/turn.ts      lib/agent/ask-turn.ts
                     └────────────────────────┬───────────────────────────┘
Agent core    lib/agent-core/   loop.ts · gate.ts · types.ts · snapshots.ts · protocol/
                                              │
Environments  chat sandbox (IndexedDB workspace + Pyodide worker)
              Code: WebContainer · in-memory · local runner (runner/atlas-runner.mjs)
                                              │
Gateway       lib/router/   any provider · tool-call streaming · text-protocol tools · failover
```

The core is plain TypeScript. It does not use React, the DOM, `fetch` or the catalog. Everything
that touches the outside world is passed in, so the whole engine runs under the node test project.

## The loop — `lib/agent-core/loop.ts`

```ts
runAgentLoop(messages: LoopMessage[], deps: AgentLoopDeps, emit?: (ev: AgentEvent) => void)
  : Promise<AgentLoopResult>
```

Each round streams one model response. If the model asked for tools, the loop runs them, adds
the results to the conversation and streams again. It stops when the model answers without a
tool call, when a cap is reached, or when `shouldStop` returns a reason.

The caller supplies:

| `deps` member | What it is for |
|---|---|
| `stream(messages, tools?)` | One model request. Yields `WireEvent`s, the router's SSE events. |
| `runTool(name, args, callId)` | Runs one call. Should only throw on abort. Usually wrapped in `withGate`. |
| `toolDefs` | Tools to offer. An empty list means a single plain answer. |
| `maxRounds`, `maxContinuations` | Caps on tool rounds, and on resuming after an output-length cut. |
| `shouldStop()` | Budget check before each round. Chat's `BuildBudget` and Ask's sub-agent cap use it. |
| `trimTranscript(convo, boundary)` | Shrinks old tool results during a run (`lib/chat/transcript-trim.ts`). |
| `isConcurrencySafe(name, args)` | Calls that may run together. Reads and searches qualify; writes never do. |
| `isFreeCall(name)` | Bookkeeping calls (checklist, questions) that don't use up rounds. `MAX_FREE_ROUNDS` bounds them. |
| `drainSteering()` | Messages the user sent mid-run, added at a round boundary. |
| `parts` | An array filled in place with the turn's ordered parts while it runs. |
| `signal` | Abort. Checked between rounds and between tools. |

Behaviour every surface gets:

- **Ordered parts.** A turn is recorded as `MessagePart[]` (thinking, text, tool, image) in
  the order it happened. Text written before a tool call is kept as its own part, not thrown
  away. A tool call and its result are one part.
- **Parallel calls.** A run of consecutive concurrency-safe calls runs together, up to
  `maxParallel` at once. Results still go back to the model in the order the calls were made.
- **No half-written calls.** A call cut off by the output limit gets an error result. It is
  never run on incomplete arguments.
- **Continuation.** A reply cut off by `finish_reason: "length"` is resumed and stitched at
  the seam (`lib/chat/continuation.ts`).
- **Capability fallback.** If a route rejects tools, the loop retries without them and reports
  a `capability` event.
- **Final round.** When the round cap or a stop is hit, the model gets one more request, with
  no tools and `NO_MORE_TOOLS_NOTE`, so it answers with what it has instead of ending silently.

`emit` receives `AgentEvent`s, which are **deltas**: `text` (with the round's whole text so
far in `content`), `thinking`, `tool_writing`, `tool_call`, `tool_start`, `tool_result`,
`round_end`, `usage`, `sources`, `continue`, `context`, `capability`, `tool_protocol`, `meta`,
`steering` and `error`.

### Snapshots — `lib/agent-core/snapshots.ts`

Most UI code wants the running total rather than deltas: "the answer so far", "every call so
far". `snapshotEvents(callbacks)` turns the event stream into those callbacks:

```ts
await runAgentLoop(messages, deps, snapshotEvents({
  onText: (whole) => paint(whole),
  onToolCalls: (calls) => paintCalls(calls),
  onUsage: (u) => charge(u),
}));
```

Chat's turn and its repair turn use it. Code's turn and Ask's turn read the events directly.

## The gate — `lib/agent-core/gate.ts`

`withGate(runTool, options)` wraps a tool runner so that every call goes through the same steps
in a fixed order:

```
deny  →  pre-hook  →  ask  →  run  →  post-hook
```

- `decide(name, args)` returns `"allow"`, `"ask"` or `"deny"`. Each surface has its own rules
  (see below).
- `requestApproval(name, args, callId)` asks the user. If it is not provided, an `"ask"`
  decision is refused. A surface that cannot ask fails closed.
- Every refusal goes back to the model as an error result that says why. Nothing is thrown, so
  the model can try another approach.

## Tool calling on any model — `lib/agent-core/protocol/` and `lib/router/`

Some routes have no reliable native function calling. For those, the router puts the tool
definitions into the prompt and parses calls back out of the text stream (`text-tools.ts`). The
router does this, not the loop, because only the router knows which route answered after a
failover. A request asks for this with `toolProtocol: "native" | "auto" | "text"`. Chat learns
per model which one works (`lib/chat/tool-support.ts`) and remembers it.

The router also gives tool calls ids when a provider leaves them out, and it streams
`tool_call_start` / `tool_call_delta` events, so a call shows up while it is still being written.

Free models that can do agent work are an ordered list in `lib/catalog/agent-tier.ts`,
checked against what is available live. The synthetic `auto-free` model resolves to the best
one, and `scripts/agent-probe.mjs` is the manual conformance probe.

## The three surfaces

### Chat — `lib/chat/session/`

| File | Role |
|---|---|
| `prepare-turn.ts` | Builds the request: system prompt, history, attachments, tools offered, budget. |
| `tool-runner.ts` | `makeChatToolRunner`: executes chat tools (search, fetch, Python, artifacts, workspace, skills, MCP, sub-agents) behind `withGate`. |
| `run-turn.ts` | Runs the loop with `snapshotEvents`, paints the message while it streams, saves it with its `parts`, and retries with backoff. |
| `repair-turn.ts` | A one-tool turn that fixes an artifact which failed to build. |
| `run-store.ts`, `inflight.ts` | Keep a run alive outside React, so switching conversations doesn't stop it. |

Gate rules: `lib/tools/policy.ts` (`decideToolApproval`, `gatedInChat`). Atlas's own write and
spend tools ask. Connector tools are gated by the MCP bridge (`lib/mcp/bridge.ts`).

### Code — `lib/code/engine/turn.ts`

`runCodeTurn` runs the loop, then **verifies**: it finds the project's checks
(`lib/engine/verify.ts`) and runs them. If they fail it sends the failures back for at most
`MAX_FIX_ATTEMPTS` (2) more attempts. It can then run a reviewer on a second model against the
real diff. The result is a `TurnReport`.

- Tools: `lib/code/tools/` (`read_file`, `write_file`, `edit_file`, `multi_edit`, `glob`,
  `grep`, `bash`, `git` on a local folder, `todo_write`, `task`, `ask_user`, `exit_plan_mode`,
  `run_python`), plus chat's web, skill and MCP tools (`engine/external.ts`).
- Gate rules: `engine/permissions.ts`. `decide(mode, name, policy, …)` covers the modes `ask`,
  `acceptEdits`, `plan` and `auto`, per-tool rules and `bash(<prefix>:*)` command rules.
  Reading git never asks, and `git push` always asks.
- Environments implement `Workspace` (`lib/code/workspace.ts`): WebContainer, an in-memory
  fallback, or a folder on disk through the local runner (`lib/code/env/local-runner.ts`).
  `SECURITY.md` has the runner's threat model. Everything its programs print comes down one
  stream for the page (`lib/computer/runner.ts`), because a browser opens only six connections
  to an address. `lib/computer/chrome.ts` is the door to the Chrome window: it gives the browser
  tools a `PageLine` like that of a frame, and asks the person what only they may decide.

### Ask Atlas and voice — `lib/agent/ask-turn.ts`

`runAskTurn` first retrieves from the knowledge graph (`lib/graph/retrieve.ts`) so the model
starts with the facts. It then runs the loop with Atlas's read tools and records parts, which
the dock renders with chat's `TurnSteps`. `spawn_subagents` is backed by the typed, budgeted
fan-out in `lib/orchestra/run.ts`, and its progress feeds the console panel through
`useGraphStore`.

Gate rule: a tool that writes or spends (`needsApproval` in `lib/tools/spec.ts`) asks.
Sub-agents go through the same gate. The dock asks with an inline card. Voice asks out loud
and can approve a small allow-list on its own (`AUTO_APPROVE` in
`lib/hooks/use-voice-session.ts`). On `/chat`, voice sends ordinary chat turns instead
(`components/chat/voice-runner.ts`).

## Where to make a change

| You want to… | Change |
|---|---|
| Change how every surface loops, runs tools in parallel or recovers | `lib/agent-core/loop.ts`, with a test in `loop-harness.test.ts` or `loop.test.ts` |
| Change the order of approval checks | `lib/agent-core/gate.ts` (`gate.test.ts`) |
| Add a chat tool | `lib/chat/tools.ts` (definition and executor), and its class in `lib/tools/spec.ts` |
| Add a Code tool | `lib/code/tools/index.ts`, then its permission class in `engine/permissions.ts` |
| Give the dock a tool | Make it available to `toolDefsFor` and turn it on in `DEFAULT_AVAILABILITY` in `ask-turn.ts` |
| Support a provider's tool-call quirks | `lib/router/index.ts`, or `protocol/text-tools.ts` for markup parsing |

## Tests

- `lib/agent-core/loop-harness.test.ts`: chat's original loop tests, run through
  `snapshotEvents` against the core. They are the regression harness for the loop.
- `lib/agent-core/loop.test.ts`: parts, parallel batches, steering, truncated calls.
- `lib/agent-core/gate.test.ts`: the gate order and fail-closed behaviour.
- `lib/chat/session/*.test.ts`: whole chat turns with a scripted model stream and
  `fake-indexeddb`.
- `lib/code/engine/turn.test.ts`: edit → verify → fix → checkpoint → rewind.
- `lib/agent/ask-turn.test.ts`: the dock's fan-out, approvals and parts.
- `lib/code/env/runner.test.ts`, `local.test.ts`: the runner's auth, path confinement and git rules, against a real folder.
