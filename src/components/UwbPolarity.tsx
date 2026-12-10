import { useRef } from "react";
import "./uwbPolaritySim.css";
import useLazyMount from "../hooks/useLazyMount";

export default function UwbPolarity({ source }: { source: string }) {
  const container = useRef<HTMLDivElement>(null);

  useLazyMount(
    container,
    async (element) => {
      const { mountUwbPolarity } = await import("./uwbPolaritySim.js");
      element.style.minHeight = "";
      return mountUwbPolarity(element, source);
    },
    [source],
  );

  return <div ref={container} style={{ minHeight: 560 }} />;
}
