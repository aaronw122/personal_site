export interface CompileResult {
  ok: boolean;
  wasm?: Uint8Array;
  output: string;
}

export interface TermSize {
  cols: number;
  rows: number;
}

export interface TermMode {
  echo: boolean;
  icanon: boolean;
}

export type DebugCommand =
  | { action: "over" | "into" | "out" | "continue" | "pause" }
  | { action: "run_to"; line: number };

export interface ProgramHandlers {
  onOutput: (data: Uint8Array) => void;
  onTermMode: (mode: TermMode) => void;
  onExit: (code: number | null) => void;
  onStop?: (state: DebugState) => void;
  onRunning?: () => void;
}

export interface Program {
  resize: (size: TermSize) => void;
  stdin: (data: Uint8Array) => void;
  kill: () => void;
  control: (cmd: DebugCommand) => void;
  setBreakpoints: (lines: number[]) => void;
}

export type VarKind = "scalar" | "pointer" | "struct" | "array";

export type Region = "null" | "heap" | "freed" | "stack" | "global" | "rodata" | "unknown";

export interface PointerTarget {
  addr: string;
  region: Region;
  label: string | null;
}

export interface Var {
  name: string;
  type: string;
  kind: VarKind;
  value: string;
  size: number;
  addr: string | null;
  hex?: string;
  target?: PointerTarget;
  children?: Var[];
  values?: string[];
  hexes?: string[];
  elem_type?: string;
  elem_size?: number;
  count?: number;
  truncated?: boolean;
  is_param?: boolean;
  uninitialized?: boolean;
  section?: string;
}

export interface Frame {
  index: number;
  func: string;
  file: string;
  line: number;
  sp: string;
  size: number;
  vars: Var[];
}

export interface HeapBlock {
  id: number;
  addr: string;
  size: number;
  status: "live";
  view: Var;
}

export interface DebugState {
  status: "stopped";
  reason: string;
  location: { file: string; line: number; func: string } | null;
  frames: Frame[];
  globals: Var[];
  heap: HeapBlock[];
}
