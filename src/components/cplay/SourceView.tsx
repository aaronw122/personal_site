import { useLayoutEffect, useMemo, useRef } from "react";
import { highlightLines } from "./highlight";

interface SourceViewProps {
  source: string;
  current: number | null;
  callers: number[];
  breakpoints: ReadonlySet<number>;
  revealKey: string;
  reveal: number | null;
  onToggleBreakpoint: (line: number) => void;
  onRunTo: (line: number) => void;
}

export default function SourceView({
  source,
  current,
  callers,
  breakpoints,
  revealKey,
  reveal,
  onToggleBreakpoint,
  onRunTo,
}: SourceViewProps) {
  const lines = useMemo(() => highlightLines(source), [source]);
  const box = useRef<HTMLDivElement>(null);
  const target = useRef(reveal);
  target.current = reveal;

  useLayoutEffect(() => {
    const el = box.current;
    const line = target.current;
    const row = line != null ? el?.querySelector<HTMLElement>(`[data-line="${line}"]`) : null;
    if (!el || !row) return;
    const r = row.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    if (r.top < b.top + 40 || r.bottom > b.bottom - 40) el.scrollTop += r.top - b.top - b.height / 2 + r.height / 2;
  }, [revealKey]);

  return (
    <div ref={box} className="viz-body viz-source">
      {lines.map((tokens, i) => {
        const n = i + 1;
        const cls = n === current ? " cur" : callers.includes(n) ? " caller" : "";
        return (
          <div key={n} data-line={n} className={`sl${cls}${breakpoints.has(n) ? " has-bp" : ""}`}>
            <span className="gut" onClick={() => onToggleBreakpoint(n)}>
              <span className="bp" />
              <span className="lno">{n}</span>
            </span>
            <span
              className="code"
              onDoubleClick={() => {
                window.getSelection()?.removeAllRanges();
                onRunTo(n);
              }}
            >
              {tokens.length
                ? tokens.map((t, j) => (t.cls ? <span key={j} className={t.cls}>{t.text}</span> : t.text))
                : " "}
            </span>
          </div>
        );
      })}
    </div>
  );
}
