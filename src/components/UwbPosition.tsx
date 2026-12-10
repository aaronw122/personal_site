import { useRef } from "react";
import "./uwbPositionSim.css";
import useLazyMount from "../hooks/useLazyMount";

export default function UwbPosition() {
  const container = useRef<HTMLDivElement>(null);

  useLazyMount(
    container,
    async (element) => {
      const { mountUwbPosition } = await import("./uwbPositionSim.js");
      element.style.minHeight = "";
      return mountUwbPosition(element);
    },
    [],
  );

  return <div ref={container} style={{ minHeight: 280 }} />;
}
