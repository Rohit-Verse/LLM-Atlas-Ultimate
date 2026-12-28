/**
 * Finds the detail at which this machine keeps up. The landscape is drawn with
 * every picture the screen shows, and one that takes too long makes the whole
 * page stutter: its menus and its scrolling, not only the land.
 */

/** Judged over so many pictures in a row. */
const RUN = 24;
/** Longer than this from one picture to the next, and one in three is being missed. */
const TOO_LONG = 23;
const LEAST = 0.45;

export interface Pace {
  /** 1 and less. Stays where it was once found, for every landscape of this visit. */
  readonly detail: number;
  /** Even the least detail is too much: let it stand still. */
  readonly tired: boolean;
  /** One picture after another, `step` milliseconds apart. True when the detail has just changed. */
  after: (step: number) => boolean;
  /** The next picture does not follow on the last one. */
  pause: () => void;
}

let detail = 1;
let tired = false;

export function createPace(): Pace {
  let steps: number[] = [];
  return {
    get detail() {
      return detail;
    },
    get tired() {
      return tired;
    },
    after(step) {
      if (tired) return false;
      steps.push(step);
      if (steps.length < RUN) return false;
      // The middle one: a page that is just being built holds up a few, and that says nothing about drawing.
      const usual = steps.sort((a, b) => a - b)[RUN >> 1];
      steps = [];
      if (usual <= TOO_LONG) return false;
      if (detail <= LEAST) {
        tired = true;
        return false;
      }
      detail = Math.max(LEAST, detail * 0.72);
      return true;
    },
    pause() {
      steps = [];
    },
  };
}

/** For tests. */
export function resetPace(): void {
  detail = 1;
  tired = false;
}
