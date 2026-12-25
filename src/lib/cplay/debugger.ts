import { parseDebugInfo, type DebugInfo, type FuncInfo } from "./dwarf";
import { ACTIONS, CMD_ACTION, CMD_LINE, CMD_SEQ, PAUSE, type Channels, type WorkerMessage } from "./shared";
import { Heap, Inspector, type Layout, type StackFrame } from "./snapshot";
import { instrument, parseModule, Reader, sleb, uleb, type FunctionPatch, type WasmModule } from "./wasm";

interface Row {
  func: FuncInfo;
  line: number;
  address: number;
}

type Mode = "start" | "run" | "over" | "into" | "out" | "run_to";

function stackTop(mod: WasmModule, sp: number): number {
  const globals = mod.sections.find((s) => s.id === 6);
  if (!globals) return 0;
  const r = new Reader(mod.bytes, globals.payload);
  const count = r.uleb();
  for (let i = 0; i < count; i++) {
    r.pos += 2;
    const value = r.u8() === 0x41 ? r.sleb() : 0;
    while (r.u8() !== 0x0b);
    if (i === sp) return value >>> 0;
  }
  return 0;
}

function hookIndex(imports: Map<string, number>, name: string): number {
  const index = imports.get(`mv.${name}`);
  if (index === undefined) throw new Error(`debug build is missing the mv.${name} hook`);
  return index;
}

export class Debugger {
  readonly wasm: Uint8Array<ArrayBuffer>;
  readonly info: DebugInfo;
  private readonly rows: Row[] = [];
  private readonly stack: StackFrame[] = [];
  private readonly heap = new Heap();
  private readonly inspector: Inspector;
  private readonly layout: Layout;
  private memory: WebAssembly.Memory | null = null;
  private mode: Mode = "start";
  private startDepth = 0;
  private startLine = 0;
  private runTo = 0;
  private seq = 0;

  constructor(
    original: Uint8Array,
    source: string,
    private readonly io: Channels,
    private readonly post: (message: WorkerMessage) => void,
  ) {
    const mod = parseModule(original);
    this.info = parseDebugInfo(mod.custom);
    const step = hookIndex(mod.imports, "step");
    const enter = hookIndex(mod.imports, "enter");
    const leave = hookIndex(mod.imports, "leave");
    const sp = mod.globalNames.get("__stack_pointer") ?? 0;
    const patches = new Map<number, FunctionPatch>();
    for (const func of this.info.functions) {
      const body = mod.bodies.find((b) => b.start - mod.codePayload <= func.low && func.low < b.end - mod.codePayload);
      if (!body) continue;
      const own = this.info.rows.filter((r) => r.address >= func.low && r.address < func.high);
      const prologue = own.find((r) => r.prologueEnd);
      const from = prologue ? prologue.address : (own[1]?.address ?? func.high);
      const byAddress = new Map<number, number>();
      for (const r of own) if (r.isStmt && r.line > 0 && r.address >= from) byAddress.set(r.address, r.line);
      const fb = func.frameBase;
      const base = fb ? [fb.global ? 0x23 : 0x20, ...uleb(fb.index)] : [0x41, 0];
      const at = new Map<number, number[]>();
      for (const [address, line] of byAddress) {
        const id = this.rows.length;
        this.rows.push({ func, line, address });
        at.set(mod.codePayload + address, [...base, 0x41, ...sleb(id), 0x10, ...uleb(step)]);
      }
      patches.set(body.index, {
        entry: [0x23, ...uleb(sp), 0x41, ...sleb(func.id), 0x10, ...uleb(enter)],
        leave: [0x10, ...uleb(leave)],
        at,
      });
    }
    this.wasm = instrument(mod, patches);
    this.layout = { stackLow: 0, stackHigh: stackTop(mod, sp), segments: mod.segments, dataEnd: 0 };
    this.inspector = new Inspector(this.info, source, this.layout);
  }

  attach(instance: WebAssembly.Instance, memory: WebAssembly.Memory): void {
    this.memory = memory;
    const dataEnd = instance.exports.__data_end;
    if (dataEnd instanceof WebAssembly.Global) this.layout.dataEnd = Number(dataEnd.value);
  }

  imports(): WebAssembly.ModuleImports {
    return {
      step: (fb: number, row: number) => this.step(fb >>> 0, row),
      enter: (sp: number, func: number) => {
        const f = this.info.functions[func];
        this.stack.push({ func: f, fb: sp >>> 0, entrySp: sp >>> 0, line: 0, pc: f.low });
      },
      leave: () => {
        this.stack.pop();
      },
      heap_alloc: (p: number, size: number, old: number) => this.heap.alloc(p >>> 0, size >>> 0, old >>> 0),
      heap_free: (p: number) => this.heap.free(p >>> 0),
    };
  }

  pauseWhileBlocked(): void {
    if (Atomics.load(this.io.ctl, PAUSE) && this.stack.length > 0) this.stop("pause");
  }

  private step(fb: number, id: number): void {
    const row = this.rows[id];
    let top = this.stack[this.stack.length - 1];
    if (!top || top.func !== row.func) {
      let i = this.stack.length - 1;
      while (i >= 0 && this.stack[i].func !== row.func) i--;
      if (i >= 0) this.stack.length = i + 1;
      else this.stack.push({ func: row.func, fb, entrySp: fb, line: 0, pc: row.func.low });
      top = this.stack[this.stack.length - 1];
    }
    const prevLine = top.line;
    top.fb = fb;
    top.line = row.line;
    top.pc = row.address;
    const depth = this.stack.length;
    if (Atomics.load(this.io.ctl, PAUSE)) return this.stop("pause");
    if (row.line !== prevLine) {
      if (this.io.breakpoints[row.line]) return this.stop("breakpoint");
      if (this.mode === "run_to" && row.line === this.runTo) return this.stop("breakpoint");
    }
    switch (this.mode) {
      case "start":
        if (row.func.name === "main") this.stop("entry");
        return;
      case "over":
        if (depth < this.startDepth || (depth === this.startDepth && row.line !== this.startLine)) this.stop("step");
        return;
      case "into":
        if (depth !== this.startDepth || row.line !== this.startLine) this.stop("step");
        return;
      case "out":
        if (depth < this.startDepth) this.stop("step");
        return;
      default:
        return;
    }
  }

  private stop(reason: string): void {
    const { ctl } = this.io;
    Atomics.store(ctl, PAUSE, 0);
    if (this.memory) this.post({ type: "stop", state: this.inspector.snapshot(this.memory.buffer, this.stack, this.heap, reason) });
    while (Atomics.load(ctl, CMD_SEQ) === this.seq) Atomics.wait(ctl, CMD_SEQ, this.seq);
    this.seq = Atomics.load(ctl, CMD_SEQ);
    const action = ACTIONS[Atomics.load(ctl, CMD_ACTION)];
    const depth = this.stack.length;
    this.startDepth = depth;
    this.startLine = this.stack[depth - 1]?.line ?? 0;
    if (action === "run_to") this.runTo = Atomics.load(ctl, CMD_LINE);
    this.mode = action === "continue" || (action === "out" && depth < 2) ? "run" : action;
    Atomics.store(ctl, PAUSE, 0);
    this.post({ type: "running" });
  }
}
