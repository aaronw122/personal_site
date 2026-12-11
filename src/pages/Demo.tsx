import { useEffect, useRef } from "react";
import BackgroundImage from "../components/BackgroundImage";
import GenerativeSwirls from "../components/GenerativeSwirls";
import usePageTitle from "../hooks/usePageTitle";
import "../components/demoWalkSim.css";

export default function Demo() {
  usePageTitle("live walk");
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let cleanup: (() => void) | undefined;
    let disposed = false;
    Promise.all([
      import("../components/demoWalkSim.js"),
      fetch("/demo/track.json").then((response) => response.json()),
    ]).then(([{ mountDemoWalk }, track]) => {
      if (disposed) return;
      cleanup = mountDemoWalk(element, { video: "/demo/walk.mp4", track });
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  return (
    <>
      <BackgroundImage />
      <GenerativeSwirls />
      <div className="demo-page">
        <header className="demo-intro">
          <h1>live walk</h1>
        </header>
        <div ref={container} />
      </div>
    </>
  );
}
