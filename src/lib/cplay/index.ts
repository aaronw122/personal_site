export { compileC } from "./compile";
export { startProgram } from "./program";

export async function loadPrebuilt(debug: boolean): Promise<Uint8Array> {
  const url = `${import.meta.env.BASE_URL}cplay/conway${debug ? ".debug" : ""}.wasm`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`could not load ${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export function isCrossOriginIsolated(): boolean {
  return globalThis.crossOriginIsolated === true;
}
