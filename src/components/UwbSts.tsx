import { useRef } from "react";
import "./uwbStsSim.css";
import useLazyMount from "../hooks/useLazyMount";

export default function UwbSts() {
  const container = useRef<HTMLDivElement>(null);

  useLazyMount(
    container,
    async (element) => {
      const { mountUwbSts } = await import("./uwbStsSim.js");
      element.style.minHeight = "";
      return mountUwbSts(element);
    },
    [],
  );

  return <div ref={container} style={{ minHeight: 420 }} />;
}
