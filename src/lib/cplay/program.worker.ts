import { Debugger } from "./debugger";
import {
  channels,
  DOOR,
  IN_EOF,
  IN_R,
  IN_W,
  OUT_R,
  OUT_W,
  ringAvailable,
  ringWrite,
  SIZE,
  type Channels,
  type StartMessage,
  type WorkerMessage,
} from "./shared";

const ESUCCESS = 0;
const EAGAIN = 6;
const EBADF = 8;
const EINVAL = 28;
const ENOSYS = 52;
const ESPIPE = 70;
const FILETYPE_CHARACTER_DEVICE = 2;
const FDFLAG_NONBLOCK = 4;
const TTY_RIGHTS = (1n << 1n) | (1n << 3n) | (1n << 6n) | (1n << 27n);
const ECHO = 0o10;
const ICANON = 0o2;
const OPOST = 0o1;
const ONLCR = 0o4;
const CRASH_CODE = 134;

class ExitSignal {
  constructor(readonly code: number) {}
}

function post(message: WorkerMessage): void {
  self.postMessage(message);
}

function run({ wasm, sab, debugSource }: StartMessage): number {
  const io = channels(sab);
  const { ctl } = io;
  const dbg = debugSource === null ? null : new Debugger(wasm, debugSource, io, post);
  const module = new WebAssembly.Module(dbg ? dbg.wasm : wasm);
  const argv = [dbg ? dbg.info.file.replace(/\.c$/, "") : "a.out"];
  const env = ["TERM=xterm-256color", "LANG=C.UTF-8"];
  const encoder = new TextEncoder();
  let memory: WebAssembly.Memory | null = null;
  let view = new DataView(new ArrayBuffer(0));
  let onlcr = true;
  let stdinNonblock = false;

  const mem = () => {
    if (!memory) throw new Error("memory used before instantiation");
    if (view.buffer !== memory.buffer) view = new DataView(memory.buffer);
    return view;
  };
  const bytes = (ptr: number, len: number) => new Uint8Array(mem().buffer, ptr >>> 0, len >>> 0);

  const writeRaw = (chunk: Uint8Array) => {
    let off = 0;
    while (off < chunk.length) {
      off += ringWrite(ctl, io.out, OUT_W, OUT_R, chunk.subarray(off));
      if (off < chunk.length) Atomics.wait(ctl, OUT_R, Atomics.load(ctl, OUT_R), 50);
    }
  };
  const writeOut = (data: Uint8Array) => {
    if (!onlcr || !data.includes(10)) return writeRaw(data);
    const expanded: number[] = [];
    for (const b of data) {
      if (b === 10) expanded.push(13);
      expanded.push(b);
    }
    writeRaw(Uint8Array.from(expanded));
  };

  const clockNs = (id: number) => {
    const ms = id === 0 ? performance.timeOrigin + performance.now() : performance.now();
    return BigInt(Math.round(ms * 1e6));
  };

  const writeStrings = (list: string[], ptrs: number, buf: number) => {
    let at = buf;
    list.forEach((s, i) => {
      const enc = encoder.encode(`${s}\0`);
      bytes(at, enc.length).set(enc);
      mem().setUint32(ptrs + i * 4, at, true);
      at += enc.length;
    });
    return ESUCCESS;
  };
  const sizes = (list: string[], countPtr: number, sizePtr: number) => {
    mem().setUint32(countPtr, list.length, true);
    mem().setUint32(sizePtr, list.reduce((n, s) => n + encoder.encode(s).length + 1, 0), true);
    return ESUCCESS;
  };

  const iovecs = (iovs: number, count: number) => {
    const out: Uint8Array[] = [];
    for (let i = 0; i < count; i++) {
      out.push(bytes(mem().getUint32(iovs + i * 8, true), mem().getUint32(iovs + i * 8 + 4, true)));
    }
    return out;
  };

  const wasi: WebAssembly.ModuleImports = {
    args_sizes_get: (c: number, s: number) => sizes(argv, c, s),
    args_get: (p: number, b: number) => writeStrings(argv, p, b),
    environ_sizes_get: (c: number, s: number) => sizes(env, c, s),
    environ_get: (p: number, b: number) => writeStrings(env, p, b),
    clock_res_get: (_id: number, ptr: number) => {
      mem().setBigUint64(ptr, 1000n, true);
      return ESUCCESS;
    },
    clock_time_get: (id: number, _precision: bigint, ptr: number) => {
      mem().setBigUint64(ptr, clockNs(id), true);
      return ESUCCESS;
    },
    fd_write: (fd: number, iovs: number, count: number, nwritten: number) => {
      if (fd !== 1 && fd !== 2) return EBADF;
      let total = 0;
      for (const chunk of iovecs(iovs, count)) {
        writeOut(chunk);
        total += chunk.length;
      }
      mem().setUint32(nwritten, total, true);
      return ESUCCESS;
    },
    fd_read: (fd: number, iovs: number, count: number, nread: number) => {
      if (fd !== 0) return EBADF;
      for (;;) {
        const door = Atomics.load(ctl, DOOR);
        const avail = ringAvailable(ctl, IN_W, IN_R);
        if (avail > 0) {
          let tail = Atomics.load(ctl, IN_R);
          let left = avail;
          let total = 0;
          for (const buf of iovecs(iovs, count)) {
            const n = Math.min(buf.length, left);
            for (let i = 0; i < n; i++) buf[i] = io.input[(tail + i) & (io.input.length - 1)];
            tail = (tail + n) | 0;
            left -= n;
            total += n;
            if (left === 0) break;
          }
          Atomics.store(ctl, IN_R, tail);
          mem().setUint32(nread, total, true);
          return ESUCCESS;
        }
        if (Atomics.compareExchange(ctl, IN_EOF, 1, 0) === 1) {
          mem().setUint32(nread, 0, true);
          return ESUCCESS;
        }
        if (stdinNonblock) return EAGAIN;
        dbg?.pauseWhileBlocked();
        Atomics.wait(ctl, DOOR, door);
      }
    },
    fd_fdstat_get: (fd: number, ptr: number) => {
      if (fd > 2) return EBADF;
      const m = mem();
      m.setUint8(ptr, FILETYPE_CHARACTER_DEVICE);
      m.setUint16(ptr + 2, fd === 0 && stdinNonblock ? FDFLAG_NONBLOCK : 0, true);
      m.setBigUint64(ptr + 8, TTY_RIGHTS, true);
      m.setBigUint64(ptr + 16, TTY_RIGHTS, true);
      return ESUCCESS;
    },
    fd_fdstat_set_flags: (fd: number, flags: number) => {
      if (fd > 2) return EBADF;
      if (fd === 0) stdinNonblock = (flags & FDFLAG_NONBLOCK) !== 0;
      return ESUCCESS;
    },
    fd_filestat_get: (fd: number, ptr: number) => {
      if (fd > 2) return EBADF;
      bytes(ptr, 64).fill(0);
      mem().setUint8(ptr + 16, FILETYPE_CHARACTER_DEVICE);
      return ESUCCESS;
    },
    fd_close: (fd: number) => (fd > 2 ? EBADF : ESUCCESS),
    fd_seek: (fd: number) => (fd > 2 ? EBADF : ESPIPE),
    fd_tell: (fd: number) => (fd > 2 ? EBADF : ESPIPE),
    fd_sync: (fd: number) => (fd > 2 ? EBADF : ESUCCESS),
    fd_prestat_get: () => EBADF,
    fd_prestat_dir_name: () => EBADF,
    poll_oneoff: (inPtr: number, outPtr: number, nsubs: number, neventsPtr: number) => {
      if (nsubs === 0) return EINVAL;
      const m = mem();
      const start = performance.now();
      const deadlines = new Map<number, number>();
      for (let i = 0; i < nsubs; i++) {
        const sub = inPtr + i * 48;
        if (m.getUint8(sub + 8) !== 0) continue;
        const id = m.getUint32(sub + 16, true);
        const timeout = m.getBigUint64(sub + 24, true);
        const abs = (m.getUint16(sub + 40, true) & 1) !== 0;
        const ns = abs ? Number(timeout - clockNs(id)) : Number(timeout);
        deadlines.set(i, start + ns / 1e6);
      }
      for (;;) {
        const door = Atomics.load(ctl, DOOR);
        const now = performance.now();
        const mm = mem();
        let events = 0;
        let soonest = Infinity;
        for (let i = 0; i < nsubs; i++) {
          const sub = inPtr + i * 48;
          const tag = mm.getUint8(sub + 8);
          let ready = false;
          let error = ESUCCESS;
          let nbytes = 0;
          if (tag === 0) {
            const deadline = deadlines.get(i) ?? now;
            ready = now >= deadline;
            soonest = Math.min(soonest, deadline);
          } else {
            const fd = mm.getUint32(sub + 16, true);
            if (tag === 1 && fd === 0) {
              nbytes = ringAvailable(ctl, IN_W, IN_R);
              ready = nbytes > 0 || Atomics.load(ctl, IN_EOF) === 1;
            } else {
              ready = true;
              if (fd > 2 || (tag === 1 && fd !== 0)) error = EBADF;
            }
          }
          if (!ready) continue;
          const ev = outPtr + events * 32;
          mm.setBigUint64(ev, mm.getBigUint64(sub, true), true);
          mm.setUint16(ev + 8, error, true);
          mm.setUint8(ev + 10, tag);
          mm.setBigUint64(ev + 16, BigInt(nbytes), true);
          mm.setUint16(ev + 24, 0, true);
          events++;
        }
        if (events > 0) {
          mm.setUint32(neventsPtr, events, true);
          return ESUCCESS;
        }
        dbg?.pauseWhileBlocked();
        const wait = soonest - performance.now();
        if (wait > 0) Atomics.wait(ctl, DOOR, door, Number.isFinite(wait) ? wait : undefined);
      }
    },
    random_get: (ptr: number, len: number) => {
      for (let off = 0; off < len; off += 65536) crypto.getRandomValues(bytes(ptr + off, Math.min(65536, len - off)));
      return ESUCCESS;
    },
    sched_yield: () => ESUCCESS,
    proc_exit: (code: number) => {
      throw new ExitSignal(code);
    },
  };

  const mv: WebAssembly.ModuleImports = {
    winsize: () => Atomics.load(ctl, SIZE),
    termmode: (lflag: number, oflag: number) => {
      onlcr = (oflag & OPOST) !== 0 && (oflag & ONLCR) !== 0;
      post({ type: "termmode", echo: (lflag & ECHO) !== 0, icanon: (lflag & ICANON) !== 0 });
    },
    ...dbg?.imports(),
  };

  for (const imp of WebAssembly.Module.imports(module)) {
    if (imp.kind !== "function") continue;
    if (imp.module === "wasi_snapshot_preview1" && !(imp.name in wasi)) wasi[imp.name] = () => ENOSYS;
    else if (imp.module === "mv" && !(imp.name in mv)) throw new Error(`unknown runtime hook mv.${imp.name}`);
    else if (imp.module !== "wasi_snapshot_preview1" && imp.module !== "mv") {
      throw new Error(`unresolved import ${imp.module}.${imp.name}`);
    }
  }

  const instance = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi, mv });
  const exported = instance.exports.memory;
  if (!(exported instanceof WebAssembly.Memory)) throw new Error("the program exports no memory");
  memory = exported;
  dbg?.attach(instance, exported);
  const start = instance.exports._start;
  if (!(start instanceof Function)) throw new Error("the program has no _start");
  try {
    start();
    return 0;
  } catch (error) {
    if (error instanceof ExitSignal) return error.code;
    const message = error instanceof Error ? error.message : String(error);
    writeRaw(encoder.encode(`\r\n\x1b[31mprogram crashed: ${message}\x1b[0m\r\n`));
    return CRASH_CODE;
  }
}

function fail(io: Channels, message: string): void {
  const data = new TextEncoder().encode(`\x1b[31m${message}\x1b[0m\r\n`);
  ringWrite(io.ctl, io.out, OUT_W, OUT_R, data);
}

self.onmessage = (event: MessageEvent<StartMessage>) => {
  let code: number;
  try {
    code = run(event.data);
  } catch (error) {
    fail(channels(event.data.sab), error instanceof Error ? error.message : String(error));
    code = 1;
  }
  post({ type: "exit", code });
};
