import type { Command, ProgressCallback } from "@yowasp/clang";
import { HOOKS_H, IOCTL_H, RUNTIME_C, TERMIOS_H } from "./csrc";
import type { CompileResult } from "./types";

const OUT = "out.wasm";

function clangArgs(fileName: string, debug: boolean): string[] {
  const common = [
    "--target=wasm32-wasip1",
    "-std=gnu17",
    "-fcolor-diagnostics",
    "-fansi-escape-codes",
    "-I__mv/include",
    "-D_WASI_EMULATED_SIGNAL",
    "-D_WASI_EMULATED_PROCESS_CLOCKS",
    "-D_WASI_EMULATED_GETPID",
  ];
  const mode = debug
    ? ["-O0", "-g", "-gdwarf-4", "-D__MV_DEBUG", "-include", "__mv/include/mvhooks.h"]
    : ["-O2"];
  return [
    ...common,
    ...mode,
    fileName,
    "__mv/mvrt.c",
    "-lwasi-emulated-signal",
    "-lwasi-emulated-process-clocks",
    "-lwasi-emulated-getpid",
    "-Wl,-z,stack-size=1048576",
    ...(debug ? ["-Wl,--export=__heap_base,--export=__data_end"] : []),
    "-o",
    OUT,
  ];
}

export async function buildWasm(
  clang: Command,
  source: string,
  fileName: string,
  debug: boolean,
  fetchProgress?: ProgressCallback,
): Promise<CompileResult> {
  const files = {
    [fileName]: source,
    __mv: {
      "mvrt.c": RUNTIME_C,
      include: { "termios.h": TERMIOS_H, "mvhooks.h": HOOKS_H, sys: { "ioctl.h": IOCTL_H } },
    },
  };
  const decoder = new TextDecoder();
  let stderr = "";
  const collect = (bytes: Uint8Array | null) => {
    if (bytes) stderr += decoder.decode(bytes, { stream: true });
  };
  const output = () => stderr.replace(/\r?\n/g, "\r\n");
  try {
    await clang(undefined, {}, { fetchProgress });
    const tree = await clang(clangArgs(fileName, debug), files, {
      stdout: collect,
      stderr: collect,
    });
    const wasm = tree?.[OUT];
    if (!(wasm instanceof Uint8Array)) return { ok: false, output: output() };
    return { ok: true, wasm, output: output() };
  } catch (error) {
    if (error instanceof Error && "code" in error) return { ok: false, output: output() };
    throw error;
  }
}
