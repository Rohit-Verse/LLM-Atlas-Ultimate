/**
 * Whether a message needs something newer than a model can know.
 *
 * Only for models that cannot call a search themselves. Those that can decide
 * on their own, and better: they see the whole conversation.
 */
const NOW =
  /\b(today|tonight|yesterday|tomorrow|right now|this (morning|week|month|year)|latest|newest|recent(ly)?|current(ly)?|up to date|breaking|news|weather|forecast|(stock|share) price|exchange rate|release date|who won|20(2[5-9]|[3-9]\d))\b/i;
const LOOK = /\b(search|google|look (it |this |that |them )?up|on the web|online|with (sources|links)|cite)\b/i;
const LINK = /\bhttps?:\/\/\S+/i;

export const needsWeb = (text: string): boolean => NOW.test(text) || LOOK.test(text) || LINK.test(text);
