import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Shell } from "./shell";
import type { SourceFile } from "./vfs";
import { trackPointer } from "./pointer";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const EDGES: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
const MIN_WIDTH = 280;
const MIN_HEIGHT = 160;
const MARGIN = 12;
const MINI_WIDTH = 240;
const BAR_HEIGHT = 30;

type WindowMode = "normal" | "max" | "min";

function maximizedRect(): Rect {
  return { left: MARGIN, top: MARGIN, width: window.innerWidth - 2 * MARGIN, height: window.innerHeight - 2 * MARGIN };
}

function minimizedRect(): Rect {
  const width = Math.min(MINI_WIDTH, window.innerWidth - 2 * MARGIN);
  return { left: window.innerWidth - width - MARGIN, top: window.innerHeight - BAR_HEIGHT, width, height: BAR_HEIGHT };
}

function placement(slot: DOMRect): Rect {
  return { left: slot.left, top: slot.top, width: Math.max(MIN_WIDTH, slot.width), height: Math.max(MIN_HEIGHT, slot.height) };
}

function dockedPlacement(): Rect {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = vw < 640 ? vw - 2 * MARGIN : Math.min(560, vw * 0.4);
  const height = Math.max(MIN_HEIGHT, Math.min(300, vh * 0.32));
  return { left: MARGIN, top: vh - height - MARGIN, width, height };
}

function clampToViewport(r: Rect): Rect {
  const width = Math.min(Math.max(r.width, MIN_WIDTH), window.innerWidth);
  const height = Math.min(Math.max(r.height, MIN_HEIGHT), window.innerHeight);
  return {
    width,
    height,
    left: Math.min(Math.max(r.left, 0), window.innerWidth - width),
    top: Math.min(Math.max(r.top, 0), window.innerHeight - height),
  };
}

function resized(start: Rect, edge: Edge, dx: number, dy: number): Rect {
  let { left, top, width, height } = start;
  if (edge.includes("e")) width = Math.min(Math.max(MIN_WIDTH, width + dx), window.innerWidth - left);
  if (edge.includes("s")) height = Math.min(Math.max(MIN_HEIGHT, height + dy), window.innerHeight - top);
  if (edge.includes("w")) {
    const right = left + width;
    left = Math.min(Math.max(0, left + dx), right - MIN_WIDTH);
    width = right - left;
  }
  if (edge.includes("n")) {
    const bottom = top + height;
    top = Math.min(Math.max(0, top + dy), bottom - MIN_HEIGHT);
    height = bottom - top;
  }
  return { left, top, width, height };
}

function dragBy(e: ReactPointerEvent, onMove: (dx: number, dy: number) => void, onUp?: () => void) {
  const x0 = e.clientX;
  const y0 = e.clientY;
  trackPointer(e, (ev) => onMove(ev.clientX - x0, ev.clientY - y0), onUp);
}

interface Grid {
  cellW: number;
  cellH: number;
  extraW: number;
  extraH: number;
}

function snapToGrid(r: Rect, g: Grid, edge: Edge | "" = ""): Rect {
  const width = Math.ceil(g.extraW + Math.max(1, Math.floor((r.width - g.extraW) / g.cellW)) * g.cellW);
  const height = Math.ceil(g.extraH + Math.max(1, Math.floor((r.height - g.extraH) / g.cellH)) * g.cellH);
  return {
    width,
    height,
    left: edge.includes("w") ? r.left + r.width - width : edge ? r.left : r.left + (r.width - width) / 2,
    top: edge.includes("n") ? r.top + r.height - height : r.top,
  };
}

const FIT_SCROLLBAR_GUTTER = 14;

interface FloatingTerminalProps {
  anchor: RefObject<HTMLElement | null>;
  expanded: boolean;
  shown: boolean;
  onHide: () => void;
  file: SourceFile;
  onShell: (shell: Shell) => void;
}

export default function FloatingTerminal({ anchor, expanded, shown, onHide, file, onShell }: FloatingTerminalProps) {
  const [rect, setRect] = useState<Rect | null>(null);
  const [mode, setMode] = useState<WindowMode>("normal");
  const restore = useRef<Rect | null>(null);
  const undocked = useRef<Rect | null>(null);
  const vizRect = useRef<Rect | null>(null);
  const wasShownInViz = useRef(false);
  const current = useRef(rect);
  current.current = rect;
  const screen = useRef<HTMLDivElement>(null);
  const setup = useRef({ file, onShell });
  const grid = useRef<Grid | null>(null);
  const snap = (r: Rect, edge: Edge | "" = "") => (grid.current ? snapToGrid(r, grid.current, edge) : r);
  const touched = useRef(false);

  useLayoutEffect(() => {
    setRect(placement(anchor.current!.getBoundingClientRect()));
  }, [anchor]);

  useEffect(() => {
    const onResize = () => {
      if (!shown) return;
      if (mode === "max") setRect(maximizedRect());
      else if (mode === "min") setRect(minimizedRect());
      else if (!expanded && !touched.current) {
        const slot = anchor.current!.getBoundingClientRect();
        setRect(grid.current ? snapToGrid(placement(slot), grid.current) : placement(slot));
      } else setRect((r) => r && clampToViewport(r));
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, { passive: true });
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize);
    };
  }, [mode, shown, expanded, anchor]);

  useEffect(() => {
    const leaving = restore.current ?? current.current;
    if (wasShownInViz.current) vizRect.current = leaving;
    else if (expanded && !undocked.current) undocked.current = leaving;
    wasShownInViz.current = expanded && shown;
    restore.current = null;
    setMode("normal");
    if (!expanded) {
      if (undocked.current) setRect(clampToViewport(undocked.current));
      undocked.current = null;
    } else if (shown) {
      setRect(clampToViewport(vizRect.current ?? snap(dockedPlacement())));
    } else {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && screen.current!.contains(focused)) focused.blur();
    }
  }, [expanded, shown]);

  const placed = rect !== null;
  useEffect(() => {
    if (!placed) return;
    const term = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
      fontSize: 12,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 2000,
      theme: {
        background: "#fffdf9",
        foreground: "#2a2622",
        cursor: "#2a2622",
        cursorAccent: "#fffdf9",
        selectionBackground: "rgba(75, 189, 255, 0.25)",
        black: "#2a2622",
        red: "#c0392b",
        green: "#3d7a37",
        yellow: "#a2620b",
        blue: "#2b6ea8",
        magenta: "#a03f86",
        cyan: "#2c6f74",
        white: "#5c544b",
        brightBlack: "#8a8177",
        brightRed: "#d0473a",
        brightGreen: "#4b8c44",
        brightYellow: "#b4501d",
        brightBlue: "#3a7fbd",
        brightMagenta: "#b2509a",
        brightCyan: "#3a8086",
        brightWhite: "#2a2622",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(screen.current!);
    fit.fit();
    const box = screen.current!;
    const css = getComputedStyle(term.element!);
    const chrome = box.parentElement!;
    const xs = box.querySelector<HTMLElement>(".xterm-screen")!.getBoundingClientRect();
    grid.current = {
      cellW: xs.width / term.cols,
      cellH: xs.height / term.rows,
      extraW: chrome.offsetWidth - box.clientWidth + parseFloat(css.paddingLeft) + parseFloat(css.paddingRight) + FIT_SCROLLBAR_GUTTER,
      extraH: chrome.offsetHeight - box.clientHeight + parseFloat(css.paddingTop) + parseFloat(css.paddingBottom),
    };
    const g = grid.current;
    setRect((r) => r && snapToGrid(r, g));
    const shell = new Shell(term, setup.current.file, { cols: term.cols, rows: term.rows });
    term.onResize((size) => shell.resize(size));
    const observer = new ResizeObserver(() => {
      if (screen.current!.clientHeight > 0) fit.fit();
    });
    observer.observe(screen.current!);
    setup.current.onShell(shell);
    shell.boot();
    term.focus();
    return () => {
      observer.disconnect();
      shell.dispose();
      term.dispose();
    };
  }, [placed]);

  const leaveNormal = (next: WindowMode, nextRect: Rect) => {
    if (mode === "normal") restore.current = rect;
    setMode(next);
    setRect(nextRect);
  };

  const backToNormal = () => {
    const back = restore.current;
    restore.current = null;
    setMode("normal");
    if (back) setRect(clampToViewport(back));
  };

  const close = () => {
    if (expanded) {
      onHide();
      return;
    }
    restore.current = null;
    setMode("normal");
    touched.current = false;
    setRect(snap(placement(anchor.current!.getBoundingClientRect())));
  };

  const drag = (e: ReactPointerEvent) => {
    if (mode === "min") return;
    const start = rect!;
    dragBy(e, (dx, dy) => {
      if (!expanded) touched.current = true;
      if (mode === "max") {
        restore.current = null;
        setMode("normal");
      }
      setRect(clampToViewport({ ...start, left: start.left + dx, top: start.top + dy }));
    });
  };

  const controls: [string, string, () => void][] = [
    ["close", expanded ? "hide terminal" : "reset size", close],
    ["min", "minimize", () => (mode === "min" ? backToNormal() : leaveNormal("min", minimizedRect()))],
    ["max", mode === "max" ? "restore" : "fill the window", () => (mode === "max" ? backToNormal() : leaveNormal("max", maximizedRect()))],
  ];

  return (
    <div
      className={`cplay-term cplay-term-mode-${mode}${shown ? "" : " cplay-term-hidden"}`}
      style={rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : { visibility: "hidden" }}
    >
      <div className="cplay-term-bar" onPointerDown={drag} onClick={mode === "min" ? backToNormal : undefined}>
        <span className="cplay-term-dots">
          {controls.map(([kind, label, action]) => (
            <button
              key={kind}
              type="button"
              className={`cplay-term-dot cplay-term-dot-${kind}`}
              aria-label={label}
              title={label}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                action();
              }}
            />
          ))}
        </span>
        <span className="cplay-term-title">conway</span>
      </div>
      <div ref={screen} className="cplay-term-screen" />
      {mode !== "min" && shown && EDGES.map((edge) => (
        <div
          key={edge}
          className={`cplay-term-edge cplay-term-${edge}`}
          onPointerDown={(e) => {
            const start = rect!;
            dragBy(
              e,
              (dx, dy) => {
                if (!expanded) touched.current = true;
                setRect(resized(start, edge, dx, dy));
              },
              () => setRect((r) => r && snap(r, edge)),
            );
          }}
        />
      ))}
    </div>
  );
}
