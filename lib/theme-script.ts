/** Where the choice is kept. Also in the browsers of those who chose before `lib/theme.ts` was there. */
export const THEME_KEY = "theme";
export const COMPUTER_IS_LIGHT = "(prefers-color-scheme: light)";

/** Runs before anything is painted, so that no page starts in the wrong colours. */
export const THEME_SCRIPT = `(function(){var c;try{c=localStorage.getItem("${THEME_KEY}")}catch(e){}var t=c==="light"||(c==="system"&&matchMedia("${COMPUTER_IS_LIGHT}").matches)?"light":"dark",r=document.documentElement;r.classList.add(t);r.style.colorScheme=t})()`;
