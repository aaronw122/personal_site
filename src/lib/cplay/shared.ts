import type { DebugState } from "./types";

export const SIZE = 0;
export const DOOR = 1;
export const OUT_W = 2;
export const OUT_R = 3;
export const IN_W = 4;
export const IN_R = 5;
export const IN_EOF = 6;
export const PAUSE = 7;
export const CMD_SEQ = 8;
export const CMD_ACTION = 9;
export const CMD_LINE = 10;

const CTL_BYTES = 64;
export const OUT_SIZE = 1 << 20;
export const IN_SIZE = 1 << 16;
export const BP_LINES = 1 << 16;

export const ACTIONS = ["over", "into", "out", "continue", "run_to"] as const;

export interface Channels {
  ctl: Int32Array;
  out: Uint8Array;
  input: Uint8Array;
  breakpoints: Uint8Array;
}

export function channels(sab: SharedArrayBuffer): Channels {
  return {
    ctl: new Int32Array(sab, 0, CTL_BYTES / 4),
    out: new Uint8Array(sab, CTL_BYTES, OUT_SIZE),
    input: new Uint8Array(sab, CTL_BYTES + OUT_SIZE, IN_SIZE),
    breakpoints: new Uint8Array(sab, CTL_BYTES + OUT_SIZE + IN_SIZE, BP_LINES),
  };
}

export function sharedBytes(): number {
  return CTL_BYTES + OUT_SIZE + IN_SIZE + BP_LINES;
}

export function ringWrite(ctl: Int32Array, ring: Uint8Array, w: number, r: number, data: Uint8Array): number {
  const head = Atomics.load(ctl, w);
  const used = (head - Atomics.load(ctl, r)) | 0;
  const n = Math.min(data.length, ring.length - used);
  const mask = ring.length - 1;
  for (let i = 0; i < n; i++) ring[(head + i) & mask] = data[i];
  if (n > 0) Atomics.store(ctl, w, (head + n) | 0);
  return n;
}

export function ringAvailable(ctl: Int32Array, w: number, r: number): number {
  return (Atomics.load(ctl, w) - Atomics.load(ctl, r)) | 0;
}

export function ringRead(ctl: Int32Array, ring: Uint8Array, w: number, r: number, max: number): Uint8Array {
  const tail = Atomics.load(ctl, r);
  const n = Math.min(max, (Atomics.load(ctl, w) - tail) | 0);
  const out = new Uint8Array(n);
  const mask = ring.length - 1;
  for (let i = 0; i < n; i++) out[i] = ring[(tail + i) & mask];
  if (n > 0) {
    Atomics.store(ctl, r, (tail + n) | 0);
    Atomics.notify(ctl, r);
  }
  return out;
}

export interface StartMessage {
  wasm: Uint8Array<ArrayBuffer>;
  sab: SharedArrayBuffer;
  debugSource: string | null;
}

export type WorkerMessage =
  | { type: "termmode"; echo: boolean; icanon: boolean }
  | { type: "stop"; state: DebugState }
  | { type: "running" }
  | { type: "exit"; code: number };
