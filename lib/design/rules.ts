/**
 * The rules of `DESIGN.md` that a machine can check.
 *
 * Each says what to do instead, because that is what whoever broke it wants to
 * know. Comments are removed before a file is read.
 */

export interface Rule {
  id: string;
  instead: string;
  test: (source: string) => boolean;
}

/** Every string and template in a file: that is where class names and words are. */
const strings = (s: string) => s.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? [];

export const withoutComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;{}(,])\/\/.*$/gm, "$1");

export const RULES: Rule[] = [
  {
    id: "capitals",
    instead: "Write labels in sentence case, without wide spacing.",
    test: (s) => strings(s).some((x) => /(^|[\s"'`:])uppercase\b|\btracking-(legend|wide|wider|widest|\[0?\.\d+em\])/.test(x)),
  },
  {
    id: "stray-colour",
    instead: "Use a colour from the theme, so it follows light and dark.",
    test: (s) => strings(s).some((x) => /(^|[^\w&/])#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})\b(?![\w-])/i.test(x)),
  },
  {
    id: "small-serif",
    instead: "The wide letters are for titles: text-title, text-headline or larger.",
    test: (s) => strings(s).some((x) => /\bfont-display\b/.test(x) && /(^|[\s"'`])text-(2xs|xs|sm|base|body|lg|xl)\b/.test(x)),
  },
  {
    id: "dots",
    instead: "Join facts with a comma, or give each its own place.",
    test: (s) => / · |>\s*·\s*</.test(s),
  },
  {
    id: "arrows",
    instead: "Leave the arrow out of a link or button: the words say where it goes.",
    test: (s) => /[A-Za-z]\s*(→|&rarr;)\s*(<|"|'|`|$)/m.test(s),
  },
  {
    id: "glass",
    instead: "Give a floating surface its own colour and one shadow.",
    test: (s) => strings(s).some((x) => /(^|[\s"'`:])(glass|backdrop-blur(-\w+)?)\b/.test(x)),
  },
  {
    id: "waits-to-show",
    instead: "Show content at once. Move something only when it changes.",
    test: (s) => /whileInView|<Reveal\b|initial=(\{\{\s*opacity:\s*0|"hidden")/.test(s),
  },
];

// ---------------------------------------------------------------------------
// Chart colours

type Lab = readonly [number, number, number];
type Linear = readonly [number, number, number];

const toLinear = (hex: string): Linear => {
  const n = parseInt(hex.slice(1), 16);
  return [16, 8, 0].map((s) => {
    const c = ((n >> s) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as unknown as Linear;
};

const oklab = ([r, g, b]: Linear): Lab => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

/** How a colour looks to someone without red or without green cones (Machado and others, 2009). */
const SEEN_AS: Record<"everyone" | "no red" | "no green", readonly (readonly number[])[]> = {
  everyone: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  "no red": [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  "no green": [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};

const seenAs = (c: Linear, m: readonly (readonly number[])[]): Linear =>
  m.map((row) => Math.min(1, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2]))) as unknown as Linear;

/** The smallest difference between neighbours in the order, over all ways of seeing. About 2 is just visible. */
export function closestPair(hexes: string[]): { eyes: string; pair: string; distance: number } {
  let worst = { eyes: "", pair: "", distance: Infinity };
  for (const [eyes, m] of Object.entries(SEEN_AS)) {
    const labs = hexes.map((h) => oklab(seenAs(toLinear(h), m)));
    for (let i = 1; i < labs.length; i++) {
      const distance = 100 * Math.hypot(...labs[i].map((v, k) => v - labs[i - 1][k]));
      if (distance < worst.distance) worst = { eyes, pair: `${hexes[i - 1]} ${hexes[i]}`, distance };
    }
  }
  return worst;
}

export function contrast(a: string, b: string): number {
  const light = (h: string) => {
    const [r, g, bl] = toLinear(h);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
