import { TerminalBus } from "@/lib/terminal/bus";
import { Terminals } from "@/lib/terminal/terminals";

/** Of the project that is open: the person's own terminals. */
export const codeTerminals = new Terminals();
/** What Atlas and the project's checks run in it. */
export const atlasBus = new TerminalBus();
