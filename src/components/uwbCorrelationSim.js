const SVG_NS = "http://www.w3.org/2000/svg";

const CODES = { bits: "+++-+--", trits: "+--0-00" };
const DIRECT = { delay: 2, gain: 0.3 };
const REFLECTION = { delay: 5, gain: 1 };
const W = 960;
const H = 470;
const WAVE_AMP = 52;
const BAR_AMP = 120;
const SAMPLES = 24;
const ROWS = {
  received: { title: 28, base: 128 },
  output: { title: 264, base: 404, label: 446 },
};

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

function text(parent, attrs, value) {
  svg("text", attrs, parent).textContent = value;
}

function parseCode(code) {
  return [...code].map((ch) => (ch === "+" ? 1 : ch === "-" ? -1 : 0));
}

function shifted(code, delay) {
  const n = code.length;
  return code.map((_, i) => code[(i - delay + n) % n]);
}

function correlate(received, code) {
  const n = code.length;
  const peak = code.reduce((sum, c) => sum + c * c, 0);
  return code.map((_, k) => code.reduce((sum, c, i) => sum + c * received[(i + k) % n], 0) / peak);
}

function wavePath(amplitudes, slot) {
  const pts = [];
  amplitudes.forEach((a, i) => {
    for (let j = i === 0 ? 0 : 1; j <= SAMPLES; j++) {
      const u = j / SAMPLES;
      const y = ROWS.received.base - WAVE_AMP * a * Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u) * 1.3;
      pts.push(`${((i + u) * slot).toFixed(2)},${y.toFixed(2)}`);
    }
  });
  return "M" + pts.join(" L");
}

export function mountUwbCorrelation(container) {
  container.replaceChildren();
  const root = html("div", "uwb-correlation", container);
  const s = svg("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "uwb-correlation-svg",
    role: "img",
    "aria-label": "a weak direct path and a strong reflection overlap; correlating with a bit code leaves leftovers, a trit code does not",
  }, root);
  const footer = html("div", "uwb-correlation-footer", root);
  const readout = html("div", "uwb-correlation-readout", footer);
  const toggle = html("div", "uwb-correlation-toggle", footer);
  const buttons = ["bits", "trits"].map((kind) => {
    const button = html("button", "uwb-correlation-option", toggle, kind);
    button.type = "button";
    button.addEventListener("click", () => render(kind));
    return [kind, button];
  });

  const render = (kind) => {
    buttons.forEach(([k, button]) => button.classList.toggle("is-active", k === kind));
    s.replaceChildren();
    const code = parseCode(CODES[kind]);
    const slot = W / code.length;
    const direct = shifted(code, DIRECT.delay).map((c) => c * DIRECT.gain);
    const reflection = shifted(code, REFLECTION.delay).map((c) => c * REFLECTION.gain);
    const received = direct.map((d, i) => d + reflection[i]);
    const output = correlate(received, code);

    text(s, { x: 4, y: ROWS.received.title, class: "uwb-correlation-title" }, "received: direct + reflection");
    svg("line", { x1: 0, x2: W, y1: ROWS.received.base, y2: ROWS.received.base, class: "uwb-correlation-axis" }, s);
    svg("path", { d: wavePath(reflection, slot), class: "uwb-correlation-part" }, s);
    svg("path", { d: wavePath(direct, slot), class: "uwb-correlation-part" }, s);
    svg("path", { d: wavePath(received, slot), class: "uwb-correlation-wave" }, s);

    text(s, { x: 4, y: ROWS.output.title, class: "uwb-correlation-title" }, "windows checked");
    svg("line", { x1: 0, x2: W, y1: ROWS.output.base, y2: ROWS.output.base, class: "uwb-correlation-axis" }, s);
    const barW = slot * 0.4;
    const realTicks = [DIRECT.delay, REFLECTION.delay];
    output.forEach((v, k) => {
      const strength = Math.abs(v);
      svg("rect", {
        x: (k + 0.5) * slot - barW / 2,
        y: ROWS.output.base - strength * BAR_AMP,
        width: barW,
        height: strength * BAR_AMP,
        rx: 3,
        class: `uwb-correlation-bar ${realTicks.includes(k) ? "is-pos" : "is-neg"}`,
      }, s);
    });
    for (const [path, label] of [[DIRECT, "direct"], [REFLECTION, "reflection"]]) {
      const x = (path.delay + 0.5) * slot;
      svg("rect", {
        x: x - barW / 2 - 4,
        y: ROWS.output.base - path.gain * BAR_AMP,
        width: barW + 8,
        height: path.gain * BAR_AMP,
        rx: 4,
        class: "uwb-correlation-truth",
      }, s);
      text(s, { x, y: ROWS.output.label, "text-anchor": "middle", class: "uwb-correlation-label" }, label);
    }

    readout.textContent = `direct path reads ${output[DIRECT.delay].toFixed(2)} (true ${DIRECT.gain.toFixed(2)})`;
  };
  render("bits");

  return () => container.replaceChildren();
}
