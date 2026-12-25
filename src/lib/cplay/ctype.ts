export const ATE_BOOLEAN = 0x02;
export const ATE_FLOAT = 0x04;
export const ATE_SIGNED_CHAR = 0x06;
export const ATE_UNSIGNED_CHAR = 0x08;

export interface Member {
  name: string;
  type: CType;
  offset: number;
}

export type CType =
  | { kind: "void" }
  | { kind: "base"; name: string; size: number; encoding: number }
  | { kind: "enum"; name: string | null; size: number }
  | { kind: "pointer"; to: CType }
  | { kind: "typedef"; name: string; to: CType }
  | { kind: "qualified"; qualifier: string; to: CType }
  | { kind: "struct"; keyword: "struct" | "union"; name: string | null; size: number; members: Member[] }
  | { kind: "array"; elem: CType; count: number | null }
  | { kind: "func"; ret: CType; params: CType[]; variadic: boolean };

export const VOID: CType = { kind: "void" };
export const POINTER_SIZE = 4;

export function canonical(t: CType): CType {
  let c = t;
  while (c.kind === "typedef" || c.kind === "qualified") c = c.to;
  return c;
}

export function sizeOf(t: CType): number {
  const c = canonical(t);
  switch (c.kind) {
    case "base":
    case "enum":
    case "struct":
      return c.size;
    case "pointer":
      return POINTER_SIZE;
    case "array":
      return (c.count ?? 0) * sizeOf(c.elem);
    default:
      return 0;
  }
}

function join(base: string, inner: string): string {
  if (inner === "") return base;
  return inner.startsWith("[") ? base + inner : `${base} ${inner}`;
}

function declarator(t: CType, inner: string): string {
  switch (t.kind) {
    case "void":
      return join("void", inner);
    case "base":
    case "typedef":
      return join(t.name, inner);
    case "enum":
      return join(`enum ${t.name ?? "(anonymous)"}`, inner);
    case "struct":
      return join(`${t.keyword} ${t.name ?? "(anonymous)"}`, inner);
    case "qualified":
      if (t.to.kind === "pointer") return declarator(t.to, `${t.qualifier}${inner ? ` ${inner}` : ""}`);
      return `${t.qualifier} ${declarator(t.to, inner)}`;
    case "pointer": {
      const p = `*${inner}`;
      const wrap = t.to.kind === "array" || t.to.kind === "func";
      return declarator(t.to, wrap ? `(${p})` : p);
    }
    case "array":
      return declarator(t.elem, `${inner}[${t.count ?? ""}]`);
    case "func": {
      const params = t.params.map(typeName);
      if (t.variadic) params.push("...");
      return declarator(t.ret, `${inner}(${params.join(", ") || "void"})`);
    }
  }
}

export function typeName(t: CType): string {
  return declarator(t, "");
}

export function isCharType(t: CType): boolean {
  const c = canonical(t);
  return c.kind === "base" && c.size === 1 && (c.encoding === ATE_SIGNED_CHAR || c.encoding === ATE_UNSIGNED_CHAR);
}
