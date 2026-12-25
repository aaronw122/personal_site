import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { DebugState, Frame, Program } from "../../lib/cplay/types";
import type { Shell } from "./shell";
import { trackPointer } from "./pointer";
import SourceView from "./SourceView";
import { Globals, HeapBlocks, StackFrames, valueMap, type TableContext } from "./memory";
import "./visualizer.css";

type Status = "starting" | "running" | "stopped" | "exited";
type Action = "continue" | "pause" | "over" | "into" | "out" | "restart";

const ENABLED = {
  starting: [],
  running: ["pause", "restart"],
  stopped: ["continue", "over", "into", "out", "restart"],
  exited: ["restart"],
} satisfies Record<Status, readonly Action[]>;

const FKEYS = new Map<string, Action>([["F5", "continue"], ["F10", "over"], ["F11", "into"]]);
const KEYS = new Map<string, Action>([
  ["ArrowDown", "over"],
  ["ArrowRight", "into"],
  ["ArrowLeft", "out"],
  ["n", "over"],
  ["s", "into"],
  ["o", "out"],
  ["c", "continue"],
]);

interface Layout {
  src: number;
  stack: number;
  mode: "rows" | "cols";
}

const LAYOUT_KEY = "cplay.layout";
const DEFAULT_LAYOUT: Layout = { src: 45, stack: 50, mode: "rows" };
const clampPct = (x: number) => Math.min(85, Math.max(15, x));

function savedLayout(): Layout {
  const saved = localStorage.getItem(LAYOUT_KEY);
  if (!saved) return DEFAULT_LAYOUT;
  const parsed: Partial<Layout> = JSON.parse(saved);
  return {
    src: clampPct(Number(parsed.src) || DEFAULT_LAYOUT.src),
    stack: clampPct(Number(parsed.stack) || DEFAULT_LAYOUT.stack),
    mode: parsed.mode === "cols" ? "cols" : "rows",
  };
}

interface Snapshot {
  state: DebugState;
  prev: Map<string, string> | null;
  values: Map<string, string>;
  stop: number;
}

function flashElement(el: HTMLElement) {
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 1700);
}

interface VisualizerProps {
  shell: Shell;
  source: () => string;
  onCollapse: () => void;
  terminal: boolean;
  onTerminal: (shown: boolean) => void;
}

export default function Visualizer({ shell, source, onCollapse, terminal, onTerminal }: VisualizerProps) {
  const [status, setStatus] = useState<Status>("starting");
  const [code, setCode] = useState(source);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [marking, setMarking] = useState(false);
  const [open, setOpen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [breakpoints, setBreakpoints] = useState<ReadonlySet<number>>(() => new Set());
  const [reveal, setReveal] = useState<{ line: number | null; key: string }>({ line: null, key: "" });
  const [layout, setLayout] = useState(savedLayout);
  const [dropMode, setDropMode] = useState<Layout["mode"] | null>(null);
  const program = useRef<Program | null>(null);
  const session = useRef(0);
  const bps = useRef(breakpoints);
  bps.current = breakpoints;
  const root = useRef<HTMLDivElement>(null);
  const cols = useRef<HTMLDivElement>(null);
  const mem = useRef<HTMLDivElement>(null);

  const start = useCallback(
    (text: string) => {
      const id = ++session.current;
      program.current = null;
      setCode(text);
      setSnap(null);
      setStatus("starting");
      void shell
        .startDebug(text, {
          onStop: (state) => {
            if (id !== session.current) return;
            setStatus("stopped");
            setMarking(true);
            setSnap((s) => ({ state, prev: s?.values ?? null, values: valueMap(state), stop: (s?.stop ?? 0) + 1 }));
            setReveal((r) => ({ line: state.location?.line ?? null, key: `${r.key}+` }));
          },
          onRunning: () => {
            if (id === session.current) setStatus("running");
          },
          onExit: () => {
            if (id !== session.current) return;
            program.current = null;
            setStatus("exited");
          },
        })
        .then((p) => {
          if (id !== session.current) return;
          program.current = p;
          if (p) p.setBreakpoints([...bps.current]);
          else setStatus("exited");
        });
    },
    [shell],
  );

  useEffect(() => {
    start(source());
    return () => {
      const id = ++session.current;
      queueMicrotask(() => {
        if (session.current === id) shell.cancel();
      });
    };
  }, [shell, start, source]);

  const enabled: readonly Action[] = ENABLED[status];
  const act = (action: Action) => {
    if (!enabled.includes(action)) return;
    if (action === "restart") start(source());
    else program.current?.control({ action });
  };
  const actRef = useRef(act);
  actRef.current = act;
  const collapseRef = useRef(onCollapse);
  collapseRef.current = onCollapse;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest(".cplay-term, input, textarea, [contenteditable]")) return;
      if (e.key === "Escape") {
        collapseRef.current();
        return;
      }
      const fkey = e.key === "F11" && e.shiftKey ? "out" : FKEYS.get(e.key);
      const action = fkey ?? (e.ctrlKey || e.metaKey || e.altKey ? undefined : KEYS.get(e.key));
      if (!action) return;
      e.preventDefault();
      actRef.current(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  }, [layout]);

  const toggleBreakpoint = (line: number) => {
    const next = new Set(breakpoints);
    if (!next.delete(line)) next.add(line);
    setBreakpoints(next);
    program.current?.setBreakpoints([...next]);
  };

  const jump = (addr: string) => {
    const t = BigInt(addr);
    let best: HTMLElement | null = null;
    let bestSize = Infinity;
    for (const el of root.current?.querySelectorAll<HTMLElement>("[data-addr]") ?? []) {
      const a = BigInt(el.dataset.addr!);
      const size = Number(el.dataset.size);
      if (t >= a && t < a + BigInt(size) && size <= bestSize) {
        best = el;
        bestSize = size;
      }
    }
    if (!best) return;
    best.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
    flashElement(best);
  };

  const ctx: TableContext = {
    open,
    toggle: (key) => {
      setMarking(false);
      setOpen((m) => new Map(m).set(key, !(m.get(key) ?? false)));
    },
    jump,
    prev: marking ? (snap?.prev ?? null) : null,
  };

  const state = snap?.state ?? null;
  const location = state?.location ?? null;
  const running = status === "running";

  const button = (action: Action, label: string, title: string) => (
    <button type="button" className="viz-btn" disabled={!enabled.includes(action)} onClick={() => act(action)} title={title}>
      {label}
    </button>
  );

  return (
    <div ref={root} className="viz" role="dialog" aria-label="memory visualizer">
      <header className="viz-toolbar">
        <div className="viz-btns">
          {running ? button("pause", "❚❚ pause", "pause") : button("continue", "▶ continue", "continue (c / f5)")}
          {button("over", "↓ over", "step over (↓ / n / f10)")}
          {button("into", "→ into", "step into (→ / s / f11)")}
          {button("out", "← out", "step out (← / o / shift-f11)")}
          {button("restart", "↻ restart", "restart")}
        </div>
        <div className="viz-status">
          <span className={`viz-st viz-st-${status}`}>{status === "stopped" ? "paused" : status}</span>
          {location && status === "stopped" && <span className="viz-loc">{location.func}() line {location.line}</span>}
        </div>
        <button
          type="button"
          className="viz-btn viz-term-toggle"
          aria-pressed={terminal}
          onClick={() => onTerminal(!terminal)}
          title={terminal ? "hide terminal" : "show terminal"}
        >
          {terminal ? "hide terminal" : "show terminal"}
        </button>
        <button type="button" className="viz-btn viz-collapse" onClick={onCollapse} title="collapse (esc)" aria-label="collapse">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M13.5 6.5h-4v-4M9.5 6.5 14 2M2.5 9.5h4v4M6.5 9.5 2 14" />
          </svg>
        </button>
      </header>
      <main
        ref={cols}
        className="viz-cols"
        style={{ "--src-w": `${layout.src}%`, "--stack-frac": `${layout.stack}%` } as CSSProperties}
      >
        <section className="viz-col viz-col-source">
          <div className="viz-head viz-head-main"><span className="viz-title">source</span></div>
          <SourceView
            source={code}
            current={location?.line ?? null}
            callers={state ? state.frames.filter((f) => f.index !== 0).map((f) => f.line) : []}
            breakpoints={breakpoints}
            revealKey={reveal.key}
            reveal={reveal.line}
            onToggleBreakpoint={toggleBreakpoint}
            onRunTo={(line) => {
              if (status === "stopped") program.current?.control({ action: "run_to", line });
            }}
          />
        </section>
        <div
          className="viz-handle viz-split-src"
          onPointerDown={(e) =>
            trackPointer(e, (ev) => {
              const el = cols.current!;
              const r = el.getBoundingClientRect();
              const pct = getComputedStyle(el).flexDirection === "column"
                ? (ev.clientY - r.top) / r.height
                : (ev.clientX - r.left) / r.width;
              setLayout((l) => ({ ...l, src: clampPct(pct * 100) }));
            })
          }
          onDoubleClick={() => setLayout((l) => ({ ...l, src: DEFAULT_LAYOUT.src }))}
        />
        <div ref={mem} className={`viz-mem viz-mem-${layout.mode}`}>
          <section className="viz-col viz-col-stack">
            <div className="viz-head viz-head-main"><span className="viz-title">stack</span></div>
            <div className="viz-body viz-stack">
              {state && (
                <div key={snap?.stop}>
                  <StackFrames
                    frames={state.frames}
                    ctx={ctx}
                    onFrame={(f: Frame) => setReveal((r) => ({ line: f.line, key: `${r.key}f` }))}
                  />
                </div>
              )}
            </div>
          </section>
          <div
            className="viz-handle viz-split-mem"
            onPointerDown={(e) =>
              trackPointer(e, (ev) => {
                const r = mem.current!.getBoundingClientRect();
                setLayout((l) => ({
                  ...l,
                  stack: clampPct(l.mode === "cols"
                    ? ((ev.clientX - r.left) / r.width) * 100
                    : ((ev.clientY - r.top) / r.height) * 100),
                }));
              })
            }
            onDoubleClick={() => setLayout((l) => ({ ...l, stack: DEFAULT_LAYOUT.stack }))}
          />
          <section className="viz-col viz-col-heap">
            <div
              className="viz-head viz-head-main viz-heap-head"
              onPointerDown={(e) => {
                let mode: Layout["mode"] | null = null;
                trackPointer(
                  e,
                  (ev) => {
                    const r = mem.current!.getBoundingClientRect();
                    mode = (ev.clientX - r.left) / r.width > (ev.clientY - r.top) / r.height ? "cols" : "rows";
                    setDropMode(mode);
                  },
                  () => {
                    setDropMode(null);
                    const next = mode;
                    if (next) setLayout((l) => (l.mode === next ? l : { ...l, mode: next, stack: DEFAULT_LAYOUT.stack }));
                  },
                );
              }}
            >
              <span className="viz-title">heap</span>
            </div>
            <div className="viz-body viz-heap">
              {state && (
                <div key={snap?.stop}>
                  <HeapBlocks state={state} ctx={ctx} />
                  {state.globals.length > 0 && (
                    <>
                      <div className="viz-head viz-sub-head"><span className="viz-title">globals</span></div>
                      <Globals state={state} ctx={ctx} />
                    </>
                  )}
                </div>
              )}
            </div>
          </section>
          {dropMode && <div className={`viz-drop viz-drop-${dropMode === "cols" ? "right" : "bottom"}`} />}
        </div>
      </main>
    </div>
  );
}
