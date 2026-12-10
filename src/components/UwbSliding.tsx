import { useRef } from "react";
import "./uwbSlidingSim.css";
import useLazyMount from "../hooks/useLazyMount";

export default function UwbSliding() {
  const container = useRef<HTMLDivElement>(null);

  useLazyMount(
    container,
    async (element) => {
      const { mountUwbSliding } = await import("./uwbSlidingSim.js");
      element.style.minHeight = "";
      return mountUwbSliding(element);
    },
    [],
  );

  return <div ref={container} style={{ minHeight: 380 }} />;
}
