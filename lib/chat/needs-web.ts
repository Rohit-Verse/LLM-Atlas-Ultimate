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

const TELLS =
  /\b(pages?|(web ?)?sites?|reports?|articles?|decks?|presentations?|slides?|quiz(zes)?|briefs?|posts?|essays?|infographics?|posters?|guides?|explainers?|cards?|overviews?|summar(y|ies)|documents?|lessons?|games?|apps?)\s+(about|on|explaining|comparing|covering)\s+(?!(me|us|my|our|it|this|that|these|those|the (page|site|screen|web)|mobiles?|phones?|github|netlify|vercel)\b)/i;
const KNOWN = /\b(explain(s|ing)?|histor(y|ical)|timeline of|guide to|comparisons?|compar(e|es|ing)|facts?|statistics|real(-world)? (data|numbers|figures|prices)|research|market|biograph(y|ies)|who (is|was|were))\b/i;

/**
 * Whether something that is to be made has to be true, and not only good.
 *
 * A page about volcanoes is worth nothing if its facts are wrong; a counter or
 * a landing page for a bakery has none. With a search at hand all the same, a
 * small model looked up how a button adds one.
 */
export const restsOnFacts = (text: string): boolean => needsWeb(text) || TELLS.test(text) || KNOWN.test(text);
