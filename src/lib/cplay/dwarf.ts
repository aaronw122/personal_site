import { VOID, type CType, type Member } from "./ctype";
import { Reader } from "./wasm";

const TAG = {
  arrayType: 0x01,
  enumerationType: 0x04,
  formalParameter: 0x05,
  lexicalBlock: 0x0b,
  member: 0x0d,
  pointerType: 0x0f,
  compileUnit: 0x11,
  structureType: 0x13,
  subroutineType: 0x15,
  typedef: 0x16,
  unionType: 0x17,
  unspecifiedParameters: 0x18,
  subrangeType: 0x21,
  baseType: 0x24,
  constType: 0x26,
  subprogram: 0x2e,
  variable: 0x34,
  volatileType: 0x35,
  restrictType: 0x37,
  atomicType: 0x47,
};

const AT = {
  location: 0x02,
  name: 0x03,
  byteSize: 0x0b,
  stmtList: 0x10,
  lowPc: 0x11,
  highPc: 0x12,
  upperBound: 0x2f,
  count: 0x37,
  dataMemberLocation: 0x38,
  declLine: 0x3b,
  encoding: 0x3e,
  frameBase: 0x40,
  type: 0x49,
  ranges: 0x55,
};

const FORM_ADDR = 0x01;

type AttrValue =
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "block"; value: Uint8Array }
  | { kind: "ref"; value: number };

interface Die {
  offset: number;
  tag: number;
  attrs: Map<number, AttrValue>;
  highIsOffset: boolean;
  children: Die[];
}

interface Abbrev {
  tag: number;
  children: boolean;
  specs: [number, number][];
}

export type Location = { kind: "fbreg"; offset: number } | { kind: "addr"; addr: number };

export interface VarInfo {
  name: string;
  type: CType;
  location: Location | null;
  line: number;
}

export interface Scope {
  vars: VarInfo[];
  blocks: { ranges: [number, number][]; scope: Scope }[];
}

export interface FuncInfo {
  id: number;
  name: string;
  low: number;
  high: number;
  frameBase: { global: boolean; index: number } | null;
  params: VarInfo[];
  scope: Scope;
}

export interface LineRow {
  address: number;
  line: number;
  isStmt: boolean;
  prologueEnd: boolean;
}

export interface DebugInfo {
  file: string;
  functions: FuncInfo[];
  globals: VarInfo[];
  rows: LineRow[];
}

function parseAbbrevs(bytes: Uint8Array, offset: number): Map<number, Abbrev> {
  const r = new Reader(bytes, offset);
  const out = new Map<number, Abbrev>();
  for (;;) {
    const code = r.uleb();
    if (code === 0) return out;
    const tag = r.uleb();
    const children = r.u8() === 1;
    const specs: [number, number][] = [];
    for (;;) {
      const name = r.uleb();
      const form = r.uleb();
      if (name === 0 && form === 0) break;
      specs.push([name, form]);
    }
    out.set(code, { tag, children, specs });
  }
}

function readForm(r: Reader, form: number, cuOffset: number, str: Uint8Array): AttrValue {
  switch (form) {
    case 0x01:
    case 0x06:
    case 0x17:
      return { kind: "num", value: r.u32() };
    case 0x03:
      return { kind: "block", value: readBlock(r, r.u16()) };
    case 0x04:
      return { kind: "block", value: readBlock(r, r.u32()) };
    case 0x05:
      return { kind: "num", value: r.u16() };
    case 0x07: {
      const lo = r.u32();
      return { kind: "num", value: lo + r.u32() * 2 ** 32 };
    }
    case 0x08:
      return { kind: "str", value: r.cstring() };
    case 0x09:
    case 0x18:
      return { kind: "block", value: readBlock(r, r.uleb()) };
    case 0x0a:
      return { kind: "block", value: readBlock(r, r.u8()) };
    case 0x0b:
    case 0x0c:
      return { kind: "num", value: r.u8() };
    case 0x0d:
      return { kind: "num", value: r.sleb() };
    case 0x0e:
      return { kind: "str", value: new Reader(str, r.u32()).cstring() };
    case 0x0f:
      return { kind: "num", value: r.uleb() };
    case 0x10:
      return { kind: "ref", value: r.u32() };
    case 0x11:
      return { kind: "ref", value: cuOffset + r.u8() };
    case 0x12:
      return { kind: "ref", value: cuOffset + r.u16() };
    case 0x13:
      return { kind: "ref", value: cuOffset + r.u32() };
    case 0x14: {
      const lo = r.u32();
      r.u32();
      return { kind: "ref", value: cuOffset + lo };
    }
    case 0x15:
      return { kind: "ref", value: cuOffset + r.uleb() };
    case 0x16:
      return readForm(r, r.uleb(), cuOffset, str);
    case 0x19:
      return { kind: "num", value: 1 };
    case 0x20:
      r.pos += 8;
      return { kind: "num", value: 0 };
    default:
      throw new Error(`unsupported DWARF form 0x${form.toString(16)}`);
  }
}

function readBlock(r: Reader, n: number): Uint8Array {
  const b = r.bytes.subarray(r.pos, r.pos + n);
  r.pos += n;
  return b;
}

function parseUnits(info: Uint8Array, abbrevBytes: Uint8Array, str: Uint8Array): Die[] {
  const units: Die[] = [];
  const r = new Reader(info);
  while (r.pos < info.length) {
    const cuOffset = r.pos;
    const length = r.u32();
    const end = r.pos + length;
    const version = r.u16();
    if (version !== 4) throw new Error(`unsupported DWARF version ${version}`);
    const abbrevs = parseAbbrevs(abbrevBytes, r.u32());
    r.u8();
    const stack: Die[] = [];
    while (r.pos < end) {
      const offset = r.pos;
      const code = r.uleb();
      if (code === 0) {
        stack.pop();
        continue;
      }
      const abbrev = abbrevs.get(code);
      if (!abbrev) throw new Error(`bad DWARF abbreviation ${code}`);
      const die: Die = { offset, tag: abbrev.tag, attrs: new Map(), highIsOffset: false, children: [] };
      for (const [name, form] of abbrev.specs) {
        die.attrs.set(name, readForm(r, form, cuOffset, str));
        if (name === AT.highPc) die.highIsOffset = form !== FORM_ADDR;
      }
      const parent = stack[stack.length - 1];
      if (parent) parent.children.push(die);
      else units.push(die);
      if (abbrev.children) stack.push(die);
    }
    r.pos = end;
  }
  return units;
}

function num(die: Die, at: number): number | null {
  const v = die.attrs.get(at);
  return v?.kind === "num" ? v.value : null;
}

function text(die: Die, at: number): string | null {
  const v = die.attrs.get(at);
  return v?.kind === "str" ? v.value : null;
}

function block(die: Die, at: number): Uint8Array | null {
  const v = die.attrs.get(at);
  return v?.kind === "block" ? v.value : null;
}

function parseLocation(expr: Uint8Array): Location | null {
  const r = new Reader(expr);
  const op = r.u8();
  if (op === 0x91) return { kind: "fbreg", offset: r.sleb() };
  if (op === 0x03) return { kind: "addr", addr: r.u32() };
  return null;
}

function parseFrameBase(expr: Uint8Array): FuncInfo["frameBase"] {
  const r = new Reader(expr);
  if (r.u8() !== 0xed) return null;
  const kind = r.uleb();
  if (kind === 0) return { global: false, index: r.uleb() };
  if (kind === 1) return { global: true, index: r.uleb() };
  if (kind === 3) return { global: true, index: r.u32() };
  return null;
}

class TypeTable {
  private readonly cache = new Map<number, CType>();

  constructor(private readonly dies: Map<number, Die>) {}

  of(die: Die): CType {
    const ref = die.attrs.get(AT.type);
    return ref?.kind === "ref" ? this.at(ref.value) : VOID;
  }

  private at(offset: number): CType {
    const cached = this.cache.get(offset);
    if (cached) return cached;
    const die = this.dies.get(offset);
    if (!die) return VOID;
    const name = text(die, AT.name);
    const size = num(die, AT.byteSize) ?? 0;
    switch (die.tag) {
      case TAG.baseType:
        return this.keep(offset, { kind: "base", name: name ?? "?", size, encoding: num(die, AT.encoding) ?? 0 });
      case TAG.enumerationType:
        return this.keep(offset, { kind: "enum", name, size });
      case TAG.pointerType: {
        const t: CType = { kind: "pointer", to: VOID };
        this.cache.set(offset, t);
        t.to = this.of(die);
        return t;
      }
      case TAG.typedef:
        return this.keep(offset, { kind: "typedef", name: name ?? "?", to: this.of(die) });
      case TAG.constType:
      case TAG.volatileType:
      case TAG.restrictType:
      case TAG.atomicType: {
        const qualifier = { [TAG.constType]: "const", [TAG.volatileType]: "volatile", [TAG.restrictType]: "restrict" }[
          die.tag
        ];
        const to = this.of(die);
        return this.keep(offset, qualifier ? { kind: "qualified", qualifier, to } : to);
      }
      case TAG.structureType:
      case TAG.unionType: {
        const members: Member[] = [];
        const keyword = die.tag === TAG.unionType ? "union" : "struct";
        this.cache.set(offset, { kind: "struct", keyword, name, size, members });
        for (const child of die.children) {
          if (child.tag !== TAG.member) continue;
          const expr = block(child, AT.dataMemberLocation);
          const memberOffset = expr ? new Reader(expr, 1).uleb() : (num(child, AT.dataMemberLocation) ?? 0);
          members.push({ name: text(child, AT.name) ?? "", type: this.of(child), offset: memberOffset });
        }
        return this.at(offset);
      }
      case TAG.arrayType: {
        let t = this.of(die);
        const subranges = die.children.filter((c) => c.tag === TAG.subrangeType);
        for (let i = subranges.length - 1; i >= 0; i--) {
          const count = num(subranges[i], AT.count);
          const upper = num(subranges[i], AT.upperBound);
          t = { kind: "array", elem: t, count: count ?? (upper === null ? null : upper + 1) };
        }
        return this.keep(offset, t);
      }
      case TAG.subroutineType: {
        const params = die.children.filter((c) => c.tag === TAG.formalParameter).map((c) => this.of(c));
        const variadic = die.children.some((c) => c.tag === TAG.unspecifiedParameters);
        return this.keep(offset, { kind: "func", ret: this.of(die), params, variadic });
      }
      default:
        return VOID;
    }
  }

  private keep(offset: number, t: CType): CType {
    this.cache.set(offset, t);
    return t;
  }
}

function parseRanges(ranges: Uint8Array, offset: number, base: number): [number, number][] {
  const r = new Reader(ranges, offset);
  const out: [number, number][] = [];
  let b = base;
  for (;;) {
    const lo = r.u32();
    const hi = r.u32();
    if (lo === 0 && hi === 0) return out;
    if (lo === 0xffffffff) b = hi;
    else out.push([b + lo, b + hi]);
  }
}

function pcRanges(die: Die, ranges: Uint8Array, cuBase: number): [number, number][] {
  const low = num(die, AT.lowPc);
  const high = num(die, AT.highPc);
  if (low !== null && high !== null) return [[low, die.highIsOffset ? low + high : high]];
  const off = num(die, AT.ranges);
  return off === null ? [] : parseRanges(ranges, off, cuBase);
}

function parseLines(bytes: Uint8Array, offset: number, file: string): LineRow[] {
  const r = new Reader(bytes, offset);
  const end = r.pos + 4 + r.u32();
  r.u16();
  const headerLength = r.u32();
  const programStart = r.pos + headerLength;
  const minInst = r.u8();
  r.u8();
  const defaultIsStmt = r.u8() !== 0;
  const lineBase = (r.u8() << 24) >> 24;
  const lineRange = r.u8();
  const opcodeBase = r.u8();
  const lengths = [0];
  for (let i = 1; i < opcodeBase; i++) lengths.push(r.u8());
  while (r.cstring() !== "");
  let fileIndex = 0;
  for (let i = 1; ; i++) {
    const name = r.cstring();
    if (name === "") break;
    const dir = r.uleb();
    r.uleb();
    r.uleb();
    if (dir === 0 && name === file && fileIndex === 0) fileIndex = i;
  }
  r.pos = programStart;
  const rows: LineRow[] = [];
  let address = 0;
  let fileNo = 1;
  let line = 1;
  let isStmt = defaultIsStmt;
  let prologueEnd = false;
  const reset = () => {
    address = 0;
    fileNo = 1;
    line = 1;
    isStmt = defaultIsStmt;
    prologueEnd = false;
  };
  const emit = () => {
    if (fileNo === fileIndex) rows.push({ address, line, isStmt, prologueEnd });
    prologueEnd = false;
  };
  while (r.pos < end) {
    const op = r.u8();
    if (op >= opcodeBase) {
      const adj = op - opcodeBase;
      address += Math.floor(adj / lineRange) * minInst;
      line += lineBase + (adj % lineRange);
      emit();
    } else if (op === 0) {
      const len = r.uleb();
      const next = r.pos + len;
      const sub = r.u8();
      if (sub === 1) reset();
      else if (sub === 2) address = r.u32();
      r.pos = next;
    } else if (op === 1) emit();
    else if (op === 2) address += r.uleb() * minInst;
    else if (op === 3) line += r.sleb();
    else if (op === 4) fileNo = r.uleb();
    else if (op === 6) isStmt = !isStmt;
    else if (op === 8) address += Math.floor((255 - opcodeBase) / lineRange) * minInst;
    else if (op === 9) address += r.u16();
    else if (op === 10) prologueEnd = true;
    else for (let i = 0; i < lengths[op]; i++) r.skipLeb();
  }
  return rows;
}

export function parseDebugInfo(custom: Map<string, Uint8Array>): DebugInfo {
  const info = custom.get(".debug_info");
  const abbrev = custom.get(".debug_abbrev");
  const line = custom.get(".debug_line");
  if (!info || !abbrev || !line) throw new Error("the program has no debug info");
  const str = custom.get(".debug_str") ?? new Uint8Array();
  const ranges = custom.get(".debug_ranges") ?? new Uint8Array();
  const units = parseUnits(info, abbrev, str);
  const unit = units.find((u) => u.tag === TAG.compileUnit && !text(u, AT.name)?.startsWith("__mv/"));
  if (!unit) throw new Error("no compile unit for the program");
  const dies = new Map<number, Die>();
  const index = (die: Die) => {
    dies.set(die.offset, die);
    die.children.forEach(index);
  };
  index(unit);
  const types = new TypeTable(dies);
  const file = text(unit, AT.name) ?? "";
  const cuBase = num(unit, AT.lowPc) ?? 0;

  const variable = (die: Die): VarInfo => {
    const loc = block(die, AT.location);
    return {
      name: text(die, AT.name) ?? "",
      type: types.of(die),
      location: loc ? parseLocation(loc) : null,
      line: num(die, AT.declLine) ?? 0,
    };
  };
  const scope = (die: Die): Scope => ({
    vars: die.children.filter((c) => c.tag === TAG.variable && text(c, AT.name)).map(variable),
    blocks: die.children
      .filter((c) => c.tag === TAG.lexicalBlock)
      .map((c) => ({ ranges: pcRanges(c, ranges, cuBase), scope: scope(c) })),
  });

  const functions: FuncInfo[] = [];
  for (const die of unit.children) {
    if (die.tag !== TAG.subprogram) continue;
    const [range] = pcRanges(die, ranges, cuBase);
    if (!range || range[0] === 0 || range[0] >= 0xfffffffe) continue;
    const fb = block(die, AT.frameBase);
    functions.push({
      id: functions.length,
      name: text(die, AT.name) ?? "?",
      low: range[0],
      high: range[1],
      frameBase: fb ? parseFrameBase(fb) : null,
      params: die.children.filter((c) => c.tag === TAG.formalParameter).map(variable),
      scope: scope(die),
    });
  }
  const globals = unit.children
    .filter((c) => c.tag === TAG.variable && text(c, AT.name))
    .map(variable)
    .filter((v) => v.location?.kind === "addr");
  const stmtList = num(unit, AT.stmtList) ?? 0;
  return { file, functions, globals, rows: parseLines(line, stmtList, file) };
}
