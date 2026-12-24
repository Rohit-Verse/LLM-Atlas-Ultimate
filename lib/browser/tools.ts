import { z } from "zod";
import type { AgentBrowser, Said } from "./agent";

/**
 * The browser, as a model is given it: open, look, act, run code.
 *
 * Four, in plain words, because the models that need them most are the small
 * ones. Each understands more than it says it takes: which button is meant can
 * be a mark, its name or a selector, under any of the names other agents use.
 */

const screen = z.enum(["computer", "tablet", "phone"]).optional();
const text = z.union([z.string(), z.number(), z.boolean()]).transform(String).optional();
const ACTIONS = ["click", "type", "select", "press", "hover", "scroll", "drag", "wait"] as const;
type Action = (typeof ACTIONS)[number];
/** What others call the same. */
const MEANS: Record<string, Action> = { tap: "click", press_button: "click", double_click: "click", fill: "type", input: "type", write: "type", enter_text: "type", choose: "select", select_option: "select", key: "press", press_key: "press", keypress: "press", sleep: "wait", move: "hover", scroll_to: "scroll" };

interface BrowserTool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  /** What it understands. */
  schema: S;
  /** What the model is told it takes. */
  offered: z.ZodType;
  run: (input: z.output<S>, b: AgentBrowser) => Promise<Said>;
}
const tool = <S extends z.ZodType>(t: BrowserTool<S>): BrowserTool<S> => t;

const open = tool({
  name: "browser_open",
  description:
    "Open a page of what you are making in a real browser that only you use, and see what it shows: its text, everything that can be used with a mark such as [e3], and any errors. " +
    "Without page it opens the start page, and starts the project's server when it needs one. After changing files, open it again to see the result.",
  schema: z.object({ page: z.string().max(2_000).optional(), url: z.string().max(2_000).optional(), path: z.string().max(2_000).optional(), screen }),
  offered: z.object({
    page: z.string().optional().describe("A file such as about.html, an address such as /login, or a web address to read. Leave it out for the start page."),
    screen: z.enum(["computer", "tablet", "phone"]).optional().describe("How large the screen is. Try phone too when layout matters."),
  }),
  run: (i, b) => b.open(i.page ?? i.url ?? i.path, i.screen),
});

const look = tool({
  name: "browser_look",
  description: "Look at the page that is open, as it is now. With find you see only the parts with these words, with console what the page logged and which requests it made.",
  schema: z.object({ find: z.string().max(200).optional(), console: z.boolean().optional(), what: z.string().optional() }),
  offered: z.object({
    find: z.string().optional().describe("Show only lines that contain these words."),
    console: z.boolean().optional().describe("Show the console and network log instead."),
  }),
  run: (i, b) => b.look({ find: i.find || undefined, console: i.console || /console|network/.test(i.what ?? "") }),
});

const act = tool({
  name: "browser_act",
  description:
    "Use the page that is open as a person would, one step at a time. You are told what changed on the page, or that nothing happened. " +
    'Examples: {"action":"click","target":"Add"}, {"action":"type","target":"e4","text":"Milk"}, {"action":"press","text":"Enter"}.',
  schema: z
    .object({ action: z.string().optional(), target: text, text, ref: text, element: text, selector: text, value: text, key: text })
    .transform((i) => {
      const target = i.target ?? i.ref ?? i.element ?? i.selector;
      const words = i.text ?? i.value ?? i.key;
      const said = (i.action ?? "").toLowerCase().trim();
      const action = (ACTIONS as readonly string[]).includes(said) ? (said as Action) : (MEANS[said] ?? (i.key ? "press" : words !== undefined ? "type" : "click"));
      return { action, target, text: words };
    }),
  offered: z.object({
    action: z.enum(ACTIONS),
    target: z.string().optional().describe("What to use: its mark, such as e3, or what it is called, such as Add. Not needed for press, scroll and wait."),
    text: z.string().optional().describe("type: the words. select: the choice. press: the key, such as Enter. scroll: down, up, top or bottom. drag: where to. wait: milliseconds."),
  }),
  run: (i, b) => b.act(i),
});

const run = tool({
  name: "browser_eval",
  description: "Run JavaScript in the page that is open and get what it comes to. For what cannot be seen from outside: a value in a variable, a computed style, what is stored. It does not change your files.",
  schema: z.object({ code: z.string().max(20_000).optional(), expression: z.string().optional(), script: z.string().optional() }),
  offered: z.object({ code: z.string().describe("An expression, such as getComputedStyle(document.body).color, or statements that end with return.") }),
  run: async (i, b) => {
    const code = i.code ?? i.expression ?? i.script;
    return code?.trim() ? b.run(code) : { content: "code is required.", isError: true };
  },
});

/** So many uses in one turn, and it is time to go by what is known. */
export const MOST_USES = 60;
const uses = new WeakMap<AgentBrowser, number>();

/* eslint-disable @typescript-eslint/no-explicit-any -- four different inputs */
export const BROWSER_TOOLS: BrowserTool<any>[] = [open, look, act, run].map((t: BrowserTool<any>) => ({
  ...t,
  async run(input, b) {
    const n = (uses.get(b) ?? 0) + 1;
    uses.set(b, n);
    if (n > MOST_USES) return { content: `You used the browser ${MOST_USES} times in this turn, and that is all there is. Go by what you know now, and say what you could not check.`, isError: true, display: "used up" };
    return t.run(input, b);
  },
}));

/* eslint-enable @typescript-eslint/no-explicit-any */
export const isBrowserTool = (name: string): boolean => name.startsWith("browser_");
