import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * Vercel's Hobby plan refuses a whole deployment when one job runs more often
 * than once a day. That kept the site on an old version twice. What has to
 * happen every hour belongs in .github/workflows/news-sync.yml.
 */
it("asks Vercel for no job more often than once a day", () => {
  const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
  const often = crons.filter(({ schedule }) => !/^\d+ \d+ /.test(schedule));
  expect(often).toEqual([]);
});
