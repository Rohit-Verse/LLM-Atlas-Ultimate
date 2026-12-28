/** The certificate as one picture file. Its colours are its own: it is printed and sent, and follows no theme. */
export function certificateSvg(v: {
  name: string;
  credentialId: string;
  gpa: number;
  lessons: number;
  issuedOn: string;
}): string {
  const esc = (s: string) =>
    s.replace(/[<>&"]/g, (c) =>
      ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!,
    );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="840" viewBox="0 0 1200 840" role="img" aria-label="Atlas certificate for ${esc(v.name)}">
  <rect width="1200" height="840" fill="#071216"/>
  <rect x="28" y="28" width="1144" height="784" rx="20" fill="none" stroke="#2C4C57" stroke-width="1"/>
  <rect x="38" y="38" width="1124" height="764" rx="14" fill="none" stroke="#F07C38" stroke-opacity="0.5" stroke-width="1"/>
  <g fill="none" stroke-linecap="round">
    <path d="M 520 196 C 543 187, 571 138, 600 111 C 629 138, 657 187, 680 196" stroke="#EFF5F3" stroke-opacity="0.28" stroke-width="2.5"/>
    <path d="M 548 172 C 564 165, 583 129, 600 108 C 617 129, 636 165, 652 172" stroke="#EFF5F3" stroke-opacity="0.5" stroke-width="2.5"/>
    <path d="M 570 148 C 579 143, 590 116, 600 100 C 610 116, 621 143, 630 148" stroke="#F07C38" stroke-width="3"/>
  </g>
  <circle cx="600" cy="100" r="7" fill="#F07C38"/>
  <text x="600" y="262" text-anchor="middle" fill="#96AEB1" font-family="Helvetica,Arial,sans-serif" font-size="18">Certificate of completion</text>
  <text x="600" y="330" text-anchor="middle" fill="#EFF5F3" font-family="Mona Sans,Helvetica,Arial,sans-serif" font-size="50" font-weight="bold">Applied LLM Engineering</text>
  <line x1="380" y1="372" x2="820" y2="372" stroke="#2C4C57" stroke-width="1"/>
  <text x="600" y="426" text-anchor="middle" fill="#96AEB1" font-family="Helvetica,Arial,sans-serif" font-size="17">awarded to</text>
  <text x="600" y="496" text-anchor="middle" fill="#EFF5F3" font-family="Mona Sans,Helvetica,Arial,sans-serif" font-size="46">${esc(v.name)}</text>
  <text x="600" y="560" text-anchor="middle" fill="#96AEB1" font-family="Helvetica,Arial,sans-serif" font-size="17">for completing ${v.lessons} lessons with an average mark of ${v.gpa.toFixed(2)}</text>
  <text x="600" y="652" text-anchor="middle" fill="#F07C38" font-family="Courier New,monospace" font-size="19" letter-spacing="2">${esc(v.credentialId)}</text>
  <text x="600" y="684" text-anchor="middle" fill="#96AEB1" font-family="Helvetica,Arial,sans-serif" font-size="13">issued ${esc(v.issuedOn)} by LLM Atlas</text>
  <text x="600" y="762" text-anchor="middle" fill="#8AA3A7" font-family="Helvetica,Arial,sans-serif" font-size="12">Given by LLM Atlas itself. Not accredited and not affiliated with any university.</text>
</svg>`;
}
