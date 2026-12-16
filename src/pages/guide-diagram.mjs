// Guide diagrams: one figure per guide, drawn as inline SVG linework with the guide's own
// localized labels and details as real HTML text. Only numbers and punctuation appear in the art, so the
// same drawings serve every language edition. Two kinds:
//   board   — storyboard panels on a time axis (or a screen-direction axis when untimed)
//   process — request/result steps with arrows; a dashed arrow marks a reply coming back
// Art classes (styled in styles.css under .gf-art): k solid ink, p paper fill, f soft fill,
// d dim line, a accent, soft translucent accent, thin hairline, k2 heavy line.
import { esc } from "./_shared.mjs";

// ---------------------------------------------------------------- shared shapes
const cup = (x, y, solid) =>
  `<path class="${solid ? "k" : "p"}" d="M${x},${y} h20 v16 q0,4 -4,4 h-12 q-4,0 -4,-4 z"/><path d="M${x + 20},${y + 4} q8,0 8,6 q0,6 -8,6"/>`;
const parcel = (x, y, w, h) =>
  `<rect class="parcel" x="${x}" y="${y}" width="${w}" height="${h}"/><rect class="tape" x="${x + w * 0.42}" y="${y}" width="${w * 0.16}" height="${h}"/>`;
const person = (cx, cy, r) => `<circle class="p" cx="${cx}" cy="${cy}" r="${r}"/><path d="M${cx - r * 2.3},${cy + r * 4} q${r * 2.3},${-r * 2.4} ${r * 4.6},0"/>`;
const appWindow = (x, y, w, h) =>
  `<rect class="p" x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/><path d="M${x},${y + 12} H${x + w}"/><circle class="k" cx="${x + 8}" cy="${y + 6}" r="1.4"/><circle class="k" cx="${x + 14}" cy="${y + 6}" r="1.4"/>`;
// speech bubble; the tail's apex points down-left ("left") or down-right ("right") from tailX
const bubble = (x, y, w, h, tailX, tailDir) => {
  const r = 6;
  const tail = `h${-(x + w - r - (tailX + 9))} ${tailDir === "left" ? "l-9,9 v-9" : "v9 l-9,-9"}`;
  return `<path class="p" d="M${x + r},${y} h${w - 2 * r} q${r},0 ${r},${r} v${h - 2 * r} q0,${r} -${r},${r} ${tail} H${x + r} q-${r},0 -${r},-${r} v-${h - 2 * r} q0,-${r} ${r},-${r} z"/>`;
};
// paper bird, origin at its feet, facing right; beak tip sits at (22,-16)
const bird = (tx, ty, rot, legs) =>
  `<g transform="translate(${tx},${ty}) rotate(${rot})"><path class="bird" d="M-16,-10 L10,-22 L22,-16 L8,-8 z"/><path class="fold" d="M-2,-14 L4,-30 L10,-18 z"/><circle class="eye" cx="14" cy="-16" r="1.2"/><path d="${legs}"/></g>`;
const leaf = (tx, ty, rot) =>
  `<g transform="translate(${tx},${ty}) rotate(${rot})"><path class="a" d="M0,0 q22,-20 48,-8 q-22,14 -48,8 z"/><path class="thin pl" d="M2,-1 q20,-8 42,-7"/></g>`;
// folding desk lamp: base at (bx, 66); arm angle set by the head position
const lampBase = (bx) => `<rect class="p" x="${bx}" y="66" width="30" height="6" rx="1"/><path d="M${bx + 15},66 V38"/><circle class="p" cx="${bx + 15}" cy="38" r="3"/>`;
const lampHead = (hx, hy, dx, dy) => `<path class="p" d="M${hx},${hy} l${dx},${dy} l${-dy * 0.9},${dx * 0.9} l${-dx},${-dy} z"/>`;
const paper = `<path class="p" d="M20,60 h56 l8,12 h-56 z"/>`;
const pencil = (x, y) => `<path class="k" d="M${x},${y} l24,-38 l4,3 l-24,38 z"/>`;
const camera = (x, y) => `<rect class="p" x="${x}" y="${y}" width="12" height="8" rx="1.5"/><path d="M${x + 12},${y + 2} l5,-3 v10 l-5,-3"/>`;
const light = (cx, cy, r) =>
  `<circle class="p" cx="${cx}" cy="${cy}" r="${r}"/><path class="d" d="M${cx},${cy - r - 2} v-3 M${cx},${cy + r + 2} v3 M${cx - r - 2},${cy} h-3 M${cx + r + 2},${cy} h3"/>`;
const cubeMini = (x, y) => `<path class="p" d="M${x},${y} l6,-3 6,3 -6,3 z"/><path d="M${x},${y} v7 l6,3 v-7 M${x + 12},${y} v7 l-6,3"/>`;
const tag = (x, y, w) => `<rect class="p" x="${x}" y="${y}" width="${w}" height="10" rx="2"/><path class="d" d="M${x + 4},${y + 5} h${w - 18}"/><path d="M${x + w - 10},${y + 8} l7,-7 l2.5,2.5 l-7,7 z"/>`;

// ---------------------------------------------------------------- per-guide art
const ART = {
  "what-is-mcp": {
    kind: "process", back: [3],
    panels: [
      // The question and its reply use matching speech bubbles.
      `${person(34, 40, 9)}${bubble(64, 16, 86, 36, 70, "left")}<text x="107" y="42">?</text>`,
      // The AI app: a chat window whose MCP client is a plug with a cable leading out
      `${appWindow(14, 12, 132, 66)}<path class="d" d="M26,36 h48 M26,44 h34 M26,58 h42 M26,66 h26"/><rect class="p" x="98" y="40" width="24" height="18" rx="3"/><path d="M104,40 v-7 M116,40 v-7 M122,49 h24"/>`,
      // The MCP server bridges the cable to the editor's timeline
      `<path d="M0,45 h12"/><rect class="p" x="12" y="28" width="40" height="34" rx="3"/><path class="d" d="M20,40 h22 M20,47 h22 M20,54 h22"/><circle class="k" cx="45" cy="35" r="1.5"/><path d="M52,45 h30"/><rect class="p" x="78" y="40" width="10" height="10" rx="2"/>${appWindow(92, 16, 56, 58)}<rect class="f" x="98" y="36" width="20" height="8"/><rect class="f" x="120" y="36" width="22" height="8"/><rect class="f" x="98" y="48" width="44" height="8"/><rect class="f" x="98" y="60" width="44" height="6"/>`,
      // The frame count of Main Edit in the FilmCraft demo.
      ({ detail }) => {
        const counts = detail.match(/\d+/gu);
        const frames = counts?.length === 1 ? counts[0] : "✓";
        return `${bubble(10, 16, 86, 36, 78, "right")}<text x="53" y="42">${frames}</text>${person(126, 40, 9)}`;
      },
    ],
  },
  "make-a-film": {
    kind: "board", accent: null,
    panels: [
      // A wet umbrella leans by the door
      `<path d="M8,80 H152"/><path class="p" d="M104,8 h40 v72 h-40 z"/><path class="d" d="M110,16 h28 v26 h-28 z M110,50 h28 v24 h-28 z"/><circle class="k" cx="109" cy="48" r="1.8"/><g transform="translate(65,79) rotate(21)"><path class="k2" d="M0,0 V-74 a6,6 0 0 1 12,0 v3"/><path class="k" d="M0,-4 L-10,-58 Q-4,-54 0,-59 Q4,-54 10,-58 Z"/><path class="pl thin" d="M0,-12 V-56 M-5,-33 h10"/></g><ellipse class="d" cx="63" cy="83" rx="16" ry="2"/><path class="d" d="M53,57 q-5,8 0,8 t0,-8 M85,64 q-5,8 0,8 t0,-8"/>`,
      // A hand sets out two cups
      `<path d="M6,72 H154"/>${cup(34, 52, false)}${cup(100, 52, true)}<path d="M126,0 L118,26 M142,0 L134,28"/><path class="p" d="M118,26 q-10,8 -2,16 l16,4 q10,-4 2,-18 z"/><path d="M116,42 l-6,8 M122,46 l-4,7 M130,46 l-2,7"/>`,
      // The bell rings. One cup goes back
      `<path class="p" d="M20,32 q0,-16 10,-16 q10,0 10,16 l4,6 h-28 z"/><circle class="k" cx="30" cy="41" r="2"/><path class="d" d="M12,18 q-4,8 0,16 M48,18 q4,8 0,16"/><path d="M6,72 H100"/>${cup(24, 52, false)}<path d="M104,28 H154"/><path class="d" d="M110,28 v6 M148,28 v6"/><g transform="translate(96,40) rotate(-12)">${cup(0, 0, true)}</g><path class="d" d="M80,52 l8,-5 M78,62 l8,-5"/>`,
    ],
  },
  storyboard: {
    kind: "board", axis: "direction",
    panels: [
      // Wide: courier enters from the left, clerk waits behind the counter
      `<path d="M6,84 H154"/><path class="d" d="M6,52 h16 m-5,-5 l5,5 -5,5"/><circle class="p" cx="38" cy="26" r="6"/><path d="M38,32 v26 M38,58 l-8,24 M38,58 l10,24"/><path class="sleeve" d="M38,40 l12,6"/>${parcel(50, 42, 14, 11)}<rect class="f" x="96" y="54" width="58" height="30"/><circle class="p" cx="124" cy="34" r="6"/><path d="M110,54 q14,-14 28,0"/>`,
      // Insert: the right hand grips the parcel
      `${parcel(52, 32, 64, 44)}<path class="cuff" d="M28,-1 L36,24 L52,20 L50,-1"/><path class="p" d="M34,22 q-6,8 2,14 l16,2 q6,-8 0,-18 z"/><rect class="p" x="52" y="28" width="11" height="9" rx="4"/><rect class="p" x="64" y="27" width="11" height="10" rx="4"/><rect class="p" x="76" y="27" width="11" height="10" rx="4"/><rect class="p" x="88" y="28" width="10" height="9" rx="4"/><rect class="p" x="46" y="44" width="8" height="18" rx="4"/>`,
      // Medium: the parcel crosses the counter
      `<rect class="f" x="24" y="58" width="112" height="30"/><circle class="p" cx="44" cy="24" r="7"/><path d="M44,31 v27"/><path class="sleeve" d="M44,40 l26,5"/><circle class="p" cx="116" cy="24" r="7"/><path d="M116,31 v27 M116,40 l-26,5"/>${parcel(70, 38, 20, 14)}<path class="d" d="M72,30 h16 m-4,-3 l4,3 -4,3"/>`,
      // Reverse: over the courier's shoulder, the clerk receives on the right
      `<path class="d" d="M60,12 h94 M60,22 h94"/><path d="M44,74 H154"/><circle class="p" cx="108" cy="30" r="8"/><path d="M86,62 q22,-20 44,0 M94,50 l-6,8 M122,50 l-24,10"/><path class="cuff" d="M30,60 l46,-4 v6 l-46,4 z"/>${parcel(76, 54, 22, 16)}<circle class="k" cx="18" cy="36" r="12"/><path class="k" d="M0,90 q0,-30 20,-34 q18,2 20,34 z"/>`,
    ],
  },
  "video-with-claude": {
    kind: "process",
    panels: [
      // Claude Code: a terminal with the request half typed
      `${appWindow(14, 12, 132, 66)}<path d="M26,40 l6,5 -6,5"/><rect class="k" x="38" y="42" width="46" height="5" rx="1"/><rect class="k" x="88" y="40" width="6" height="9"/><path class="d" d="M26,62 h60"/>`,
      // FilmCraft: the demo timeline, four markers, one cut
      `${appWindow(14, 12, 132, 66)}<path class="d" d="M22,30 h116"/><path class="k" d="M40,27 l3,5 h-6 z M66,27 l3,5 h-6 z M92,27 l3,5 h-6 z M118,27 l3,5 h-6 z"/><rect class="f" x="22" y="36" width="58" height="10"/><rect class="f" x="80" y="36" width="56" height="10"/><rect class="f" x="22" y="50" width="58" height="8"/><rect class="f" x="80" y="50" width="56" height="8"/><rect class="f" x="22" y="62" width="114" height="8"/><path class="k2" d="M80,33 v40"/>`,
      // Preview: the last frame of one shot and the first of the next, cut between them
      `<rect class="p" x="12" y="20" width="62" height="42"/><path d="M12,48 H74 M22,48 q14,-16 30,0"/><circle class="p" cx="60" cy="32" r="4"/><rect class="p" x="86" y="20" width="62" height="42"/><circle class="p" cx="117" cy="40" r="9"/><path d="M98,62 q19,-20 38,0"/><path class="k2" d="M80,16 v50"/><path class="d" d="M43,68 v4 M117,68 v4"/>`,
      // MP4: a player, with the exported range around the cut on its progress bar
      `<rect class="p" x="18" y="14" width="124" height="54" rx="4"/><path class="k" d="M72,30 l20,11 -20,11 z"/><path class="d" d="M26,78 H134"/><path class="k2" d="M66,78 H96"/><path d="M81,73 v10"/>`,
    ],
  },
  "video-with-chatgpt": {
    kind: "process", accent: "red",
    panels: [
      // Brief: one page with a single duration bracket
      `<rect class="p" x="36" y="10" width="88" height="70" rx="4"/><rect class="k" x="48" y="22" width="40" height="5" rx="1"/><path class="d" d="M48,36 h64 M48,44 h52 M48,52 h60"/><path d="M48,68 h64 M48,64 v8 M112,64 v8"/>`,
      // Shot list: three shots laid end to end, bar length is duration (4, 6, 5 of 15)
      `<rect class="p" x="16" y="16" width="18" height="12"/><path d="M25,18 v8 M23,20 l2,-2 2,2"/><rect class="p" x="44" y="18" width="27" height="8"/><rect class="p" x="16" y="38" width="18" height="12"/><path d="M19,45 q6,-6 12,0 M25,45 v4"/><rect class="p" x="71" y="40" width="40" height="8"/><rect class="p" x="16" y="60" width="18" height="12"/><path d="M19,66 q6,-5 12,0 M25,66 v3"/><path class="d" d="M19,71 q6,4 12,0"/><rect class="p" x="111" y="62" width="33" height="8"/><path class="d" d="M44,80 H144"/>`,
      // Approval: only the middle shot is priced and chosen
      `<rect class="p" x="16" y="16" width="18" height="12"/><path class="d" d="M25,18 v8 M23,20 l2,-2 2,2"/><rect class="pd" x="44" y="18" width="27" height="8"/><rect class="p" x="16" y="38" width="18" height="12"/><path d="M19,45 q6,-6 12,0 M25,45 v4"/><rect class="k" x="71" y="40" width="40" height="8"/><path class="p" d="M116,38 h14 l8,6 -8,6 h-14 z"/><circle class="k" cx="120" cy="44" r="1.5"/><rect class="p" x="16" y="60" width="18" height="12"/><path class="d" d="M19,66 q6,-5 12,0 M25,66 v3 M19,71 q6,4 12,0"/><rect class="pd" x="111" y="62" width="33" height="8"/><path class="d" d="M44,80 H144"/>`,
      // Review: the rendered middle shot plays, the umbrella opening
      `<rect class="p" x="18" y="12" width="124" height="56" rx="4"/><path class="d" d="M34,22 l-2,6 M120,20 l-2,6 M40,42 l-2,6 M126,44 l-2,6"/><path class="a" d="M50,46 q30,-32 60,0 q-7,-3 -15,0 q-7,-3 -15,0 q-7,-3 -15,0 q-7,-3 -15,0 z"/><path d="M80,46 v16 q0,4 -4,4"/><path class="d" d="M26,78 H134"/><path class="k2" d="M55,78 H98"/>`,
    ],
  },
  "blender-mcp": {
    kind: "process", back: [3],
    panels: [
      // Client: a config with three servers, only one switched on
      `<rect class="p" x="28" y="10" width="104" height="70" rx="4"/><circle class="p" cx="42" cy="28" r="3"/><circle class="k" cx="42" cy="45" r="3"/><circle class="p" cx="42" cy="62" r="3"/><path class="d" d="M52,28 h56 M52,62 h48"/><rect class="k" x="52" y="42.5" width="60" height="5" rx="1"/><path d="M112,45 h20"/>`,
      // Add-on: Blender's viewport, the bridge toggled on in the side panel
      `${appWindow(14, 12, 132, 66)}<path class="d" d="M44,40 h38 M38,48 h50 M30,58 h66 M22,70 h82 M44,40 L22,70 M63,40 L63,70 M82,40 L104,70"/><rect class="f" x="106" y="24" width="40" height="54"/><rect class="p" x="114" y="34" width="22" height="10" rx="5"/><circle class="k" cx="131" cy="39" r="3.5"/><path class="d" d="M114,52 h24 M114,60 h18 M114,68 h20"/><rect class="p" x="8" y="34" width="8" height="10" rx="2"/><path d="M0,39 h8"/>`,
      // Scene: a cube with its name tag, plus the camera and light the summary lists
      `<path class="d" d="M20,78 H140"/><path class="k" d="M60,30 l22,-11 l22,11 l-22,11 z"/><path class="p" d="M60,30 v26 l22,11 v-26 z"/><path class="p" d="M82,41 l22,-11 v26 l-22,11 z"/>${tag(54, 6, 44)}${camera(14, 58)}${light(132, 22, 5)}`,
      // Readback: the three names return, the renamed cube ticked
      `<rect class="p" x="22" y="10" width="116" height="70" rx="4"/>${cubeMini(34, 24)}<rect class="k" x="56" y="24" width="36" height="5" rx="1"/><path d="M118,27 l4,4 7,-8"/>${camera(34, 45)}<path class="d" d="M56,49 h30"/>${light(40, 68, 3)}<path class="d" d="M56,68 h24"/>`,
    ],
  },
  "product-launch-video": {
    kind: "board", accent: "amber",
    panels: [
      // 0–2 s: a pencil stalls in the dark; the lamp is still folded
      { dim: true, svg: `<path d="M6,72 H154"/>${paper}<path d="M34,66 q8,-3 16,0"/>${pencil(50, 66)}${lampBase(100)}<path d="M115,38 L119,66"/>${lampHead(114, 54, 8, -2)}` },
      // 2–6 s: a hand unfolds the lamp
      `<path d="M6,72 H154"/>${paper}<path d="M34,66 q8,-3 16,0"/><path class="k" d="M50,66 l24,-38 l4,3 l-24,38 z"/>${lampBase(100)}<path d="M115,38 L94,18"/>${lampHead(90, 10, 12, 6)}<path class="d dash" d="M121,60 q12,-26 -14,-40"/><path d="M98,0 L100,10 M112,0 L110,12"/><path class="p" d="M98,10 q-4,8 4,12 l10,-2 q4,-8 -2,-12 z"/>`,
      // 6–11 s: click; the light falls on the page and the pencil finishes the line
      `<path class="a soft" d="M72,26 L86,30 L116,72 L24,72 z"/><path d="M6,72 H154"/>${paper}<path d="M34,66 q14,-4 28,0 q6,2 12,-1"/>${pencil(74, 65)}${lampBase(100)}<path d="M115,38 L82,20"/>${lampHead(78, 12, 12, 6)}<path class="d" d="M106,62 l-3,-3 M124,62 l3,-3 M115,58 v-4"/>`,
      // 11–15 s: hold the product beside the launch copy
      `<path class="a soft" d="M14,26 L28,30 L58,72 L0,72 z"/><path d="M6,72 H154"/>${lampBase(42)}<path d="M57,38 L24,20"/>${lampHead(20, 12, 12, 6)}<rect class="k" x="92" y="30" width="54" height="5" rx="1"/><path class="d" d="M92,44 h46 M92,52 h38"/><rect class="p" x="92" y="62" width="10" height="10" rx="2"/>`,
    ],
  },
  "animate-a-short": {
    kind: "board", accent: "amber", locked: true,
    panels: [
      // 0–2 s: the bird grips the stem; the leaf lies on the ground
      `<path d="M6,76 H154"/>${leaf(90, 74, 0)}<path d="M72,60 L90,74"/>${bird(50, 76, 0, "M-1,-8 L-4,0 M6,-9 L8,0")}`,
      // 2–6 s: two tugs; the leaf stays put
      `<path d="M6,76 H154"/>${leaf(90, 74, 0)}<path d="M59,54 L90,74"/>${bird(44, 76, -20, "M-1,-8 L-8,0 M6,-9 L2,0")}<path class="d" d="M24,46 q-6,10 0,20 M18,42 q-8,14 0,28"/>`,
      // 6–8 s: a gust catches the leaf
      `<path d="M6,76 H154"/><path class="d" d="M8,28 q10,-2 22,0 M4,38 q14,-3 30,0 M10,48 q8,-2 18,0"/>${leaf(92, 58, -25)}<path d="M71,56 L92,58"/>${bird(52, 76, -10, "M-1,-8 L-6,0 M6,-9 L10,0")}`,
      // 8–12 s: the bird sails away, feet running
      `<path d="M6,76 H154"/>${leaf(96, 30, -20)}${bird(85, 55, -30, "M-1,-8 L-10,2 M6,-9 L4,4")}<path class="d" d="M38,48 h14 M34,56 h12 M74,76 h26"/>`,
    ],
  },
};

// ---------------------------------------------------------------- time axis
const num = (s) => Number(s.replace(",", "."));
// "0–4 s", "4-9s", "0–2 秒": the first two numbers in a label are its in and out points.
const times = (flow) => {
  const spans = flow.map((n) => {
    const m = n.label.match(/^\s*(\d+(?:[.,]\d+)?)\s*[–—-]\s*(\d+(?:[.,]\d+)?)\s*(\S*)\s*$/u);
    if (!m) return null;
    const from = num(m[1]), to = num(m[2]);
    return Number.isFinite(to) && to > from ? { from, to, unit: m[3] } : null;
  });
  if (spans.some((s) => !s) || spans.some((s, i) => i && (s.from !== spans[i - 1].to || s.unit !== spans[0].unit))) return null;
  return spans;
};

const svg = (body, cls) =>
  `<svg class="gf-art${cls ? " " + cls : ""}" viewBox="0 0 160 90" aria-hidden="true" focusable="false">${body}</svg>`;
const arrow = (back) =>
  `<svg class="gf-arrow${back ? " gf-arrow--back" : ""}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="ln" d="M3 12h16"/><path d="M14 7l5 5-5 5"/></svg>`;

export function renderGuideDiagram(g) {
  const art = Object.hasOwn(ART, g.id) ? ART[g.id] : null;
  const kind = art?.kind ?? "process";
  const spans = kind === "board" ? times(g.flow) : null;
  const total = spans ? spans.at(-1).to - spans[0].from : 0;
  const cls = ["guide-figure", `gf-${kind}`];
  if (spans) cls.push("gf-timed");
  if (spans && art.locked) cls.push("gf-locked");
  if (art?.axis === "direction") cls.push("gf-dir");
  if (art?.accent) cls.push(`gf-accent-${art.accent}`);
  const durations = spans?.map((s) => s.to - s.from);
  const cols = durations ? durations.map((d) => `${d}fr`).join(" ") : `repeat(${g.flow.length}, minmax(0, 1fr))`;
  const scale = durations ? `;--total:${total};--shortest:${Math.min(...durations)}` : "";

  const items = g.flow.map((n, i) => {
    const panel = art?.panels[i];
    const body = typeof panel === "function" ? panel(n) : panel?.svg ?? panel;
    const frame = body
      ? svg(body, panel?.dim ? "is-dim" : "")
      : `<span class="gf-num mono" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span>`;
    const link = kind === "process" && i ? arrow(art?.back?.includes(i)) : "";
    const seg = kind === "board" ? '<span class="gf-seg" aria-hidden="true"></span>' : "";
    const style = spans ? ` style="--start:${spans[i].from - spans[0].from};--dur:${durations[i]}"` : "";
    return `<li${style}><div class="gf-frame">${frame}${link}</div>${seg}<b>${esc(n.label)}</b><span>${esc(n.detail)}</span></li>`;
  });

  return `<figure class="${cls.join(" ")}" data-guide="${esc(g.id)}">
    <figcaption class="label">${esc(g.caption)}</figcaption>
    <ol style="--cols:${cols}${scale}">${items.join("")}</ol>
  </figure>`;
}
