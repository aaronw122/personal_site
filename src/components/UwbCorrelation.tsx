import { useRef } from "react";
import "./uwbCorrelationSim.css";
import useLazyMount from "../hooks/useLazyMount";

export default function UwbCorrelation() {
  const container = useRef<HTMLDivElement>(null);

  useLazyMount(
    container,
    async (element) => {
      const { mountUwbCorrelation } = await import("./uwbCorrelationSim.js");
      element.style.minHeight = "";
      return mountUwbCorrelation(element);
    },
    [],
  );

  return <div ref={container} style={{ minHeight: 520 }} />;
}
