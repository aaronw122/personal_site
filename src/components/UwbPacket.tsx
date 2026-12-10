import { useEffect, useRef } from "react";
import "./uwbPacketDiagram.css";
import { mountUwbPacket } from "./uwbPacketDiagram.js";

export default function UwbPacket({ source }: { source: string }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container.current) return;
    return mountUwbPacket(container.current, source);
  }, [source]);

  return <div ref={container} style={{ minHeight: 150 }} />;
}
