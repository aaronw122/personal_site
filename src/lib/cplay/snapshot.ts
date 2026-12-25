import {
  ATE_BOOLEAN,
  ATE_FLOAT,
  canonical,
  isCharType,
  sizeOf,
  typeName,
  type CType,
} from "./ctype";
import type { DebugInfo, FuncInfo, Scope, VarInfo } from "./dwarf";
import type { DebugState, Frame, HeapBlock, PointerTarget, Var } from "./types";

const MAX_VALUES = 4096;
const MAX_CHILDREN = 64;
const MAX_FREED = 50;
const HEX_PREVIEW = 4;
const MAX_STRING = 256;

export interface StackFrame {
  func: FuncInfo;
  fb: number;
  entrySp: number;
  line: number;
  pc: number;
}

interface Block {
  id: number;
  addr: number;
  size: number;
  status: "live" | "freed";
}

export interface Layout {
  stackLow: number;
  stackHigh: number;
  segments: { name: string; start: number; end: number }[];
  dataEnd: number;
}

interface Bound {
  start: number;
  end: number;
  type: CType;
  name: string;
  where: string;
}

interface Owner {
  pointee: CType;
  cols: number | null;
  path: string;
}

export function hexa(a: number): string {
  return `0x${(a >>> 0).toString(16).padStart(8, "0")}`;
}

const CHAR_NAMES = new Map([
  [0, "\\0"],
  [9, "\\t"],
  [10, "\\n"],
  [13, "\\r"],
]);

function fmtChar(b: number): string {
  const name = CHAR_NAMES.get(b);
  if (name) return `'${name}'`;
  if (b >= 32 && b < 127) return `'${String.fromCharCode(b)}'`;
  return `'\\x${b.toString(16).padStart(2, "0")}'`;
}

function formatG(v: number): string {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? "nan" : v < 0 ? "-inf" : "inf";
  if (v === 0) return Object.is(v, -0) ? "-0" : "0";
  const [mantissa, exponent] = v.toExponential(5).split("e");
  const exp = Number(exponent);
  const strip = (s: string) => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);
  if (exp < -4 || exp >= 6) {
    return `${strip(mantissa)}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  return strip(v.toFixed(5 - exp));
}

function hexBytes(data: Uint8Array): string {
  return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join(" ");
}

function hexNumber(data: Uint8Array): string {
  let s = "0x";
  for (let i = data.length - 1; i >= 0; i--) s += data[i].toString(16).padStart(2, "0");
  return s;
}

function isScalar(t: CType): boolean {
  const c = canonical(t);
  return c.kind === "base" || c.kind === "enum";
}

function memberPath(path: string, member: string): string {
  if (path.startsWith("(*") && path.endsWith(")")) return `${path.slice(2, -1)}->${member}`;
  return `${path}.${member}`;
}

export class Heap {
  readonly blocks: Block[] = [];
  private nextId = 1;

  alloc(addr: number, size: number, old: number): void {
    const same = addr ? this.blocks.find((b) => b.addr === addr && b.status === "live") : undefined;
    if (old && old === addr && same) {
      same.size = size;
      return;
    }
    if (old) this.free(old);
    if (!addr) return;
    const kept = this.blocks.filter((b) => b.addr !== addr);
    this.blocks.length = 0;
    this.blocks.push(...kept, { id: this.nextId++, addr, size, status: "live" });
  }

  free(addr: number): void {
    for (const b of this.blocks) if (b.addr === addr && b.status === "live") b.status = "freed";
    const freed = this.blocks.filter((b) => b.status === "freed");
    if (freed.length <= MAX_FREED) return;
    const drop = new Set(freed.slice(0, freed.length - MAX_FREED));
    const kept = this.blocks.filter((b) => !drop.has(b));
    this.blocks.length = 0;
    this.blocks.push(...kept);
  }
}

export class Inspector {
  private readonly viewTypes = new Map<number, { type: CType; owner: string }>();
  private readonly lines: string[];
  private mem = new DataView(new ArrayBuffer(0));
  private bytes = new Uint8Array(0);
  private blocks: Block[] = [];
  private ranges: Bound[] = [];
  private typedOwner = new Map<number, Owner>();
  private curFrame: StackFrame | null = null;

  constructor(
    private readonly info: DebugInfo,
    source: string,
    private readonly layout: Layout,
  ) {
    this.lines = source.split(/\r?\n/);
  }

  snapshot(memory: ArrayBuffer, stack: StackFrame[], heap: Heap, reason: string): DebugState {
    this.mem = new DataView(memory);
    this.bytes = new Uint8Array(memory);
    this.blocks = heap.blocks.map((b) => ({ ...b }));
    this.ranges = [];
    this.typedOwner = new Map();
    const frames = [...stack].reverse();

    const frameVars = frames.map((f) => {
      const vars = [
        ...f.func.params.map((v) => ({ v, isParam: true })),
        ...this.inScope(f.func.scope, f.pc).map((v) => ({ v, isParam: false })),
      ].filter(({ v }) => v.location?.kind === "fbreg");
      for (const { v } of vars) this.addRange(v, this.varAddr(v, f), `in ${f.func.name}()`);
      return vars;
    });
    for (const g of this.info.globals) this.addRange(g, this.varAddr(g, null), "(global)");

    const outFrames: Frame[] = frames.map((f, index) => {
      this.curFrame = f;
      const vars = frameVars[index].map(({ v, isParam }) => {
        const j = this.valJson(v.type, this.varAddr(v, f), v.name, v);
        j.is_param = isParam;
        if (!isParam && v.line >= f.line) {
          j.uninitialized = true;
          if (j.kind === "pointer") j.target = { addr: j.value, region: "unknown", label: "garbage (not initialized yet)" };
        }
        return j;
      });
      return {
        index,
        func: f.func.name,
        file: this.info.file,
        line: f.line,
        sp: hexa(f.fb),
        size: f.entrySp - f.fb,
        vars,
      };
    });
    this.curFrame = frames[frames.length - 1] ?? null;
    const globals = this.info.globals.map((g) => {
      const addr = this.varAddr(g, null);
      const j = this.valJson(g.type, addr, g.name, g);
      const section = addr === null ? null : this.sectionName(addr);
      if (section) j.section = section;
      return j;
    });
    const top = frames[0];
    return {
      status: "stopped",
      reason,
      location: top ? { file: this.info.file, line: top.line, func: top.func.name } : null,
      frames: outFrames,
      globals,
      heap: this.heapJson(),
    };
  }

  private inScope(scope: Scope, pc: number): VarInfo[] {
    const out = [...scope.vars];
    for (const block of scope.blocks) {
      if (block.ranges.some(([lo, hi]) => lo <= pc && pc < hi)) out.push(...this.inScope(block.scope, pc));
    }
    return out;
  }

  private varAddr(v: VarInfo, frame: StackFrame | null): number | null {
    const loc = v.location;
    if (!loc) return null;
    if (loc.kind === "addr") return loc.addr;
    return frame ? (frame.fb + loc.offset) >>> 0 : null;
  }

  private addRange(v: VarInfo, addr: number | null, where: string): void {
    const size = sizeOf(v.type);
    if (addr !== null && size > 0) this.ranges.push({ start: addr, end: addr + size, type: v.type, name: v.name, where });
  }

  private read(addr: number, n: number): Uint8Array | null {
    if (addr < 0 || addr + n > this.bytes.length) return null;
    return this.bytes.slice(addr, addr + n);
  }

  private readInt(addr: number, size: number, signed: boolean): bigint | null {
    if (addr + size > this.bytes.length) return null;
    const m = this.mem;
    switch (size) {
      case 1:
        return BigInt(signed ? m.getInt8(addr) : m.getUint8(addr));
      case 2:
        return BigInt(signed ? m.getInt16(addr, true) : m.getUint16(addr, true));
      case 4:
        return BigInt(signed ? m.getInt32(addr, true) : m.getUint32(addr, true));
      case 8:
        return signed ? m.getBigInt64(addr, true) : m.getBigUint64(addr, true);
      default:
        return null;
    }
  }

  private scalarValue(t: CType, addr: number): string {
    const c = canonical(t);
    const size = sizeOf(c);
    if (addr + size > this.bytes.length) return "";
    if (c.kind === "base" && c.encoding === ATE_FLOAT) {
      if (size === 4) return String(Number(this.mem.getFloat32(addr, true).toPrecision(9)));
      if (size === 8) return String(this.mem.getFloat64(addr, true));
      return hexNumber(this.bytes.subarray(addr, addr + size));
    }
    if (c.kind === "base" && c.encoding === ATE_BOOLEAN) return this.bytes[addr] ? "true" : "false";
    if (isCharType(c)) return fmtChar(this.bytes[addr]);
    const signed = c.kind === "enum" || (c.kind === "base" && (c.encoding === 0x05 || c.encoding === 0x06));
    return String(this.readInt(addr, size, signed) ?? "");
  }

  private decode(elem: CType, data: Uint8Array, count: number): string[] {
    const c = canonical(elem);
    const es = sizeOf(c);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const out: string[] = [];
    const n = Math.min(count, Math.floor(data.length / Math.max(es, 1)));
    for (let i = 0; i < n; i++) {
      const at = i * es;
      if (isCharType(c)) out.push(fmtChar(data[at]));
      else if (c.kind === "base" && c.encoding === ATE_FLOAT && es === 4) out.push(formatG(view.getFloat32(at, true)));
      else if (c.kind === "base" && c.encoding === ATE_FLOAT && es === 8) out.push(formatG(view.getFloat64(at, true)));
      else if (c.kind === "base" && c.encoding === ATE_BOOLEAN) out.push(data[at] ? "true" : "false");
      else {
        const signed = c.kind === "enum" || (c.kind === "base" && (c.encoding === 0x05 || c.encoding === 0x06));
        if (es === 1) out.push(String(signed ? view.getInt8(at) : view.getUint8(at)));
        else if (es === 2) out.push(String(signed ? view.getInt16(at, true) : view.getUint16(at, true)));
        else if (es === 4) out.push(String(signed ? view.getInt32(at, true) : view.getUint32(at, true)));
        else if (es === 8) out.push(String(signed ? view.getBigInt64(at, true) : view.getBigUint64(at, true)));
        else out.push(hexNumber(data.subarray(at, at + es)));
      }
    }
    return out;
  }

  private cString(addr: number): string | null {
    if (addr >= this.bytes.length) return null;
    const end = this.bytes.indexOf(0, addr);
    const stop = end < 0 ? Math.min(this.bytes.length, addr + MAX_STRING) : Math.min(end, addr + MAX_STRING);
    return new TextDecoder().decode(this.bytes.subarray(addr, stop));
  }

  private blockAt(p: number): Block | null {
    let hit: Block | null = null;
    for (const b of this.blocks) {
      if (b.addr <= p && p < b.addr + Math.max(b.size, 1)) {
        if (b.status === "live") return b;
        hit = hit ?? b;
      }
    }
    return hit;
  }

  private sectionName(addr: number): string | null {
    const seg = this.layout.segments.find((s) => s.start <= addr && addr < s.end);
    if (seg) return seg.name || ".data";
    const last = this.layout.segments.reduce((m, s) => Math.max(m, s.end), 0);
    if (last && last <= addr && addr < this.layout.dataEnd) return ".bss";
    return null;
  }

  private pathIn(t: CType, base: number, p: number, name: string, depth = 0): string {
    const c = canonical(t);
    if (depth < 6 && c.kind === "array") {
      const es = sizeOf(c.elem);
      if (es > 0) {
        const idx = Math.floor((p - base) / es);
        if (idx >= 0 && idx < (c.count ?? 0)) return this.pathIn(c.elem, base + idx * es, p, `${name}[${idx}]`, depth + 1);
      }
    }
    if (depth < 6 && c.kind === "struct") {
      for (const m of c.members) {
        const ca = base + m.offset;
        if (ca <= p && p < ca + Math.max(sizeOf(m.type), 1) && sizeOf(m.type) >= 1) {
          return this.pathIn(m.type, ca, p, memberPath(name, m.name), depth + 1);
        }
      }
    }
    const off = p - base;
    return off === 0 ? name : `${name}+${off}`;
  }

  private classify(p: number, pointee: CType): PointerTarget {
    const addr = hexa(p);
    if (p === 0) return { addr, region: "null", label: "NULL" };
    const b = this.blockAt(p);
    if (b) {
      if (b.status === "freed") return { addr, region: "freed", label: "freed (dangling)" };
      const off = p - b.addr;
      return { addr, region: "heap", label: off ? `+${off} bytes` : null };
    }
    if (this.layout.stackLow <= p && p < this.layout.stackHigh) {
      const r = this.ranges.find((x) => x.start <= p && p < x.end && x.where !== "(global)");
      if (r) return { addr, region: "stack", label: `${this.pathIn(r.type, r.start, p, r.name)} ${r.where}` };
      return { addr, region: "stack", label: "stack (not a visible variable)" };
    }
    const sec = this.sectionName(p);
    if (sec) {
      const region = sec === ".rodata" ? "rodata" : "global";
      const r = this.ranges.find((x) => x.start <= p && p < x.end && x.where === "(global)");
      if (r) return { addr, region, label: this.pathIn(r.type, r.start, p, r.name) };
      let label = sec;
      if (isCharType(pointee)) {
        const s = this.cString(p);
        if (s !== null) label = JSON.stringify(s);
      }
      return { addr, region, label };
    }
    return { addr, region: "unknown", label: "not tracked (uninitialized or library memory)" };
  }

  private lookup(name: string): { v: VarInfo; addr: number } | null {
    const f = this.curFrame;
    if (f) {
      const vars = [...f.func.params, ...this.inScope(f.func.scope, f.pc)].reverse();
      const v = vars.find((x) => x.name === name);
      const addr = v ? this.varAddr(v, f) : null;
      if (v && addr !== null) return { v, addr };
    }
    const g = this.info.globals.find((x) => x.name === name);
    const addr = g ? this.varAddr(g, null) : null;
    return g && addr !== null ? { v: g, addr } : null;
  }

  private vlaCols(decl: VarInfo): number | null {
    const text = this.lines[decl.line - 1] ?? "";
    const escaped = decl.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp(`\\(\\s*\\*\\s*${escaped}\\s*\\)\\s*\\[([^\\]]+)\\]`).exec(text);
    if (!m) return null;
    const expr = m[1].trim();
    if (/^\d+$/.test(expr)) return Number(expr);
    if (!/^[A-Za-z_]\w*$/.test(expr)) return null;
    const found = this.lookup(expr);
    if (!found || !isScalar(found.v.type)) return null;
    const value = this.readInt(found.addr, sizeOf(found.v.type), true);
    return value === null ? null : Number(value);
  }

  private noteOwner(b: Block, p: number, ptr: CType, decl: VarInfo | null, path: string): void {
    if (p !== b.addr || this.typedOwner.has(b.id)) return;
    const c = canonical(ptr);
    if (c.kind !== "pointer") return;
    const pc = canonical(c.to);
    if (pc.kind === "void") return;
    let cols: number | null = null;
    if (pc.kind === "array" && (sizeOf(pc) === 0 || pc.count === null)) {
      cols = decl ? this.vlaCols(decl) : null;
      if (!cols) return;
    }
    this.typedOwner.set(b.id, { pointee: c.to, cols, path });
  }

  private valJson(t: CType, addr: number | null, name: string, decl: VarInfo | null, path?: string): Var {
    const j = this.valJsonInner(t, addr, name, decl, path ?? name);
    if (j.addr !== null && j.size > 0 && addr !== null) {
      const scalar = j.kind === "scalar" || j.kind === "pointer";
      const data = this.read(addr, scalar ? j.size : Math.min(j.size, HEX_PREVIEW));
      if (data) j.hex = scalar ? hexNumber(data) : hexBytes(data);
    }
    return j;
  }

  private valJsonInner(t: CType, addr: number | null, name: string, decl: VarInfo | null, path: string): Var {
    const c = canonical(t);
    const tname = typeName(t);
    const j: Var = { name, type: tname, addr: addr === null ? null : hexa(addr), size: sizeOf(t), kind: "scalar", value: "" };
    if (c.kind === "pointer") {
      const p = addr === null || addr + 4 > this.bytes.length ? 0 : this.mem.getUint32(addr, true);
      j.kind = "pointer";
      j.value = hexa(p);
      j.target = this.classify(p, c.to);
      const pt = canonical(c.to);
      if (pt.kind === "array" && pt.count === null && decl) {
        const cols = this.vlaCols(decl);
        if (cols) j.type = tname.replace("[]", `[${cols}]`);
      }
      const b = p ? this.blockAt(p) : null;
      if (b && b.status === "live") this.noteOwner(b, p, t, decl, path);
      return j;
    }
    if (c.kind === "array") return this.arrayJson(j, c.elem, addr, path);
    if (c.kind === "struct") {
      j.kind = "struct";
      j.value = "{…}";
      j.children = c.members
        .slice(0, MAX_CHILDREN)
        .map((m) =>
          this.valJson(m.type, addr === null ? null : addr + m.offset, m.name, null, memberPath(path, m.name)),
        );
      j.truncated = c.members.length > MAX_CHILDREN;
      return j;
    }
    if (addr !== null) j.value = this.scalarValue(c, addr);
    return j;
  }

  private arrayJson(j: Var, elem: CType, addr: number | null, path: string): Var {
    const es = sizeOf(elem);
    const count = es ? Math.floor(j.size / es) : 0;
    if (isScalar(elem) && addr !== null) {
      const n = Math.min(count, MAX_VALUES);
      const data = this.read(addr, n * es) ?? new Uint8Array(0);
      const hexes: string[] = [];
      for (let i = 0; i + es <= data.length; i += es) hexes.push(hexNumber(data.subarray(i, i + es)));
      Object.assign(j, {
        kind: "array",
        elem_type: typeName(elem),
        elem_size: es,
        count,
        values: this.decode(elem, data, n),
        truncated: count > n,
        hexes,
      });
      if (isCharType(elem)) {
        const nul = data.indexOf(0);
        j.value = JSON.stringify(new TextDecoder().decode(nul < 0 ? data : data.subarray(0, nul)));
      } else {
        j.value = `[${count}]`;
      }
      return j;
    }
    j.kind = "struct";
    j.value = `[${count}]`;
    j.children = [];
    for (let i = 0; i < Math.min(count, MAX_CHILDREN); i++) {
      j.children.push(this.valJson(elem, addr === null ? null : addr + i * es, `[${i}]`, null, `${path}[${i}]`));
    }
    j.truncated = count > MAX_CHILDREN;
    return j;
  }

  private viewType(b: Block, useCache: boolean): { type: CType; owner: string } | null {
    const info = this.typedOwner.get(b.id);
    if (!info) return useCache ? (this.viewTypes.get(b.id) ?? null) : null;
    const pc = canonical(info.pointee);
    let type: CType;
    if (info.cols && pc.kind === "array") {
      const es = sizeOf(pc.elem);
      const rows = es ? Math.floor(b.size / (info.cols * es)) : 0;
      const row: CType = { kind: "array", elem: pc.elem, count: info.cols };
      type = rows > 1 ? { kind: "array", elem: row, count: rows } : row;
    } else {
      const es = sizeOf(pc);
      if (es <= 0) return null;
      const n = Math.floor(b.size / es);
      if (n === 0) return null;
      type = n === 1 ? info.pointee : { kind: "array", elem: info.pointee, count: n };
    }
    const view = { type, owner: info.path };
    this.viewTypes.set(b.id, view);
    return view;
  }

  private heapJson(): HeapBlock[] {
    const views = new Map<number, Var>();
    let useCache = false;
    for (let round = 0; round < 16; round++) {
      let progressed = false;
      for (const b of this.blocks) {
        if (views.has(b.id) || b.status !== "live") continue;
        const vt = this.viewType(b, useCache);
        if (!vt) continue;
        const root = canonical(vt.type).kind === "array" ? vt.owner : `(*${vt.owner})`;
        views.set(b.id, this.valJson(vt.type, b.addr, root, null));
        progressed = true;
      }
      if (!progressed) {
        if (useCache) break;
        useCache = true;
      }
    }
    return this.blocks
      .filter((b) => b.status === "live")
      .map((b) => ({ id: b.id, addr: hexa(b.addr), size: b.size, status: "live", view: views.get(b.id) ?? this.rawView(b) }));
  }

  private rawView(b: Block): Var {
    const n = Math.min(b.size, 64);
    const data = this.read(b.addr, n) ?? new Uint8Array(0);
    return {
      name: "",
      type: `unsigned char[${b.size}]`,
      addr: hexa(b.addr),
      size: b.size,
      kind: "array",
      value: "",
      elem_type: "unsigned char",
      elem_size: 1,
      count: b.size,
      values: Array.from(data, String),
      hexes: Array.from(data, (x) => `0x${x.toString(16).padStart(2, "0")}`),
      hex: hexBytes(data.subarray(0, HEX_PREVIEW)),
      truncated: b.size > n,
    };
  }
}
