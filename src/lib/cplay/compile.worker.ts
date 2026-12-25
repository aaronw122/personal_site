import { commands } from "@yowasp/clang";
import { buildWasm } from "./build";
import type { CompileReply, CompileRequest } from "./compile";

self.onmessage = async (event: MessageEvent<CompileRequest>) => {
  const { id, source, fileName, debug } = event.data;
  const post = (reply: CompileReply) => self.postMessage(reply);
  try {
    const result = await buildWasm(commands.clang, source, fileName, debug, ({ doneLength, totalLength }) =>
      post({ id, type: "progress", loaded: doneLength, total: totalLength }),
    );
    post({ id, type: "done", result });
  } catch (error) {
    post({ id, type: "failed", message: error instanceof Error ? error.message : String(error) });
  }
};
