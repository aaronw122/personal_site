import type { ReactNode } from "react";
import type { DebugState, Frame, Var } from "../../lib/cplay/types";

const HEX_PREVIEW = 4;
const MAX_ELEM_ROWS = 256;

const norm = (addr: string) => `0x${BigInt(addr).toString(16)}`;
const addrAt = (base: string, off: number) => `0x${(BigInt(base) + BigInt(off)).toString(16)}`;
const vkey = (addr: string, type: string) => `${norm(addr)}|${type}`;

export function valueMap(state: DebugState): Map<string, string> {
  const m = new Map<string, string>();
  const add = (v: Var) => {
    if (v.addr != null && v.hex != null) m.set(`hex:${vkey(v.addr, v.type)}`, v.hex);
    if (v.addr != null && (v.kind === "scalar" || v.kind === "pointer")) m.set(vkey(v.addr, v.type), v.value);
    if (v.addr != null && v.kind === "array" && v.values && v.elem_type && v.elem_size) {
      for (const [i, x] of v.values.entries()) {
        const k = vkey(addrAt(v.addr, i * v.elem_size), v.elem_type);
        m.set(k, x);
        if (v.hexes) m.set(`hex:${k}`, v.hexes[i]);
      }
    }
    v.children?.forEach(add);
  };
  for (const f of state.frames) f.vars.forEach(add);
  state.globals.forEach(add);
  for (const b of state.heap) add(b.view);
  return m;
}

export interface TableContext {
  open: ReadonlyMap<string, boolean>;
  toggle: (key: string) => void;
  jump: (addr: string) => void;
  prev: ReadonlyMap<string, string> | null;
}

interface RowOptions {
  unnamed: boolean;
  section: boolean;
  depth: number;
  parentAddr: string | null;
  quiet: boolean;
}

function isChanged(ctx: TableContext, opts: RowOptions, key: string, value: string) {
  return !!ctx.prev && !opts.quiet && ctx.prev.has(key) && ctx.prev.get(key) !== value;
}

function anyChanged(ctx: TableContext, opts: RowOptions, v: Var): boolean {
  if (v.addr == null) return false;
  if ((v.kind === "scalar" || v.kind === "pointer") && isChanged(ctx, opts, vkey(v.addr, v.type), v.value)) return true;
  const { addr, elem_size: elemSize, elem_type: elemType } = v;
  if (v.values && elemSize && elemType &&
      v.values.some((x, i) => isChanged(ctx, opts, vkey(addrAt(addr, i * elemSize), elemType), x))) return true;
  return (v.children ?? []).some((c) => anyChanged(ctx, opts, c));
}

const SECTION_CLASS = new Map([
  [".data", "sec-data"],
  [".bss", "sec-bss"],
  [".rodata", "sec-rodata"],
]);

function Pointer({ v, jump }: { v: Var; jump: (addr: string) => void }) {
  const region = v.target?.region ?? "unknown";
  const isNull = region === "null";
  const label = v.target?.label;
  const addr = v.target?.addr;
  return (
    <span className={`ptr${region === "freed" ? " dangling" : ""}${isNull ? " nullp" : ""}`}>
      <span className="pv">{v.value}</span>
      <span className="arrow">→</span>
      <span
        className="pjump"
        onClick={(e) => {
          if (isNull || !addr) return;
          e.stopPropagation();
          jump(addr);
        }}
      >
        <span className={`rbadge r-${region}`}>{region}</span>
        {label && !isNull && <span className="plabel">{label}</span>}
      </span>
    </span>
  );
}

function hexText(v: Var) {
  if (v.hex == null) return "??";
  return v.kind !== "scalar" && v.kind !== "pointer" && v.size > HEX_PREVIEW ? `${v.hex} …` : v.hex;
}

function varRows(rows: ReactNode[], ctx: TableContext, v: Var, key: string, opts: RowOptions) {
  const kids = v.children ?? [];
  const elements = v.kind === "array" && v.values ? v.values : null;
  const leaf = !kids.length && !elements;
  const open = ctx.open.get(key) ?? false;
  const indent = <span className="indent" style={{ width: opts.depth * 14 }} />;
  const off = opts.parentAddr != null && v.addr != null ? BigInt(v.addr) - BigInt(opts.parentAddr) : null;
  const changed = !v.uninitialized && (
    (v.addr != null && v.hex != null && isChanged(ctx, opts, `hex:${vkey(v.addr, v.type)}`, v.hex)) ||
    (!leaf && !open && anyChanged(ctx, opts, v)));
  const sectionClass = v.section ? (SECTION_CLASS.get(v.section) ?? "sec-other") : null;

  rows.push(
    <tr
      key={key}
      className={`vrow${changed ? " changed" : ""}`}
      data-addr={v.addr != null ? norm(v.addr) : undefined}
      data-size={v.addr != null ? Math.max(1, v.size || 1) : undefined}
    >
      {!opts.unnamed && (
        <td className="c-name">
          {indent}
          {v.name}
          {opts.section && opts.depth === 0 && sectionClass && <span className={`secbadge ${sectionClass}`}>{v.section}</span>}
          {v.is_param && <span className="param">param</span>}
        </td>
      )}
      <td className="c-addr">
        {opts.unnamed && indent}
        {opts.unnamed && opts.depth > 0 && <span className="member">{v.name}</span>}
        <span className="addr">{v.addr ?? "—"}</span>
        {off != null && <span className="off">+{off.toString()}</span>}
      </td>
      <td className="c-size">{v.size}</td>
      <td className={`c-hex${open && leaf ? " decoded" : ""}`} onClick={() => ctx.toggle(key)}>
        {!leaf && <span className="caret">{open ? "▾" : "▸"}</span>}
        {leaf && open
          ? v.kind === "pointer" ? <Pointer v={v} jump={ctx.jump} /> : <span className="val">{v.value}</span>
          : <span className="hex">{hexText(v)}</span>}
      </td>
      <td className="c-type" title={v.type}>{v.type}</td>
    </tr>,
  );
  if (!open || leaf) return;

  const child = { ...opts, depth: opts.depth + 1, parentAddr: v.addr, quiet: opts.quiet || !!v.uninitialized };
  const cols = opts.unnamed ? 4 : 5;
  if (elements && v.elem_type && v.elem_size != null) {
    const shown = elements.slice(0, MAX_ELEM_ROWS);
    for (const [i, value] of shown.entries()) {
      const el: Var = {
        name: `[${i}]`,
        type: v.elem_type,
        kind: "scalar",
        value,
        size: v.elem_size,
        addr: v.addr != null ? addrAt(v.addr, i * v.elem_size) : null,
        hex: v.hexes?.[i],
      };
      varRows(rows, ctx, el, `${key}/[${i}]`, child);
    }
    const total = v.count ?? elements.length;
    if (total > shown.length) {
      rows.push(
        <tr key={`${key}/more`}>
          <td colSpan={cols}>
            <div className="note" style={{ paddingLeft: opts.depth * 14 + 14 }}>showing {shown.length} of {total}</div>
          </td>
        </tr>,
      );
    }
  }
  for (const c of kids) varRows(rows, ctx, c, `${key}/${c.name}`, child);
}

function sortByAddrDesc(vars: Var[]) {
  return [...vars].sort((a, b) => {
    if (a.addr == null) return 1;
    if (b.addr == null) return -1;
    const d = BigInt(b.addr) - BigInt(a.addr);
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  });
}

interface VarTableProps {
  vars: Var[];
  keys: (v: Var) => string;
  ctx: TableContext;
  unnamed?: boolean;
  section?: boolean;
}

function VarTable({ vars, keys, ctx, unnamed = false, section = false }: VarTableProps) {
  const rows: ReactNode[] = [];
  for (const v of vars) varRows(rows, ctx, v, keys(v), { unnamed, section, depth: 0, parentAddr: null, quiet: false });
  return (
    <table className="vars">
      <thead>
        <tr>
          {!unnamed && <th>name</th>}
          <th>address</th>
          <th>size</th>
          <th>hex</th>
          <th>type</th>
        </tr>
      </thead>
      <tbody>{rows}</tbody>
    </table>
  );
}

export function StackFrames({ frames, ctx, onFrame }: { frames: Frame[]; ctx: TableContext; onFrame: (f: Frame) => void }) {
  return (
    <>
      {[...frames].reverse().map((f) => (
        <div
          key={`${f.index}:${f.func}`}
          className={`frame${f.index === 0 ? " current" : ""}`}
          data-addr={norm(f.sp)}
          data-size={Math.max(1, f.size)}
        >
          <div className="frame-head" onClick={() => onFrame(f)}>
            <span className="fn">{f.func}()</span>
            <span className="floc">line {f.line}</span>
          </div>
          {f.vars.length > 0 && <VarTable vars={sortByAddrDesc(f.vars)} keys={(v) => `f:${f.func}:${v.name}`} ctx={ctx} />}
        </div>
      ))}
    </>
  );
}

export function HeapBlocks({ state, ctx }: { state: DebugState; ctx: TableContext }) {
  if (!state.heap.length) return null;
  const ids = new Map(state.heap.map((b) => [b.view, b.id]));
  return <VarTable vars={state.heap.map((b) => b.view)} keys={(v) => `b:${ids.get(v)}`} ctx={ctx} unnamed />;
}

export function Globals({ state, ctx }: { state: DebugState; ctx: TableContext }) {
  if (!state.globals.length) return null;
  return <VarTable vars={sortByAddrDesc(state.globals).reverse()} keys={(v) => `g:${v.name}`} ctx={ctx} section />;
}
