const SVG_NS = "http://www.w3.org/2000/svg";

const CODE = "-0000+0-0+++0+-000+-+++00-+0-00";
const TRUE_SHIFT = 11;
const START_SHIFT = 4;
const W = 960;
const STEM = 34;
const STEM_BASE = STEM + 14;
const STEM_ROW_H = 2 * STEM_BASE;
const PRODUCT_BASE = 24;
const PRODUCT_ROW_H = 30;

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

function parseCode(code) {
  return [...code].map((ch) => (ch === "+" ? 1 : ch === "-" ? -1 : 0));
}

function polarityClass(value) {
  return value < 0 ? "is-neg" : "is-pos";
}

function drawChips(parent, chips, base, slot, x0) {
  chips.forEach((c, i) => {
    const x = x0 + (i + 0.5) * slot;
    if (c === 0) {
      svg("circle", { cx: x, cy: base, r: 3, class: "uwb-sliding-empty" }, parent);
      return;
    }
    const tip = base - c * STEM;
    svg("line", { x1: x, x2: x, y1: base, y2: tip, class: `uwb-sliding-stem ${polarityClass(c)}` }, parent);
    svg("circle", { cx: x, cy: tip, r: 4.5, class: `uwb-sliding-tip ${polarityClass(c)}` }, parent);
  });
}

function mod(a, n) {
  return ((a % n) + n) % n;
}

export function mountUwbSliding(container) {
  const code = parseCode(CODE);
  const n = code.length;
  const slot = W / n;
  const received = code.map((_, i) => code[mod(i - TRUE_SHIFT, n)]);

  container.replaceChildren();
  const root = html("div", "uwb-sliding", container);
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "drag the received preamble under the known code until the sum peaks");
  const row = (label, height) => {
    html("div", "uwb-sliding-title", root, label);
    return svg("svg", { viewBox: `0 0 ${W} ${height}`, class: "uwb-sliding-svg", "aria-hidden": "true" }, root);
  };

  const codeRow = row("code we're matching", STEM_ROW_H);
  svg("line", { x1: 0, x2: W, y1: STEM_BASE, y2: STEM_BASE, class: "uwb-sliding-axis" }, codeRow);
  drawChips(codeRow, code, STEM_BASE, slot, 0);

  const s = row("received preamble (drag me)", STEM_ROW_H);
  s.classList.add("is-draggable");
  svg("line", { x1: 0, x2: W, y1: STEM_BASE, y2: STEM_BASE, class: "uwb-sliding-axis" }, s);
  const viewport = svg("g", {}, s);
  svg("rect", { x: 0, y: 0, width: W, height: STEM_ROW_H, class: "uwb-sliding-grab" }, viewport);
  const strip = svg("g", { class: "uwb-sliding-strip" }, viewport);
  for (const copy of [-1, 0]) drawChips(strip, received, STEM_BASE, slot, copy * W);

  const products = svg("g", {}, svg("svg", { viewBox: `0 0 ${W} ${PRODUCT_ROW_H}`, class: "uwb-sliding-svg", "aria-hidden": "true" }, root));
  const footer = html("div", "uwb-sliding-footer", root);
  const sumEl = html("span", "uwb-sliding-sum", footer);

  let offset = START_SHIFT * slot;
  const render = () => {
    const shift = mod(Math.round(offset / slot), n);
    strip.setAttribute("transform", `translate(${mod(offset, W).toFixed(2)} 0)`);
    products.replaceChildren();
    let sum = 0;
    code.forEach((_, i) => {
      const p = code[i] * received[mod(i - shift, n)];
      sum += p;
      if (p === 0) return;
      svg("text", {
        x: (i + 0.5) * slot,
        y: PRODUCT_BASE,
        "text-anchor": "middle",
        class: `uwb-sliding-product ${polarityClass(p)}`,
      }, products).textContent = p > 0 ? "+" : "−";
    });
    const locked = shift === mod(-TRUE_SHIFT, n);
    sumEl.textContent = locked ? `sum of products = ${sum} → window found` : `sum of products = ${sum}`;
    sumEl.classList.toggle("is-locked", locked);
    root.classList.toggle("is-locked", locked);
  };
  render();

  let drag = null;
  const toSvgX = (clientX) => {
    const box = s.getBoundingClientRect();
    return ((clientX - box.left) / box.width) * W;
  };
  const onDown = (e) => {
    drag = { x: toSvgX(e.clientX), offset };
    viewport.setPointerCapture(e.pointerId);
    root.classList.add("is-dragging");
  };
  const onMove = (e) => {
    if (!drag) return;
    offset = drag.offset + toSvgX(e.clientX) - drag.x;
    render();
  };
  const onUp = () => {
    if (!drag) return;
    drag = null;
    offset = Math.round(offset / slot) * slot;
    root.classList.remove("is-dragging");
    render();
  };
  viewport.addEventListener("pointerdown", onDown);
  viewport.addEventListener("pointermove", onMove);
  viewport.addEventListener("pointerup", onUp);
  viewport.addEventListener("pointercancel", onUp);

  return () => container.replaceChildren();
}
