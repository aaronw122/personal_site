export interface SourceFile {
  name: string;
  read: () => string;
  write: (text: string) => void;
}

export type FsNode =
  | { kind: "dir"; mtime: Date }
  | { kind: "file"; data: string | Uint8Array; exec: boolean; mtime: Date };

export const HOME = "/home/guest";
const DEV_NULL = "/dev/null";

export class FsError extends Error {}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

export class FileSystem {
  cwd = HOME;
  readonly sourcePath: string;
  private nodes = new Map<string, FsNode>();

  constructor(private source: SourceFile) {
    for (const dir of ["/", "/home", HOME, "/tmp", "/dev"]) this.nodes.set(dir, { kind: "dir", mtime: new Date() });
    this.sourcePath = `${HOME}/${source.name}`;
    this.nodes.set(this.sourcePath, { kind: "file", data: "", exec: false, mtime: new Date() });
  }

  resolve(path: string): string {
    const parts: string[] = [];
    for (const part of (path.startsWith("/") ? path : `${this.cwd}/${path}`).split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return `/${parts.join("/")}`;
  }

  display(abs: string): string {
    if (abs === HOME) return "~";
    return abs.startsWith(`${HOME}/`) ? `~${abs.slice(HOME.length)}` : abs;
  }

  stat(abs: string): FsNode | undefined {
    if (abs === DEV_NULL) return { kind: "file", data: "", exec: false, mtime: new Date(0) };
    return this.nodes.get(abs);
  }

  size(abs: string): number {
    const node = this.stat(abs);
    if (node?.kind !== "file") return 0;
    const data = abs === this.sourcePath ? this.source.read() : node.data;
    return data instanceof Uint8Array ? data.length : new TextEncoder().encode(data).length;
  }

  read(abs: string): string | Uint8Array {
    const node = this.stat(abs);
    if (!node) throw new FsError("No such file or directory");
    if (node.kind === "dir") throw new FsError("Is a directory");
    return abs === this.sourcePath ? this.source.read() : node.data;
  }

  readText(abs: string): string {
    const data = this.read(abs);
    return data instanceof Uint8Array ? new TextDecoder().decode(data) : data;
  }

  write(abs: string, data: string | Uint8Array, exec = false) {
    if (abs === DEV_NULL) return;
    const node = this.nodes.get(abs);
    if (node?.kind === "dir") throw new FsError("Is a directory");
    if (this.nodes.get(dirname(abs))?.kind !== "dir") throw new FsError("No such file or directory");
    if (abs === this.sourcePath) {
      this.source.write(data instanceof Uint8Array ? new TextDecoder().decode(data) : data);
      this.nodes.set(abs, { kind: "file", data: "", exec: false, mtime: new Date() });
      return;
    }
    this.nodes.set(abs, { kind: "file", data, exec, mtime: new Date() });
  }

  touch(abs: string) {
    const node = this.nodes.get(abs);
    if (node) node.mtime = new Date();
    else this.write(abs, "");
  }

  mkdir(abs: string) {
    if (this.stat(abs)) throw new FsError("File exists");
    if (this.nodes.get(dirname(abs))?.kind !== "dir") throw new FsError("No such file or directory");
    this.nodes.set(abs, { kind: "dir", mtime: new Date() });
  }

  list(abs: string): string[] {
    const node = this.stat(abs);
    if (!node) throw new FsError("No such file or directory");
    if (node.kind !== "dir") throw new FsError("Not a directory");
    const prefix = abs === "/" ? "/" : `${abs}/`;
    const names: string[] = [];
    for (const path of this.nodes.keys()) {
      if (path !== abs && path.startsWith(prefix) && !path.slice(prefix.length).includes("/")) names.push(path.slice(prefix.length));
    }
    return names.sort();
  }

  remove(abs: string, recursive: boolean) {
    const node = this.stat(abs);
    if (!node) throw new FsError("No such file or directory");
    if (abs === this.sourcePath || abs === "/" || abs === HOME) throw new FsError("Operation not permitted");
    if (node.kind === "dir") {
      if (!recursive) throw new FsError("Is a directory");
      if (this.sourcePath.startsWith(`${abs}/`)) throw new FsError("Operation not permitted");
      for (const path of this.nodes.keys()) if (path.startsWith(`${abs}/`)) this.nodes.delete(path);
    }
    this.nodes.delete(abs);
  }

  rmdir(abs: string) {
    const node = this.stat(abs);
    if (!node) throw new FsError("No such file or directory");
    if (node.kind !== "dir") throw new FsError("Not a directory");
    if (this.list(abs).length) throw new FsError("Directory not empty");
    this.remove(abs, true);
  }

  copy(from: string, to: string) {
    const node = this.stat(from);
    if (!node) throw new FsError("No such file or directory");
    if (to === from || to.startsWith(`${from}/`)) throw new FsError("cannot copy a directory into itself");
    if (node.kind === "file") {
      this.write(to, this.read(from), node.exec);
      return;
    }
    if (!this.stat(to)) this.mkdir(to);
    for (const name of this.list(from)) this.copy(`${from === "/" ? "" : from}/${name}`, `${to}/${name}`);
  }

  move(from: string, to: string) {
    if (from === this.sourcePath || this.sourcePath.startsWith(`${from}/`)) throw new FsError("Operation not permitted");
    this.copy(from, to);
    this.remove(from, true);
  }
}
