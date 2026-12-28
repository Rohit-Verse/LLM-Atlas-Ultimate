# LLM Atlas

**Every AI model, on one map.** Ask a question, compare the answers, or build an app, in one place that you can host yourself. It starts free: with one free provider key everything works, and nobody needs an account.

## What is in it

| | |
|---|---|
| **Chat** | Answers with sources, tables, charts and small interactive drawings. Reads PDFs, spreadsheets and pictures, makes Excel, Word, PDF and PowerPoint files, builds web pages and repairs them. Research with a plan you can change, a council of three models, memory, skills, connectors, voice |
| **Code** | A coding agent for real projects, in the browser (Node and Python) or in a folder on your computer. It plans, edits, runs commands and tests, opens the page it made, and repairs what fails |
| **Panes, in both** | Preview, Browser, Changes, Terminal, Plan, Side chat, Files and Background |
| **Models** | A map by price and ability, a list, a page for each model |
| **Compare** | One question to several models, side by side, with a merged answer |
| **News** | AI news from first-party, research and press sources, joined into stories |
| **Learn** | 32 short lessons with things to try, from the first token to a system you can run |
| **Projects** | Instructions, files, chats and coding tasks that belong together |
| **More** | Cost, Playground, Prompts, Flow, Bench and an API for every model |

A chat can go on in Code with everything it holds, and a task can be discussed in Chat. Ask Atlas (Ctrl+J) stands beside every page, and Ctrl+K finds everything.

## Start

```bash
npm install
cp .env.example .env.local     # add one provider key
npm run dev                    # http://localhost:3000
```

One of these is enough. The first three are free:

```bash
NVIDIA_API_KEY=...        # https://build.nvidia.com
GROQ_API_KEY=...          # https://console.groq.com/keys
GOOGLE_API_KEY=...        # https://aistudio.google.com/apikey
OPENROUTER_API_KEY=...    # https://openrouter.ai/keys
LOCAL_BASE_URL=http://localhost:11434/v1   # Ollama, vLLM or llama.cpp, when it is running
```

`npm run doctor` says which providers are set up and whether they answer. It prints no keys.

People can also bring keys of their own under Settings, Models and keys. Those stay encrypted in their browser and travel with each request; the server neither keeps nor logs them.

### Your own computer

For your own folder, programs, servers and a Chrome window Atlas can use:

```bash
npm run runner -- --root C:\path\to\your\project
```

It answers to this computer only, asks before it touches protected files, and always asks before a push.

## Hosting it for others

- Set `ATLAS_REQUIRE_AUTH=operator`, so that only people who are signed in use your keys. Without it anybody who finds the address can.
- Accounts need Supabase: [docs/auth-setup.md](docs/auth-setup.md). Without it everything is kept in the browser.
- Web search is much better with a key: `BRAVE_SEARCH_API_KEY`, `TAVILY_API_KEY` or `EXA_API_KEY`.
- Code runs Node in the browser through StackBlitz WebContainers. Commercial use needs a licence from them.

## Working on it

```bash
npm run verify      # types and unit tests, as CI runs them
npm run build       # a production build
npm run test:e2e    # browser tests
```

- [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md): how the code is laid out
- [DESIGN.md](DESIGN.md): how it looks, and the rules a test checks
- [docs/agent-core.md](docs/agent-core.md): the engine behind Chat and Code
- [CONTRIBUTING.md](CONTRIBUTING.md): branches, commits and releases

`main` is what production runs. Found a security problem? Please report it privately, see [SECURITY.md](SECURITY.md).

The certificate in Learn is one of this app, and not of any university.

## License

[MIT](LICENSE)
