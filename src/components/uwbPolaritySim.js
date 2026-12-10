import { publishBurst } from "./uwbBurst.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const IEEE_EXAMPLE_SEED = "111000101101101";
const IEEE_EXAMPLE_POLARITY_BITS =
  "0101101010101101111010000000101000011010010100001011101010100001111101110110111011101001011000110110000111101111101100001011011011000001010000010100000101010111011101101110010010011100000111101010111000100";
const DEFAULT_CHIPS = 8;
const NOISE = 0.38;
const MAX_DRAWN = 1.5;
const WAVE_JITTER = 0.07;
const W = 960;
const AMP = 46;
const SAMPLES = 48;
const ROWS = {
  preset: { title: 28, base: 112, sign: 196 },
  received: { title: 242, base: 326, sign: 426 },
  product: { title: 476, value: 518 },
};
const H = 538;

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

function option(source, key) {
  const line = (source || "").split("\n").find((l) => new RegExp(`^\\s*${key}\\s*:`).test(l));
  return line ? line.slice(line.indexOf(":") + 1).trim() : "";
}

function parseConfig(source) {
  const seed = option(source, "seed").replace(/\s/g, "");
  const chips = Number(option(source, "chips"));
  return {
    seed: /^[01]{15}$/.test(seed) ? seed : IEEE_EXAMPLE_SEED,
    chips: Number.isInteger(chips) && chips >= 2 && chips <= 16 ? chips : DEFAULT_CHIPS,
  };
}

function scrambler(seed) {
  const state = [...seed].map(Number);
  return () => {
    const bit = state[state.length - 14] ^ state[state.length - 15];
    state.push(bit);
    state.shift();
    return bit;
  };
}

function gaussian() {
  const u = 1 - Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

function signed(value, digits) {
  return (value < 0 ? "−" : "+") + Math.abs(value).toFixed(digits);
}

function polarityClass(value) {
  return value < 0 ? "is-neg" : "is-pos";
}

function pulseAt(u) {
  return Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u) * 1.3;
}

function pulsePath(x0, width, base, amplitude, jitter) {
  const pts = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const wobble = jitter && i > 0 && i < SAMPLES ? jitter * gaussian() : 0;
    const y = base - AMP * (amplitude * pulseAt(u) + wobble);
    pts.push(`${(x0 + u * width).toFixed(2)},${y.toFixed(2)}`);
  }
  return "M" + pts.join(" L");
}

function receive(chips, polarityBit) {
  const polarity = polarityBit === 0 ? 1 : -1;
  const channelGain = 0.7 + Math.random() * 0.35;
  const flipCount = 1 + (Math.random() < 0.5 ? 1 : 0);
  const flipped = new Set();
  while (flipped.size < flipCount) flipped.add(Math.floor(Math.random() * chips.length));
  return chips.map((c, i) => {
    const clean = polarity * c;
    if (flipped.has(i)) return -clean * (0.25 + Math.random() * 0.35);
    return clean * channelGain + NOISE * gaussian() * 0.6;
  });
}

export function mountUwbPolarity(container, source) {
  const { seed, chips: chipCount } = parseConfig(source);
  const slot = W / chipCount;
  const pad = slot * 0.14;
  const nextScramblerBit = scrambler(seed);

  container.replaceChildren();
  const root = html("div", "uwb-polarity", container);
  const s = svg("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "uwb-polarity-svg",
    role: "img",
    "aria-label": "scrambler chip pattern, received burst, and their per-pulse products",
  }, root);

  const title = (y, text) => {
    const t = svg("text", { x: 4, y, class: "uwb-polarity-title" }, s);
    t.textContent = text;
  };
  title(ROWS.preset.title, "scrambler pattern");
  title(ROWS.received.title, "received burst");
  title(ROWS.product.title, "scrambler × received");

  for (const row of [ROWS.preset, ROWS.received]) {
    svg("line", { x1: 0, x2: W, y1: row.base, y2: row.base, class: "uwb-polarity-axis" }, s);
  }

  const slots = Array.from({ length: chipCount }, (_, i) => {
    const x0 = i * slot;
    const mid = x0 + slot / 2;
    const noiseBox = svg("rect", {
      x: x0 + 4,
      y: ROWS.received.base - 76,
      width: slot - 8,
      height: 188,
      rx: 8,
      class: "uwb-polarity-noise",
    }, s);
    const noiseLabel = svg("text", { x: mid, y: ROWS.received.base - 60, "text-anchor": "middle", class: "uwb-polarity-noise-label" }, s);
    noiseLabel.textContent = "flipped by noise";
    const presetWave = svg("path", { class: "uwb-polarity-wave" }, s);
    const presetSign = svg("text", { x: mid, y: ROWS.preset.sign, "text-anchor": "middle", class: "uwb-polarity-sign" }, s);
    const wave = svg("path", { class: "uwb-polarity-wave" }, s);
    const value = svg("text", { x: mid, y: ROWS.received.sign, "text-anchor": "middle", class: "uwb-polarity-value" }, s);
    const product = svg("text", { x: mid, y: ROWS.product.value, "text-anchor": "middle", class: "uwb-polarity-value" }, s);
    if (i > 0) {
      const plus = svg("text", { x: x0, y: ROWS.product.value, "text-anchor": "middle", class: "uwb-polarity-op" }, s);
      plus.textContent = "+";
    }
    return { x0, noiseBox, noiseLabel, presetWave, presetSign, wave, value, product };
  });

  const footer = html("div", "uwb-polarity-footer", root);
  const result = html("div", "uwb-polarity-result", footer);
  const sumEl = html("span", "uwb-polarity-sum", result);
  html("span", "uwb-polarity-arrow", result, "→");
  const polarityEl = html("span", "uwb-polarity-verdict", result);
  html("span", "uwb-polarity-arrow", result, "→");
  const bitEl = html("span", "uwb-polarity-bit", result);
  const button = html("button", "uwb-polarity-shuffle", footer, "shuffle");
  button.type = "button";

  const render = (chips, polarityBit, received) => {
    let sum = 0;
    slots.forEach((el, i) => {
      const c = chips[i];
      const r = received[i];
      const prod = c * r;
      sum += prod;
      el.presetWave.setAttribute("d", pulsePath(el.x0 + pad, slot - 2 * pad, ROWS.preset.base, c, 0));
      el.presetWave.setAttribute("class", `uwb-polarity-wave ${polarityClass(c)}`);
      el.presetSign.textContent = c > 0 ? "+" : "−";
      const drawn = Math.max(-MAX_DRAWN, Math.min(MAX_DRAWN, r));
      el.wave.setAttribute("d", pulsePath(el.x0 + pad, slot - 2 * pad, ROWS.received.base, drawn, WAVE_JITTER));
      el.wave.setAttribute("class", `uwb-polarity-wave ${polarityClass(r)}`);
      el.value.textContent = signed(r, 1);
      el.value.setAttribute("class", `uwb-polarity-value ${polarityClass(r)}`);
      el.product.textContent = signed(prod, 1);
      el.product.setAttribute("class", `uwb-polarity-value ${polarityClass(prod)}`);
      const flipped = Math.abs(r) >= 0.05 && Math.sign(r) !== (polarityBit === 0 ? c : -c);
      el.noiseBox.style.display = flipped ? "" : "none";
      el.noiseLabel.style.display = flipped ? "" : "none";
    });
    const decoded = sum >= 0 ? 0 : 1;
    sumEl.textContent = `sum = ${signed(sum, 1)}`;
    sumEl.className = `uwb-polarity-sum ${polarityClass(sum)}`;
    polarityEl.textContent = decoded === 0 ? "positive polarity" : "negative polarity";
    polarityEl.className = `uwb-polarity-verdict ${polarityClass(sum)}`;
    bitEl.textContent = `bit ${decoded}`;
  };

  let burst = 0;
  const step = () => {
    const chips = Array.from({ length: chipCount }, () => 1 - 2 * nextScramblerBit());
    const polarityBit = Number(IEEE_EXAMPLE_POLARITY_BITS[burst % IEEE_EXAMPLE_POLARITY_BITS.length]);
    const received = receive(chips, polarityBit);
    render(chips, polarityBit, received);
    publishBurst(received.map((r) => Math.max(-1, Math.min(1, r))));
    burst += 1;
  };
  step();
  button.addEventListener("click", step);

  return () => {
    button.removeEventListener("click", step);
    container.replaceChildren();
  };
}
