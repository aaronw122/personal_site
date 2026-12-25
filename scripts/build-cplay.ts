import { mkdir, readFile, writeFile } from "node:fs/promises";
import { commands } from "@yowasp/clang";
import { buildWasm } from "../src/lib/cplay/build";

const SOURCE = "src/lib/cplay/programs/conway.c.txt";
const OUT_DIR = "public/cplay";

const source = await readFile(SOURCE, "utf8");
await mkdir(OUT_DIR, { recursive: true });
for (const debug of [false, true]) {
  const result = await buildWasm(commands.clang, source, "conway.c", debug, () => {});
  if (result.output) process.stderr.write(result.output);
  if (!result.ok || !result.wasm) throw new Error(`conway.c failed to compile (debug=${debug})`);
  const out = `${OUT_DIR}/conway${debug ? ".debug" : ""}.wasm`;
  await writeFile(out, result.wasm);
  console.log(`${out}: ${result.wasm.length} bytes`);
}
