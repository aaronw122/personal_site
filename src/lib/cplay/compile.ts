import type { CompileResult } from "./types";

export interface CompileRequest {
  id: number;
  source: string;
  fileName: string;
  debug: boolean;
}

export type CompileReply =
  | { id: number; type: "progress"; loaded: number; total: number }
  | { id: number; type: "done"; result: CompileResult }
  | { id: number; type: "failed"; message: string };

interface Pending {
  resolve: (result: CompileResult) => void;
  reject: (error: Error) => void;
  onProgress?: (loaded: number, total: number) => void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function compiler(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL("./compile.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<CompileReply>) => {
    const reply = event.data;
    const job = pending.get(reply.id);
    if (!job) return;
    if (reply.type === "progress") {
      job.onProgress?.(reply.loaded, reply.total);
      return;
    }
    pending.delete(reply.id);
    if (reply.type === "done") job.resolve(reply.result);
    else job.reject(new Error(reply.message));
  };
  created.onerror = (event) => {
    const error = new Error(event.message || "compiler worker failed");
    for (const job of pending.values()) job.reject(error);
    pending.clear();
    created.terminate();
    worker = null;
  };
  worker = created;
  return created;
}

export function compileC(
  source: string,
  fileName: string,
  debug: boolean,
  onProgress?: (loaded: number, total: number) => void,
): Promise<CompileResult> {
  const id = nextId++;
  const request: CompileRequest = { id, source, fileName, debug };
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    compiler().postMessage(request);
  });
}
