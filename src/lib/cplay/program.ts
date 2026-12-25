import {
  ACTIONS,
  BP_LINES,
  channels,
  CMD_ACTION,
  CMD_LINE,
  CMD_SEQ,
  DOOR,
  IN_EOF,
  IN_R,
  IN_W,
  OUT_R,
  OUT_SIZE,
  OUT_W,
  PAUSE,
  ringRead,
  ringWrite,
  SIZE,
  sharedBytes,
  type StartMessage,
  type WorkerMessage,
} from "./shared";
import type { Program, ProgramHandlers, TermSize } from "./types";

const DRAIN_MS = 16;

export function startProgram(
  wasm: Uint8Array,
  size: TermSize,
  handlers: ProgramHandlers,
  debugSource?: string,
): Program {
  const sab = new SharedArrayBuffer(sharedBytes());
  const io = channels(sab);
  const { ctl } = io;
  const pendingInput: Uint8Array[] = [];
  let stopped = false;
  let done = false;

  const setSize = ({ cols, rows }: TermSize) => {
    Atomics.store(ctl, SIZE, ((rows & 0xffff) << 16) | (cols & 0xffff));
  };
  const ring = () => {
    Atomics.add(ctl, DOOR, 1);
    Atomics.notify(ctl, DOOR);
  };
  const drain = () => {
    const out = ringRead(ctl, io.out, OUT_W, OUT_R, OUT_SIZE);
    if (out.length > 0) handlers.onOutput(out);
    let fed = false;
    while (pendingInput.length > 0) {
      const head = pendingInput[0];
      const n = ringWrite(ctl, io.input, IN_W, IN_R, head);
      if (n > 0) fed = true;
      if (n < head.length) {
        pendingInput[0] = head.subarray(n);
        break;
      }
      pendingInput.shift();
    }
    if (fed) ring();
  };

  setSize(size);
  const worker = new Worker(new URL("./program.worker.ts", import.meta.url), { type: "module" });
  const timer = setInterval(drain, DRAIN_MS);

  const finish = (code: number | null) => {
    if (done) return;
    done = true;
    drain();
    clearInterval(timer);
    worker.terminate();
    handlers.onExit(code);
  };

  worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data;
    drain();
    switch (message.type) {
      case "termmode":
        handlers.onTermMode({ echo: message.echo, icanon: message.icanon });
        break;
      case "stop":
        stopped = true;
        handlers.onStop?.(message.state);
        break;
      case "running":
        handlers.onRunning?.();
        break;
      case "exit":
        finish(message.code);
        break;
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    handlers.onOutput(new TextEncoder().encode(`\x1b[31m${event.message || "program worker failed"}\x1b[0m\r\n`));
    finish(1);
  };
  const start: StartMessage = { wasm: wasm.slice(), sab, debugSource: debugSource ?? null };
  worker.postMessage(start);

  return {
    resize: setSize,
    stdin: (data) => {
      if (done) return;
      if (data.length === 0) {
        drain();
        Atomics.store(ctl, IN_EOF, 1);
        ring();
        return;
      }
      pendingInput.push(data.slice());
      drain();
    },
    kill: () => finish(null),
    control: (cmd) => {
      if (done || debugSource === undefined) return;
      if (cmd.action === "pause") {
        if (stopped) return;
        Atomics.store(ctl, PAUSE, 1);
        ring();
        return;
      }
      if (!stopped) return;
      stopped = false;
      Atomics.store(ctl, CMD_ACTION, ACTIONS.indexOf(cmd.action));
      Atomics.store(ctl, CMD_LINE, cmd.action === "run_to" ? cmd.line : 0);
      Atomics.add(ctl, CMD_SEQ, 1);
      Atomics.notify(ctl, CMD_SEQ);
    },
    setBreakpoints: (lines) => {
      io.breakpoints.fill(0);
      for (const line of lines) if (line > 0 && line < BP_LINES) io.breakpoints[line] = 1;
    },
  };
}
