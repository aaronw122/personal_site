const SVG_NS = "http://www.w3.org/2000/svg";

const TOTAL_PULSES = 4096;
const VISIBLE_PULSES = 32;
const MATCH_THRESHOLD = 600;
const GOOD_PREVIEW = "-+++-++-+++-++-+-++--+++++-+-+--";
const WRONG_PREVIEW = "+++-+-+--+--+-----+--+---++++--+";
const FLIP_ORDER = [
  19, 4, 27, 11, 0, 23, 15, 7,
  30, 12, 2, 25, 17, 9, 31, 5,
  21, 14, 1, 28, 10, 22, 6, 18,
  29, 8, 16, 3, 24, 13, 26, 20,
];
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

function parseSigns(str) {
  return [...str].map((ch) => (ch === "+" ? 1 : -1));
}

function polarityClass(value) {
  return value < 0 ? "is-neg" : "is-pos";
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s >>> 0;
  };
}

function buildSequences() {
  const goodHead = parseSigns(GOOD_PREVIEW);
  const wrongHead = parseSigns(WRONG_PREVIEW);
  const rng = makeRng(0x4ec782fe);
  const good = new Int8Array(TOTAL_PULSES);
  const wrong = new Int8Array(TOTAL_PULSES);
  const order = new Uint16Array(TOTAL_PULSES);

  for (let i = 0; i < TOTAL_PULSES; i++) {
    good[i] = i < VISIBLE_PULSES ? goodHead[i] : (rng() & 1 ? 1 : -1);
    wrong[i] = i < VISIBLE_PULSES ? wrongHead[i] : (rng() & 1 ? 1 : -1);
    order[i] = i;
  }
  for (let i = TOTAL_PULSES - 1; i > 0; i--) {
    const j = rng() % (i + 1);
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  return { good, wrong, order };
}

function signedInt(value) {
  const formatted = Math.abs(value).toLocaleString("en-US");
  if (value === 0) return "0";
  return (value < 0 ? "−" : "+") + formatted;
}

function drawStems(parent, values, base, slot) {
  values.forEach((v, i) => {
    const x = (i + 0.5) * slot;
    const tip = base - v * STEM;
    svg("line", { x1: x, x2: x, y1: base, y2: tip, class: `uwb-sts-stem ${polarityClass(v)}` }, parent);
    svg("circle", { cx: x, cy: tip, r: 4.5, class: `uwb-sts-tip ${polarityClass(v)}` }, parent);
  });
}

export function mountUwbSts(container) {
  const { good, wrong, order } = buildSequences();
  const slot = W / VISIBLE_PULSES;

  container.replaceChildren();
  const root = html("div", "uwb-sts", container);
  const row = (label, height, note) => {
    const head = html("div", "uwb-sts-row-head", root);
    const title = html("span", "uwb-sts-title", head, label);
    if (note) html("span", "uwb-sts-note", head, note);
    const rowSvg = svg("svg", { viewBox: `0 0 ${W} ${height}`, class: "uwb-sts-svg", "aria-hidden": "true" }, root);
    return { title, svg: rowSvg };
  };
  const expected = row(
    "expected STS (shared key)",
    STEM_ROW_H,
    `pulses 1–${VISIBLE_PULSES} of ${TOTAL_PULSES.toLocaleString("en-US")}`,
  );
  const received = row("received STS", STEM_ROW_H);
  const product = row("expected × received", PRODUCT_ROW_H);
  const expectedTitle = expected.title;
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "expected STS polarity pulses compared against received pulses with noise flips");

  for (const r of [expected, received]) {
    svg("line", { x1: 0, x2: W, y1: STEM_BASE, y2: STEM_BASE, class: "uwb-sts-axis" }, r.svg);
  }

  const expectedLayer = svg("g", {}, expected.svg);
  const flipHighlights = svg("g", {}, received.svg);
  const receivedLayer = svg("g", {}, received.svg);
  const productLayer = svg("g", {}, product.svg);

  const controls = html("div", "uwb-sts-controls", root);
  const sliderWrap = html("label", "uwb-sts-slider-wrap", controls);
  html("span", "uwb-sts-slider-label", sliderWrap, "noise flips");
  const slider = html("input", "uwb-sts-slider", sliderWrap);
  slider.type = "range";
  slider.min = "0";
  slider.max = String(TOTAL_PULSES / 2);
  slider.step = "8";
  slider.value = "1000";
  const flipCountEl = html("span", "uwb-sts-flip-count", sliderWrap);

  const toggle = html("div", "uwb-sts-toggle", controls);
  const modes = [
    ["same", "same key"],
    ["wrong", "wrong key"],
  ];
  let mode = "same";
  const buttons = modes.map(([key, label]) => {
    const btn = html("button", "uwb-sts-option", toggle, label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      mode = key;
      render();
    });
    return [key, btn];
  });

  const footer = html("div", "uwb-sts-footer", root);
  const readout = html("div", "uwb-sts-readout", footer);
  const sumEl = html("span", "uwb-sts-sum", readout);
  html("span", "uwb-sts-arrow", readout, "→");
  const verdictEl = html("span", "uwb-sts-verdict", readout);

  const render = () => {
    const flips = Number(slider.value);
    const visibleFlips = Math.round((flips / TOTAL_PULSES) * VISIBLE_PULSES);
    const flippedSet = new Set(FLIP_ORDER.slice(0, visibleFlips));

    buttons.forEach(([key, btn]) => btn.classList.toggle("is-active", key === mode));
    expectedTitle.textContent = mode === "same" ? "expected STS (shared key)" : "expected STS (wrong key)";
    flipCountEl.textContent = `${flips.toLocaleString("en-US")} / ${TOTAL_PULSES.toLocaleString("en-US")}`;

    const expectedPreview = Array.from({ length: VISIBLE_PULSES }, (_, i) => (mode === "same" ? good[i] : wrong[i]));
    const receivedPreview = Array.from({ length: VISIBLE_PULSES }, (_, i) => (flippedSet.has(i) ? -good[i] : good[i]));

    expectedLayer.replaceChildren();
    flipHighlights.replaceChildren();
    receivedLayer.replaceChildren();
    productLayer.replaceChildren();

    drawStems(expectedLayer, expectedPreview, STEM_BASE, slot);
    receivedPreview.forEach((_, i) => {
      if (!flippedSet.has(i)) return;
      svg("rect", {
        x: i * slot + 2,
        y: STEM_BASE - STEM - 12,
        width: slot - 4,
        height: 2 * STEM + 24,
        rx: 6,
        class: "uwb-sts-flipped",
      }, flipHighlights);
    });
    drawStems(receivedLayer, receivedPreview, STEM_BASE, slot);

    for (let i = 0; i < VISIBLE_PULSES; i++) {
      const p = expectedPreview[i] * receivedPreview[i];
      svg("text", {
        x: (i + 0.5) * slot,
        y: PRODUCT_BASE,
        "text-anchor": "middle",
        class: `uwb-sts-product ${polarityClass(p)}`,
      }, productLayer).textContent = p > 0 ? "+" : "−";
    }

    let sum = 0;
    if (mode === "same") {
      sum = TOTAL_PULSES - 2 * flips;
    } else {
      const flippedMask = new Uint8Array(TOTAL_PULSES);
      for (let i = 0; i < flips; i++) flippedMask[order[i]] = 1;
      for (let i = 0; i < TOTAL_PULSES; i++) {
        const rx = flippedMask[i] ? -good[i] : good[i];
        sum += wrong[i] * rx;
      }
    }

    const matched = sum >= MATCH_THRESHOLD;
    sumEl.textContent = `sum = ${signedInt(sum)}`;
    sumEl.className = `uwb-sts-sum ${matched ? "is-pos" : "is-neg"}`;
    verdictEl.textContent = matched
      ? "strong peak — STS matched"
      : mode === "wrong"
        ? "no peak — wrong key"
        : "lost in noise";
    verdictEl.className = `uwb-sts-verdict ${matched ? "is-pos" : "is-neg"}`;
    root.classList.toggle("is-matched", matched);
  };

  slider.addEventListener("input", render);
  render();

  return () => {
    slider.removeEventListener("input", render);
    container.replaceChildren();
  };
}
