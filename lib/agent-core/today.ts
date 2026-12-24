/**
 * What day it is, for whoever is about to work.
 *
 * A model does not know it and does not say so. Asked for an offer in December
 * it dated it May, and "this week" was the week its training ended in.
 */
export const todayLine = (now: Date = new Date()): string =>
  `Today is ${now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`;
