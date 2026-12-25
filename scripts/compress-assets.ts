import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const assetsDir = path.resolve("dist/assets");
const COMPRESSIBLE = /\.(wasm|tar)$/;

for (const name of fs.readdirSync(assetsDir)) {
  if (!COMPRESSIBLE.test(name)) continue;
  const file = path.join(assetsDir, name);
  const gz = zlib.gzipSync(fs.readFileSync(file), { level: 9 });
  fs.writeFileSync(`${file}.gz`, gz);
  console.log(`[compress] ${name} ${fs.statSync(file).size} -> ${gz.length} bytes`);
}
