import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import usePageTitle from "../hooks/usePageTitle";
import { isCrossOriginIsolated } from "../lib/cplay";
import conwaySource from "../lib/cplay/programs/conway.c.txt?raw";
import Editor from "../components/cplay/Editor";
import type { Shell } from "../components/cplay/shell";
import type { SourceFile } from "../components/cplay/vfs";
import "../components/cplay/cplay.css";

const FloatingTerminal = lazy(() => import("../components/cplay/FloatingTerminal"));
const Visualizer = lazy(() => import("../components/cplay/Visualizer"));

const RELOAD_KEY = "cplay.isolation-reload";
const MIN_WORKSPACE_HEIGHT = 240;
const MIN_STACKED_WORKSPACE_HEIGHT = 420;
const STACKED = "(max-width: 900px)";
const VIZ_TERMINAL_KEY = "cplay.viz-terminal";

export default function Conway() {
  usePageTitle("game of life");
  const [ready, setReady] = useState(false);
  const [shell, setShell] = useState<Shell | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [vizTerminal, setVizTerminal] = useState(() => localStorage.getItem(VIZ_TERMINAL_KEY) === "1");
  const buffer = useRef(conwaySource);
  const terminalSlot = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const source = useCallback(() => buffer.current, []);
  const replaceBuffer = useRef<((text: string) => void) | null>(null);
  const file = useMemo<SourceFile>(
    () => ({
      name: "conway.c",
      read: () => buffer.current,
      write: (text) => {
        buffer.current = text;
        replaceBuffer.current?.(text);
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("conway-no-scroll");
    window.scrollTo(0, 0);
    const fit = () => {
      const box = workspace.current!;
      const shell = box.closest(".layout-shell")!;
      const below = shell.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
      const height = window.innerHeight - box.getBoundingClientRect().top - below;
      const min = matchMedia(STACKED).matches ? MIN_STACKED_WORKSPACE_HEIGHT : MIN_WORKSPACE_HEIGHT;
      box.style.height = `${Math.max(min, height)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      root.classList.remove("conway-no-scroll");
    };
  }, []);

  useEffect(() => {
    localStorage.setItem(VIZ_TERMINAL_KEY, vizTerminal ? "1" : "0");
  }, [vizTerminal]);

  useEffect(() => {
    if (isCrossOriginIsolated()) {
      sessionStorage.removeItem(RELOAD_KEY);
      setReady(true);
    } else if (!sessionStorage.getItem(RELOAD_KEY)) {
      sessionStorage.setItem(RELOAD_KEY, "1");
      location.reload();
    } else setReady(true);
  }, []);

  return (
    <div className="conway-page">
      <h2 className="conway-title">game of life</h2>
      <p className="conway-description">conway's game of life in c, compiled and run right here in your browser.</p>
      <p className="conway-mobile-note">(this is best viewed on a desktop.)</p>
      <div ref={workspace} className="conway-workspace">
        <Editor
          initial={conwaySource}
          onChange={(text) => {
            buffer.current = text;
          }}
          onExpand={() => setExpanded(true)}
          replace={replaceBuffer}
        />
        <div ref={terminalSlot} className="conway-terminal-slot" />
      </div>
      <p className="conway-note">(yes, this was written by hand in oct of 2026. it's cool to learn about computers.)</p>
      {ready &&
        createPortal(
          <>
            <Suspense fallback={null}>
              {expanded && shell && (
                <Visualizer
                  shell={shell}
                  source={source}
                  onCollapse={() => setExpanded(false)}
                  terminal={vizTerminal}
                  onTerminal={setVizTerminal}
                />
              )}
            </Suspense>
            <Suspense fallback={null}>
              <FloatingTerminal
                anchor={terminalSlot}
                expanded={expanded}
                shown={!expanded || vizTerminal}
                onHide={() => setVizTerminal(false)}
                file={file}
                onShell={setShell}
              />
            </Suspense>
          </>,
          document.body,
        )}
    </div>
  );
}
