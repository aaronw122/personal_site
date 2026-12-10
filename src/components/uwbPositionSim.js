import { subscribeBurst } from "./uwbBurst.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const CHIP_NS = 2;
const HALF_NS = 64;
const CHIPS_PER_BURST = 8;
const BURST_NS = CHIPS_PER_BURST * CHIP_NS;
const MAX_OFFSET_NS = HALF_NS - BURST_NS;
const W = 960;
const AMP = 40;
const SAMPLES = 16;
const TRACK = { top: 64, height: 120 };
const BASE = TRACK.top + TRACK.height / 2;
const HALF_W = W / 2;
const INSET = 16;
const NS = (HALF_W - 2 * INSET) / HALF_NS;
const H = 226;

function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) node.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(node);
  return node;
}

function html(tag, cls, parent, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}

function burstX(half, offsetNs) {
  return half * HALF_W + INSET + offsetNs * NS;
}

function pulsePath(x0, width, sign) {
  const pts = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const y = BASE - AMP * sign * Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u) * 1.3;
    pts.push(`${(x0 + u * width).toFixed(2)},${y.toFixed(2)}`);
  }
  return "M" + pts.join(" L");
}

function label(parent, x, y, text, cls) {
  const t = svg("text", { x, y, "text-anchor": "middle", class: cls }, parent);
  t.textContent = text;
  return t;
}

export function mountUwbPosition(container) {
  container.replaceChildren();
  const root = html("div", "uwb-position", container);
  const s = svg("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "uwb-position-svg",
    role: "img",
    "aria-label": "burst position modulation: the burst sits in the first half for bit 0 and the second half for bit 1",
  }, root);

  const title = svg("text", { x: 4, y: 28, class: "uwb-position-title" }, s);
  svg("rect", { x: 0, y: TRACK.top, width: HALF_W, height: TRACK.height, rx: 8, class: "uwb-position-half is-first" }, s);
  svg("rect", { x: HALF_W, y: TRACK.top, width: HALF_W, height: TRACK.height, rx: 8, class: "uwb-position-half is-second" }, s);
  svg("line", { x1: 0, x2: W, y1: BASE, y2: BASE, class: "uwb-position-axis" }, s);
  svg("line", { x1: HALF_W, x2: HALF_W, y1: TRACK.top - 6, y2: TRACK.top + TRACK.height + 6, class: "uwb-position-divider" }, s);
  label(s, HALF_W / 2, TRACK.top + TRACK.height + 36, `first ${HALF_NS} ns`, "uwb-position-label");
  label(s, HALF_W * 1.5, TRACK.top + TRACK.height + 36, `second ${HALF_NS} ns`, "uwb-position-label");

  const burst = svg("g", { class: "uwb-position-burst" }, s);
  const chipW = CHIP_NS * NS;
  const waves = Array.from({ length: CHIPS_PER_BURST }, () => svg("path", { class: "uwb-position-wave" }, burst));
  const drawBurst = (amplitudes) => {
    amplitudes.forEach((amplitude, i) => {
      waves[i].setAttribute("d", pulsePath(i * chipW, chipW, amplitude));
      waves[i].setAttribute("class", `uwb-position-wave ${amplitude < 0 ? "is-neg" : "is-pos"}`);
    });
  };
  const unsubscribe = subscribeBurst(drawBurst);

  const footer = html("div", "uwb-position-footer", root);
  const bitEl = html("span", "uwb-position-bit", footer);
  const button = html("button", "uwb-position-switch", footer, "switch");
  button.type = "button";

  let bit = 1;
  const toggle = () => {
    bit = 1 - bit;
    const offsetNs = Math.floor(Math.random() * (MAX_OFFSET_NS + 1));
    const startNs = bit * HALF_NS + offsetNs;
    title.textContent = bit === 0 ? "bit 0 — early" : "bit 1 — late";
    bitEl.textContent = `${bit === 0 ? "first" : "second"} half (${startNs}–${startNs + BURST_NS} ns) → bit ${bit}`;
    burst.style.transform = `translateX(${burstX(bit, offsetNs).toFixed(2)}px)`;
  };
  toggle();
  button.addEventListener("click", toggle);

  return () => {
    unsubscribe();
    button.removeEventListener("click", toggle);
    container.replaceChildren();
  };
}
