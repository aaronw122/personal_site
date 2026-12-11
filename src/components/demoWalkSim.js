const SVG_NS = "http://www.w3.org/2000/svg";
const CM_PER_M = 100;
const CM_PER_FT = 30.48;
const MARGIN_CM = 60;
const STALE_SECONDS = 1;
const DOT_RADIUS_CM = 14;
const HALO_RADIUS_CM = 41;
const WALK_QUANTILE = 0.02;
const DIMENSION_GAP_CM = 40;
const DIMENSION_TICK_CM = 8;
const DOT_DELAY_SECONDS = 0.85;
const SPEEDS = [0.5, 1, 2, 4];

const PAUSE_ICON =
  '<svg class="demo-walk-icon-pause" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="3.5" height="12" rx="1"/><rect x="9.5" y="2" width="3.5" height="12" rx="1"/></svg>';
const PLAY_ICON =
  '<svg class="demo-walk-icon-play" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.6v10.8c0 .8.9 1.3 1.6.9l8.6-5.4c.6-.4.6-1.4 0-1.8L5.6 1.7C4.9 1.3 4 1.8 4 2.6z"/></svg>';

const toCm = ([x, y]) => [x * CM_PER_M, y * CM_PER_M];

function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) node.setAttribute(k, attrs[k]);
  parent.appendChild(node);
  return node;
}

function html(tag, cls, parent, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function rectCm([x, y, w, h]) {
  const [ax, ay] = toCm([x, y]);
  const [bx, by] = toCm([x + w, y + h]);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

function corners(r) {
  const c = rectCm(r);
  return [[c.x, c.y], [c.x + c.width, c.y + c.height]];
}

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.round(q * (sorted.length - 1))];
}

function mergeTouching(rects) {
  const merged = [];
  for (const [x, y, w, h] of [...rects].sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && last[1] === y && last[3] === h && Math.abs(last[0] + last[2] - x) < 0.01) last[2] = x + w - last[0];
    else merged.push([x, y, w, h]);
  }
  return merged;
}

function mmss(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function drawMap(map, track) {
  const features = track.features;
  const boxes = [...features.room, ...features.walls].map(rectCm);
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const room = rectCm(features.room[0]);

  const walked = track.fixes.map((f) => toCm([f[1], f[2]]));
  const walkedX = walked.map((p) => p[0]);
  const walkedY = walked.map((p) => p[1]);
  const points = [
    ...[...features.room, ...features.walls, ...features.tables].flatMap(corners),
    ...track.anchors.map((a) => toCm([a.x, a.y])),
    [left - DIMENSION_GAP_CM - 30, top - DIMENSION_GAP_CM - 30],
    [quantile(walkedX, WALK_QUANTILE), quantile(walkedY, WALK_QUANTILE)],
    [quantile(walkedX, 1 - WALK_QUANTILE), quantile(walkedY, 1 - WALK_QUANTILE)],
  ];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const viewLeft = Math.min(...xs) - MARGIN_CM;
  const viewTop = Math.min(...ys) - MARGIN_CM;
  const width = Math.max(...xs) + MARGIN_CM - viewLeft;
  const height = Math.max(...ys) + MARGIN_CM - viewTop;
  map.setAttribute("viewBox", `${viewLeft} ${viewTop} ${width} ${height}`);
  const aspect = width / height;

  for (const r of features.room) svg("rect", { class: "demo-walk-floor", ...rectCm(r) }, map);
  for (const r of mergeTouching(features.walls)) svg("rect", { class: "demo-walk-wall", ...rectCm(r) }, map);
  for (const r of features.tables) svg("rect", { class: "demo-walk-table", ...rectCm(r), rx: 4 }, map);
  for (const anchor of track.anchors) {
    const [x, y] = toCm([anchor.x, anchor.y]);
    const g = svg("g", { transform: `translate(${x} ${y})` }, map);
    svg("circle", { class: "demo-walk-ping", r: 17 }, g);
    svg("circle", { class: "demo-walk-ping", r: 17, style: "animation-delay: 1.2s" }, g);
    svg("rect", { class: "demo-walk-anchor", x: -10, y: -7.5, width: 20, height: 15, rx: 3.5 }, g);
  }

  const feet = (cm) => `${(cm / CM_PER_FT).toFixed(1)} ft`;
  const dimension = (x1, y1, x2, y2, label, vertical) => {
    const g = svg("g", { class: "demo-walk-dimension" }, map);
    svg("line", { x1, y1, x2, y2 }, g);
    const [tx, ty] = vertical ? [DIMENSION_TICK_CM, 0] : [0, DIMENSION_TICK_CM];
    for (const [x, y] of [[x1, y1], [x2, y2]]) svg("line", { x1: x - tx, y1: y - ty, x2: x + tx, y2: y + ty }, g);
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const text = svg(
      "text",
      vertical ? { x: mx - 14, y: my, transform: `rotate(-90 ${mx - 14} ${my})` } : { x: mx, y: my - 14 },
      g,
    );
    text.textContent = label;
  };
  const dimY = top - DIMENSION_GAP_CM;
  const dimX = left - DIMENSION_GAP_CM;
  dimension(room.x, dimY, room.x + room.width, dimY, feet(room.width), false);
  dimension(dimX, room.y, dimX, room.y + room.height, feet(room.height), true);

  const dot = svg("g", { class: "demo-walk-dot", opacity: 0 }, map);
  svg("circle", { class: "demo-walk-dot-halo", r: HALO_RADIUS_CM }, dot);
  svg("circle", { class: "demo-walk-dot-core", r: DOT_RADIUS_CM }, dot);

  const sqft = Math.round((room.width * room.height) / (CM_PER_FT * CM_PER_FT));
  return { dot, sqft, aspect };
}

export function mountDemoWalk(container, { video: videoSrc, track }) {
  container.replaceChildren();
  const root = html("div", "demo-walk", container);

  const camera = html("figure", "demo-walk-pane demo-walk-camera", root);
  const video = html("video", "demo-walk-video", camera);
  Object.assign(video, { src: videoSrc, autoplay: true, muted: true, loop: true, playsInline: true, preload: "auto" });

  const controls = html("div", "demo-walk-controls", camera);
  const toggle = html("button", "demo-walk-toggle", controls);
  toggle.type = "button";
  toggle.innerHTML = PAUSE_ICON + PLAY_ICON;
  const scrub = html("input", "demo-walk-scrub", controls);
  Object.assign(scrub, { type: "range", min: "0", max: "1", step: "0.001", value: "0" });
  scrub.setAttribute("aria-label", "Seek");
  const clock = html("span", "demo-walk-clock", controls, "0:00 / 0:00");
  const speedButton = html("button", "demo-walk-speed", controls);
  speedButton.type = "button";
  speedButton.setAttribute("aria-label", "Playback speed");

  const mapPane = html("figure", "demo-walk-pane demo-walk-map", root);
  const map = svg("svg", { class: "demo-walk-svg", role: "img", "aria-label": "Floor plan with the phone's live position" }, mapPane);
  const { dot, sqft, aspect } = drawMap(map, track);
  root.style.setProperty("--map-aspect", aspect.toFixed(4));
  html("figcaption", "demo-walk-caption", mapPane, `${sqft} sq ft`);

  const times = track.fixes.map((f) => f[0]);
  const places = track.fixes.map((f) => toCm([f[1], f[2]]));

  function lastFixAtOrBefore(t) {
    if (t < times[0]) return -1;
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function position(t) {
    const i = lastFixAtOrBefore(t);
    if (i < 0 || t - times[i] > STALE_SECONDS) return null;
    const next = i + 1;
    if (next >= times.length || times[next] - times[i] > STALE_SECONDS) return places[i];
    const w = (t - times[i]) / (times[next] - times[i]);
    return [places[i][0] + w * (places[next][0] - places[i][0]), places[i][1] + w * (places[next][1] - places[i][1])];
  }

  let scrubbing = false;
  let resumeAfterScrub = false;
  let speed = 2;
  let disposed = false;
  let frameHandle = 0;

  function showTime(t) {
    const duration = video.duration || 0;
    if (!scrubbing) scrub.value = t;
    scrub.style.setProperty("--progress", `${duration ? (Number(scrub.value) / duration) * 100 : 0}%`);
    clock.textContent = `${mmss(t)} / ${mmss(duration)}`;
  }

  function update(t) {
    const p = position(t - DOT_DELAY_SECONDS);
    dot.setAttribute("opacity", p ? 1 : 0);
    if (p) dot.setAttribute("transform", `translate(${p[0].toFixed(1)} ${p[1].toFixed(1)})`);
    showTime(t);
  }

  function togglePlay() {
    if (video.paused) video.play();
    else video.pause();
  }

  function showPlayState() {
    controls.classList.toggle("is-paused", video.paused);
    toggle.setAttribute("aria-label", video.paused ? "Play" : "Pause");
  }

  function applySpeed() {
    video.defaultPlaybackRate = speed;
    video.playbackRate = speed;
    speedButton.textContent = `${speed}\u00d7`;
  }

  function onKey(event) {
    if (event.code !== "Space" || event.target === scrub || event.target === toggle || event.target === speedButton) return;
    event.preventDefault();
    togglePlay();
  }

  video.addEventListener("loadedmetadata", () => {
    scrub.max = video.duration;
    applySpeed();
    showTime(video.currentTime);
  });
  video.addEventListener("play", showPlayState);
  video.addEventListener("pause", showPlayState);
  video.addEventListener("click", togglePlay);
  toggle.addEventListener("click", togglePlay);
  speedButton.addEventListener("click", () => {
    speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    applySpeed();
  });
  scrub.addEventListener("pointerdown", () => {
    scrubbing = true;
    resumeAfterScrub = !video.paused;
    video.pause();
  });
  scrub.addEventListener("input", () => {
    const t = Number(scrub.value);
    video.currentTime = t;
    update(t);
  });
  scrub.addEventListener("change", () => {
    scrubbing = false;
    if (resumeAfterScrub) video.play();
  });
  document.addEventListener("keydown", onKey);

  const useVideoFrames = "requestVideoFrameCallback" in HTMLVideoElement.prototype;
  if (useVideoFrames) {
    const onFrame = (_, meta) => {
      if (disposed) return;
      update(meta.mediaTime);
      frameHandle = video.requestVideoFrameCallback(onFrame);
    };
    frameHandle = video.requestVideoFrameCallback(onFrame);
    video.addEventListener("seeked", () => update(video.currentTime));
  } else {
    const tick = () => {
      update(video.currentTime);
      frameHandle = requestAnimationFrame(tick);
    };
    frameHandle = requestAnimationFrame(tick);
  }

  applySpeed();
  showPlayState();
  update(video.currentTime);

  return () => {
    disposed = true;
    document.removeEventListener("keydown", onKey);
    if (useVideoFrames) video.cancelVideoFrameCallback(frameHandle);
    else cancelAnimationFrame(frameHandle);
    video.pause();
    video.removeAttribute("src");
    video.load();
    container.replaceChildren();
  };
}
