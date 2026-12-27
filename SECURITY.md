# Security policy

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Use GitHub's private reporting instead:
[**Report a vulnerability**](https://github.com/RohitSinghMcKvian/LLM-Atlas-Ultimate/security/advisories/new).
It is private between you and the maintainers until a fix is published.

Please include what the issue is, how to reproduce it, and what an attacker
could actually do with it. A proof of concept helps, but a clear description of
the flaw is worth more than a working exploit.

You will get an acknowledgement within a few days. This is a small project — if
you have not heard back within a week, feel free to nudge the report.

## Supported versions

Only the latest release, and `main`. This project deploys continuously; fixes
land on `main` and go out with the next release rather than being backported.

## What this project handles

Worth knowing before you look, because it determines what counts as a
vulnerability here.

**Two kinds of credential, treated differently by design:**

- **Operator keys** (`NVIDIA_API_KEY`, `GROQ_API_KEY`, `GOOGLE_API_KEY`,
  `OPENROUTER_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) are read **server-side only**
  from the environment. The client is only ever told a boolean — whether a
  provider is configured — never a value. Anything that leaks a value to the
  browser, a log, or an API response is a vulnerability.
- **BYOK user keys** are the end user's own OpenRouter key. They are stored in
  that user's browser and forwarded per request as a header. They are never
  persisted server-side and never logged. Anything that stores, logs, or echoes
  one is a vulnerability.

Upstream error bodies are scrubbed for credential-shaped strings before they are
surfaced (`scrubSecrets`, `lib/router/index.ts`). A path that returns an
unscrubbed upstream body is a vulnerability.

**Also in scope:**

- Anything letting one user read another user's conversations, projects or
  memory. Row-level security is enforced in Postgres — see
  `supabase/migrations/`.
- Server-side request forgery through a provider base URL override.
- Escapes from the artifact sandbox (`/code`) into the host page or the network.
- Auth bypass, privilege escalation to an `owner` role, or session fixation.
- The MCP server endpoint (`/api/v1/mcp/server`) exposing anything beyond public
  catalog data. It is read-only and public-data-only by design, and off unless
  explicitly enabled.

**Not vulnerabilities:**

- API routes are unauthenticated by design and serve public data — the catalog,
  benchmarks, pricing, news. That is the product.
- The MCP server being reachable when the operator has deliberately enabled it.
- Rate limits being reachable on free provider tiers.
- A key you put in your own `.env.local` being readable by code running on your
  own machine.

## The local runner

`runner/atlas-runner.mjs` lets Atlas Code work on a folder on the user's own
computer. It is the one part of Atlas that can change files on disk and run
commands outside a sandbox, so it has its own threat model.

**What it protects, and from whom.** The asset is the user's computer: every
file outside the chosen folder, and the ability to run programs. The runner is
started by the user, by hand, for one folder. The attackers considered are:

1. **Another program or person on the network.** The runner binds `127.0.0.1`
   only, so it is not reachable from another machine.
2. **Any web page the user visits.** A page can send requests to `127.0.0.1`.
   Three checks stop it:
   - every request must carry the **pairing token**, 24 random bytes printed at
     start-up and compared in constant time; a page has no way to learn it;
   - a request from a browser must come from an **allowed origin** (Atlas's own
     address; `--origin` adds more), checked before the token;
   - the **Host header** must name this machine (`127.0.0.1`, `localhost` or
     `[::1]` with the runner's port), which defeats DNS rebinding: a page on a
     hostile name that resolves to `127.0.0.1` still sends that name in Host.
3. **The model.** Model output is untrusted: a prompt injection in a file or a
   web page can steer it. The runner confines what any request can reach:
   - every path is resolved against the folder and checked by its **real path**
     (`realpath` of the nearest existing ancestor), so `..`, absolute paths,
     drive letters and symlinks or junctions that lead out are refused;
   - the folder listing never follows symlinks;
   - `.git` internals cannot be written through the file API;
   - git runs **without a shell**, limited to a fixed list of subcommands, and
     options that point git elsewhere or run another program (`-c`, `-C`,
     `--git-dir`, `--work-tree`, `--exec-path`, `--upload-pack`, …) are refused;
   - `--read-only` refuses every write, delete, command and git change;
     `--no-exec` allows file edits but no commands.

   In Atlas itself, commands follow the permission mode (Ask asks before every
   command) and command rules cover one command family (`npm test`, any
   arguments). Some things ask every time, in every mode and whatever was
   allowed before (`alwaysAsks` in `lib/code/engine/permissions.ts`): a push, a
   release or another command that publishes, also inside quotes; writing files
   that decide what runs (`.git`, `.husky`, workflows, `.npmrc`, …); reading or
   writing files that hold keys (`.env`, `.ssh`, `*.pem`, …). A search never
   shows what is in a file of keys unless that very file is searched.

**Programs, servers and pages.** What a page of Atlas starts is tied to one
open connection of that page and ends with it (`runner/programs.mjs`). A server
of the user's is shown inside Atlas through a pass-through on a port of its own
(`runner/preview.mjs`): it listens on this computer only, answers no other host
name, adds the script Atlas looks at pages with, and relaxes only the headers
that would keep the page out of a frame. Pages Atlas sends to be opened in
Chrome are served the same way, without any file whose name starts with a dot.

**The Chrome window** (`runner/chrome.mjs`) is the installed Chrome with a
profile of its own in `~/.atlas/chrome`: the user's usual tabs, passwords and
history are not in it, and sign-ins made there stay there between runs. It is
steered through a pipe that only the runner holds, never a debugging port. The
runner offers a few operations (open an http or https address, look, act, run,
close), not the browser's whole protocol. `--no-chrome`, `--no-exec` and
`--read-only` turn it off, and it is off in Atlas until the user switches it on.
On a site that is not on this computer, in every mode:

- Atlas asks before the site is used, also when a link or a redirect leads
  there, and shows the model nothing of it before the yes. A yes covers that
  host and those under it, in that tab, until it is closed.
- it asks again before pressing what sends, buys, publishes or deletes, and
  before running code in the page;
- it never types into fields for passwords, one-time codes and cards.

Which button is weighty is told from its form and its words, so it is a safety
net and not a guarantee: a site can call its button anything. Sign in there only
to what you would let Atlas use.

**What it does not protect against.**

- **Commands are real.** With commands allowed, a command the user approves (or
  that Auto mode runs) can do anything the user's account can, including
  reaching files outside the folder. Path confinement applies to the file API,
  not to what a program does once it runs. Use `--no-exec` or `--read-only`, or
  stay in Ask mode, when that matters.
- **Code running as the user.** Anything already running on the computer can
  read the token from the runner's terminal or connect like Atlas does. The
  runner does not defend the user from their own machine.
- **A compromised Atlas page.** Script running in an allowed origin, with the
  token in that tab, can use the runner as fully as Atlas can. The token is kept
  in that tab's `sessionStorage` only (never in the project database, logs or
  the URL that stays in history), and a new token is issued each time the runner
  starts.
- **Hosted Atlas.** Reaching `http://127.0.0.1` from an `https` Atlas depends
  on the browser: Chrome needs the Private Network Access preflight (which the
  runner answers) and may ask the user for permission; Safari blocks it as
  mixed content. This has only been verified against Atlas on `localhost`.

**In scope for reports:** any way for a web page without the token to make the
runner act; any path, symlink or git argument that reaches outside the folder
through the runner's own API; the token leaking into storage, logs, URLs or
network requests other than to the runner itself.

## If you find a leaked key

If you find a live credential committed anywhere in this repository or its
history, report it privately as above and **tell us where it is — do not include
the value** in the report. It will be revoked first and removed second, in that
order, because rotation is what actually ends the exposure.
