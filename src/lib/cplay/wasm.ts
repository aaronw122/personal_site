export class Reader {
  constructor(
    readonly bytes: Uint8Array,
    public pos = 0,
  ) {}

  u8(): number {
    return this.bytes[this.pos++];
  }

  u16(): number {
    const v = this.bytes[this.pos] | (this.bytes[this.pos + 1] << 8);
    this.pos += 2;
    return v;
  }

  u32(): number {
    const b = this.bytes;
    const p = this.pos;
    this.pos += 4;
    return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
  }

  uleb(): number {
    let result = 0;
    let scale = 1;
    let byte;
    do {
      byte = this.bytes[this.pos++];
      result += (byte & 0x7f) * scale;
      scale *= 128;
    } while (byte & 0x80);
    return result;
  }

  sleb(): number {
    let result = 0;
    let scale = 1;
    let byte;
    do {
      byte = this.bytes[this.pos++];
      result += (byte & 0x7f) * scale;
      scale *= 128;
    } while (byte & 0x80);
    return byte & 0x40 ? result - scale : result;
  }

  skipLeb(): void {
    while (this.bytes[this.pos++] & 0x80);
  }

  name(): string {
    const n = this.uleb();
    const s = new TextDecoder().decode(this.bytes.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }

  cstring(): string {
    const end = this.bytes.indexOf(0, this.pos);
    const s = new TextDecoder().decode(this.bytes.subarray(this.pos, end));
    this.pos = end + 1;
    return s;
  }
}

export function uleb(value: number): number[] {
  const out: number[] = [];
  let v = value;
  do {
    let byte = v & 0x7f;
    v = Math.floor(v / 128);
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

export function sleb(value: number): number[] {
  const out: number[] = [];
  let v = value;
  for (;;) {
    const byte = v & 0x7f;
    v = Math.floor(v / 128);
    if ((v === 0 && !(byte & 0x40)) || (v === -1 && byte & 0x40)) {
      out.push(byte);
      return out;
    }
    out.push(byte | 0x80);
  }
}

export interface Section {
  id: number;
  name: string;
  start: number;
  payload: number;
  end: number;
}

export interface FunctionBody {
  index: number;
  start: number;
  code: number;
  end: number;
}

export interface WasmModule {
  bytes: Uint8Array;
  sections: Section[];
  custom: Map<string, Uint8Array>;
  imports: Map<string, number>;
  codePayload: number;
  bodies: FunctionBody[];
  globalNames: Map<string, number>;
  segments: { name: string; start: number; end: number }[];
}

export function parseModule(bytes: Uint8Array): WasmModule {
  const r = new Reader(bytes, 8);
  const sections: Section[] = [];
  const custom = new Map<string, Uint8Array>();
  const imports = new Map<string, number>();
  const bodies: FunctionBody[] = [];
  const globalNames = new Map<string, number>();
  const segmentNames = new Map<number, string>();
  const active: { index: number; start: number; length: number }[] = [];
  let importedFuncs = 0;
  let codePayload = 0;
  while (r.pos < bytes.length) {
    const start = r.pos;
    const id = r.u8();
    const size = r.uleb();
    const payload = r.pos;
    const end = payload + size;
    let name = "";
    if (id === 0) {
      name = r.name();
      custom.set(name, bytes.subarray(r.pos, end));
      if (name === "name") readNames(new Reader(bytes.subarray(r.pos, end)), globalNames, segmentNames);
    } else if (id === 2) {
      const count = r.uleb();
      for (let i = 0; i < count; i++) {
        const module = r.name();
        const field = r.name();
        const kind = r.u8();
        if (kind === 0) {
          imports.set(`${module}.${field}`, importedFuncs++);
          r.skipLeb();
        } else if (kind === 1) {
          r.u8();
          skipLimits(r);
        } else if (kind === 2) {
          skipLimits(r);
        } else {
          r.u8();
          r.u8();
        }
      }
    } else if (id === 10) {
      codePayload = payload;
      const count = r.uleb();
      for (let i = 0; i < count; i++) {
        const bodySize = r.uleb();
        const bodyStart = r.pos;
        const locals = r.uleb();
        for (let j = 0; j < locals; j++) {
          r.skipLeb();
          r.u8();
        }
        bodies.push({ index: importedFuncs + i, start: bodyStart, code: r.pos, end: bodyStart + bodySize });
        r.pos = bodyStart + bodySize;
      }
    } else if (id === 11) {
      const count = r.uleb();
      for (let i = 0; i < count; i++) {
        const flags = r.uleb();
        if (flags === 1) {
          r.pos += r.uleb();
          continue;
        }
        if (flags === 2) r.skipLeb();
        const op = r.u8();
        const offset = op === 0x41 ? r.sleb() : 0;
        while (r.u8() !== 0x0b);
        const length = r.uleb();
        active.push({ index: i, start: offset >>> 0, length });
        r.pos += length;
      }
    }
    sections.push({ id, name, start, payload, end });
    r.pos = end;
  }
  const segments = active.map((s) => ({
    name: segmentNames.get(s.index) ?? "",
    start: s.start,
    end: s.start + s.length,
  }));
  return { bytes, sections, custom, imports, codePayload, bodies, globalNames, segments };
}

function skipLimits(r: Reader): void {
  const flags = r.u8();
  r.skipLeb();
  if (flags & 1) r.skipLeb();
}

function readNames(r: Reader, globals: Map<string, number>, segments: Map<number, string>): void {
  while (r.pos < r.bytes.length) {
    const sub = r.u8();
    const size = r.uleb();
    const end = r.pos + size;
    if (sub === 7 || sub === 9) {
      const count = r.uleb();
      for (let i = 0; i < count; i++) {
        const index = r.uleb();
        const name = r.name();
        if (sub === 7) globals.set(name, index);
        else segments.set(index, name);
      }
    }
    r.pos = end;
  }
}

function skipBlockType(r: Reader): void {
  const b = r.bytes[r.pos];
  if (b === 0x40 || (b >= 0x6f && b <= 0x7f)) r.pos++;
  else r.skipLeb();
}

function skipMemarg(r: Reader): void {
  const align = r.uleb();
  if (align & 0x40) r.skipLeb();
  r.skipLeb();
}

function skipInstruction(r: Reader): void {
  const op = r.u8();
  if (op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b) return;
  if (op >= 0x45 && op <= 0xc4) return;
  if (op >= 0x02 && op <= 0x04) return skipBlockType(r);
  if (op === 0x0c || op === 0x0d || op === 0x10 || op === 0x12 || op === 0xd2) return r.skipLeb();
  if (op >= 0x20 && op <= 0x26) return r.skipLeb();
  if (op === 0x3f || op === 0x40) return r.skipLeb();
  if (op === 0x11 || op === 0x13) {
    r.skipLeb();
    return r.skipLeb();
  }
  if (op === 0x0e) {
    const n = r.uleb();
    for (let i = 0; i <= n; i++) r.skipLeb();
    return;
  }
  if (op === 0x1c) {
    r.pos += r.uleb();
    return;
  }
  if (op >= 0x28 && op <= 0x3e) return skipMemarg(r);
  if (op === 0x41 || op === 0x42) return r.skipLeb();
  if (op === 0x43) {
    r.pos += 4;
    return;
  }
  if (op === 0x44) {
    r.pos += 8;
    return;
  }
  if (op === 0xd0) return skipBlockType(r);
  if (op === 0xd1) return;
  if (op === 0xfc) {
    const sub = r.uleb();
    if (sub <= 7) return;
    if (sub === 8 || sub === 10 || sub === 12 || sub === 14) {
      r.skipLeb();
      return r.skipLeb();
    }
    if (sub <= 17) return r.skipLeb();
  }
  if (op === 0xfe) {
    const sub = r.uleb();
    if (sub === 0x03) {
      r.pos++;
      return;
    }
    return skipMemarg(r);
  }
  throw new Error(`unsupported wasm opcode 0x${op.toString(16)} at ${r.pos - 1}`);
}

export interface FunctionPatch {
  entry: number[];
  leave: number[];
  at: Map<number, number[]>;
}

function patchBody(bytes: Uint8Array, body: FunctionBody, patch: FunctionPatch): number[] {
  const out = Array.from(bytes.subarray(body.start, body.code));
  out.push(...patch.entry);
  const r = new Reader(bytes, body.code);
  const last = body.end - 1;
  while (r.pos < body.end) {
    const pos = r.pos;
    const insert = patch.at.get(pos);
    if (insert) out.push(...insert);
    if (bytes[pos] === 0x0f || pos === last) out.push(...patch.leave);
    skipInstruction(r);
    for (let i = pos; i < r.pos; i++) out.push(bytes[i]);
  }
  return out;
}

export function instrument(mod: WasmModule, patches: Map<number, FunctionPatch>): Uint8Array<ArrayBuffer> {
  const { bytes } = mod;
  const chunks: Uint8Array[] = [bytes.subarray(0, 8)];
  for (const s of mod.sections) {
    if (s.id === 0 && s.name.startsWith(".debug")) continue;
    if (s.id !== 10) {
      chunks.push(bytes.subarray(s.start, s.end));
      continue;
    }
    const payload: number[] = uleb(mod.bodies.length);
    for (const body of mod.bodies) {
      const patch = patches.get(body.index);
      const code = patch ? patchBody(bytes, body, patch) : bytes.subarray(body.start, body.end);
      payload.push(...uleb(code.length));
      for (const b of code) payload.push(b);
    }
    chunks.push(Uint8Array.from([10, ...uleb(payload.length)]), Uint8Array.from(payload));
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
