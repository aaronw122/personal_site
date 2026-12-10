const DEFAULT_FIELDS = [
  ["preamble", "sync", "65.1 µs"],
  ["SFD", "frame start", "8.1 µs"],
  ["STS", "secure timing", "65.6 µs"],
  ["PHR", "header", "21.5 µs"],
  ["payload", "data bits", "26.7 µs"],
];
const UNIT_NS = { ns: 1, "µs": 1000, us: 1000, ms: 1e6 };

function html(tag, cls, parent, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}

function parseFields(source) {
  const fields = (source || "")
    .split("\n")
    .map((line) => line.split("|").map((part) => part.trim()))
    .filter(([name]) => name);
  return fields.length ? fields : DEFAULT_FIELDS;
}

function toNs(duration) {
  const match = /^([\d.]+)\s*(ns|µs|us|ms)$/.exec(duration || "");
  return match ? Number(match[1]) * UNIT_NS[match[2]] : 0;
}

function formatNs(ns) {
  return ns >= 1000 ? `${(ns / 1000).toFixed(1)} µs` : `${Math.round(ns)} ns`;
}

export function mountUwbPacket(container, source) {
  container.replaceChildren();
  const fields = parseFields(source);
  const root = html("div", "uwb-packet", container);
  const row = html("div", "uwb-packet-row", root);
  fields.forEach(([name, detail, duration], i) => {
    if (i > 0) html("div", "uwb-packet-connector", row);
    const field = html("div", "uwb-packet-field", row);
    html("div", "uwb-packet-name", field, name);
    if (detail) html("div", "uwb-packet-detail", field, detail);
    if (duration) html("div", "uwb-packet-duration", field, duration);
  });

  const total = fields.reduce((sum, [, , duration]) => sum + toNs(duration), 0);
  if (total > 0) {
    html("div", "uwb-packet-total", root, `full packet ≈ ${formatNs(total)}`);
  }
  return () => container.replaceChildren();
}
