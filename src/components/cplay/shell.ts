import type { Terminal } from "@xterm/xterm";
import { compileC, loadPrebuilt, startProgram } from "../../lib/cplay";
import type { DebugState, Program, TermMode, TermSize } from "../../lib/cplay/types";
import conwaySource from "../../lib/cplay/programs/conway.c.txt?raw";
import { BUILTINS, COMPILERS, isBuiltin, type Io, type ShellContext } from "./coreutils";
import { expandWord, parse, ParseError, type Command, type Expander, type Pipeline } from "./parse";
import { basename, FileSystem, FsError, HOME, type SourceFile } from "./vfs";

const BOOT_LINE = "cc conway.c -o conway && ./conway";
const COOKED: TermMode = { echo: true, icanon: true };
const encoder = new TextEncoder();

function splitKeys(data: string): string[] {
  const keys: string[] = [];
  const chars = Array.from(data);
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== "\x1b" || (chars[i + 1] !== "[" && chars[i + 1] !== "O")) {
      keys.push(chars[i]);
      continue;
    }
    let end = i + 2;
    if (chars[i + 1] === "[") while (end < chars.length && chars[end] >= "0" && chars[end] <= "?") end++;
    keys.push(chars.slice(i, end + 1).join(""));
    i = end;
  }
  return keys;
}

export interface DebugHandlers {
  onStop: (state: DebugState) => void;
  onRunning: () => void;
  onExit: () => void;
}

interface Running {
  program: Program;
  mode: TermMode;
  pending: string;
  piped: boolean;
}

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);

function progressText(loaded: number, total: number): string {
  if (!total) return `downloading clang… ${megabytes(loaded)} mb`;
  return `downloading clang… ${Math.floor((loaded / total) * 100)}% (${megabytes(loaded)} / ${megabytes(total)} mb)`;
}

export class Shell {
  private line = "";
  private cursor = 0;
  private history: string[] = [];
  private historyIndex = 0;
  private draft = "";
  private fs: FileSystem;
  private ctx: ShellContext;
  private expander: Expander;
  private status = 0;
  private running: Running | null = null;
  private busy = false;
  private chain = 0;
  private debugBuild: { source: string; wasm: Uint8Array } | null = null;

  constructor(
    private term: Terminal,
    file: SourceFile,
    private size: TermSize,
  ) {
    this.fs = new FileSystem(file);
    const env = new Map([
      ["HOME", HOME],
      ["USER", "guest"],
      ["SHELL", "/bin/bash"],
      ["PATH", "/usr/bin:/bin"],
      ["PWD", HOME],
      ["TERM", "xterm-256color"],
    ]);
    this.ctx = { fs: this.fs, env, history: this.history };
    this.expander = {
      home: HOME,
      variable: (name) => (name === "?" ? String(this.status) : (env.get(name) ?? "")),
      glob: (dir, pattern) => {
        const abs = this.fs.resolve(dir || ".");
        if (this.fs.stat(abs)?.kind !== "dir") return [];
        return this.fs.list(abs).map((name) => dir + name).filter((path) => pattern.test(path));
      },
    };
    term.onData((data) => this.input(data));
  }

  boot() {
    this.term.write(`${this.promptText()}${BOOT_LINE}\r\n`);
    this.history.push(BOOT_LINE);
    const id = ++this.chain;
    this.busy = true;
    void loadPrebuilt(false).then(
      (wasm) => {
        if (id !== this.chain) return;
        this.fs.write(`${HOME}/conway`, wasm, true);
        void this.runList([{ after: "", commands: [{ argv: ["./conway"], redirects: [] }] }], id);
      },
      (error: Error) => {
        if (id !== this.chain) return;
        this.writeln(`conway: ${error.message}`);
        this.finish();
      },
    );
  }

  resize(size: TermSize) {
    this.size = size;
    this.running?.program.resize(size);
  }

  async startDebug(source: string, handlers: DebugHandlers): Promise<Program | null> {
    this.detach();
    const id = ++this.chain;
    this.busy = true;
    this.term.write(`\x1b[?25h\x1b[H\x1b[2J\x1b[3J${this.promptText()}./${basename(this.fs.sourcePath).replace(/\.c$/, "")}\r\n`);
    let wasm: Uint8Array | null;
    if (this.debugBuild?.source === source) wasm = this.debugBuild.wasm;
    else if (source === conwaySource) wasm = await loadPrebuilt(true);
    else wasm = await this.build(source, basename(this.fs.sourcePath), true);
    if (id !== this.chain) return null;
    if (!wasm) {
      this.finish();
      return null;
    }
    this.debugBuild = { source, wasm };
    return this.start(wasm, () => {
      handlers.onExit();
      this.finish();
    }, source, handlers);
  }

  cancel() {
    if (this.running) {
      this.running.program.kill();
      return;
    }
    if (!this.busy) return;
    this.chain++;
    this.finish();
  }

  dispose() {
    this.chain++;
    this.detach();
  }

  private input(data: string) {
    if (this.running) this.programInput(this.running, data);
    else if (this.busy) {
      if (data.includes("\x03")) {
        this.term.write("^C");
        this.cancel();
      }
    } else this.lineInput(data);
  }

  private programInput(r: Running, data: string) {
    if (data.includes("\x03")) {
      this.term.write("^C");
      r.program.kill();
      return;
    }
    if (r.piped) return;
    if (!r.mode.icanon) {
      if (r.mode.echo) this.term.write(data);
      r.program.stdin(encoder.encode(data));
      return;
    }
    for (const ch of splitKeys(data)) {
      if (ch === "\r") {
        if (r.mode.echo) this.term.write("\r\n");
        r.program.stdin(encoder.encode(`${r.pending}\n`));
        r.pending = "";
      } else if (ch === "\x7f" || ch === "\b") {
        if (!r.pending) continue;
        r.pending = Array.from(r.pending).slice(0, -1).join("");
        if (r.mode.echo) this.term.write("\b \b");
      } else if (ch === "\x04") {
        r.program.stdin(encoder.encode(r.pending));
        r.pending = "";
      } else if (ch >= " ") {
        r.pending += ch;
        if (r.mode.echo) this.term.write(ch);
      }
    }
  }

  private lineInput(data: string) {
    for (const key of splitKeys(data)) {
      if (key === "\r") {
        this.submit();
        return;
      }
      this.key(key);
    }
    this.redraw();
  }

  private key(key: string) {
    const chars = Array.from(this.line);
    switch (key) {
      case "\x7f":
      case "\b":
        if (this.cursor === 0) return;
        chars.splice(this.cursor - 1, 1);
        this.cursor--;
        break;
      case "\x1b[3~":
        chars.splice(this.cursor, 1);
        break;
      case "\x1b[D":
        this.cursor = Math.max(0, this.cursor - 1);
        return;
      case "\x1b[C":
        this.cursor = Math.min(chars.length, this.cursor + 1);
        return;
      case "\x1b[H":
      case "\x1bOH":
      case "\x01":
        this.cursor = 0;
        return;
      case "\x1b[F":
      case "\x1bOF":
      case "\x05":
        this.cursor = chars.length;
        return;
      case "\x1b[A":
        this.recall(-1);
        return;
      case "\x1b[B":
        this.recall(1);
        return;
      case "\x15":
        this.line = "";
        this.cursor = 0;
        return;
      case "\x03":
        this.term.write("^C\r\n");
        this.line = "";
        this.cursor = 0;
        this.historyIndex = this.history.length;
        return;
      case "\x0c":
        this.term.write("\x1b[H\x1b[2J");
        return;
      default:
        if (key.length > 1 && key.startsWith("\x1b")) return;
        if (key < " " || key === "\x7f") return;
        chars.splice(this.cursor, 0, key);
        this.cursor++;
    }
    this.line = chars.join("");
  }

  private recall(step: number) {
    const next = this.historyIndex + step;
    if (next < 0 || next > this.history.length) return;
    if (this.historyIndex === this.history.length) this.draft = this.line;
    this.historyIndex = next;
    this.line = next === this.history.length ? this.draft : this.history[next];
    this.cursor = Array.from(this.line).length;
  }

  private redraw() {
    const back = Array.from(this.line).length - this.cursor;
    this.term.write(`\r\x1b[2K${this.promptText()}${this.line}${back > 0 ? `\x1b[${back}D` : ""}`);
  }

  private submit() {
    const line = this.line.trim();
    this.term.write("\r\n");
    this.line = "";
    this.cursor = 0;
    if (line && this.history[this.history.length - 1] !== line) this.history.push(line);
    this.historyIndex = this.history.length;
    if (!line) {
      this.prompt();
      return;
    }
    let list: Pipeline[];
    try {
      list = parse(line);
    } catch (error) {
      if (!(error instanceof ParseError)) throw error;
      this.writeln(`bash: ${error.message}`);
      this.status = 2;
      this.prompt();
      return;
    }
    this.busy = true;
    void this.runList(list, ++this.chain);
  }

  private async runList(list: Pipeline[], id: number) {
    for (const { after, commands } of list) {
      if ((after === "&&" && this.status !== 0) || (after === "||" && this.status === 0)) continue;
      const status = await this.runPipeline(commands, id);
      if (id !== this.chain) return;
      this.status = status;
    }
    this.finish();
  }

  private async runPipeline(commands: Command[], id: number): Promise<number> {
    let input: string | null = null;
    let status = 0;
    for (const [i, command] of commands.entries()) {
      const argv = command.argv.flatMap((word) => expandWord(word, this.expander));
      let stdin = input;
      let stdout: { path: string; append: boolean } | null = null;
      let stderr: { path: string; append: boolean } | null = null;
      for (const r of command.redirects) {
        const target = expandWord(r.target, this.expander)[0];
        const path = this.fs.resolve(target);
        if (r.fd === 1) stdout = { path, append: r.append };
        else if (r.fd === 2) stderr = { path, append: r.append };
        else {
          try {
            stdin = this.fs.readText(path);
          } catch (error) {
            if (!(error instanceof FsError)) throw error;
            this.writeln(`bash: ${target}: ${error.message}`);
            return 1;
          }
        }
      }
      const toTerminal = i === commands.length - 1 && !stdout;
      let captured = "";
      let errors = "";
      const io: Io = {
        stdin,
        tty: toTerminal,
        out: toTerminal ? (text) => this.term.write(text.replace(/\r?\n/gu, "\r\n")) : (text) => (captured += text),
        err: stderr ? (text) => (errors += text) : (text) => this.term.write(text.replace(/\r?\n/gu, "\r\n")),
      };
      status = argv.length ? ((await this.exec(argv, io)) ?? 130) : 0;
      if (id !== this.chain) return status;
      for (const [target, text] of [[stdout, captured], [stderr, errors]] as const) {
        if (!target) continue;
        try {
          const prior = target.append && this.fs.stat(target.path) ? this.fs.readText(target.path) : "";
          this.fs.write(target.path, prior + text);
        } catch (error) {
          if (!(error instanceof FsError)) throw error;
          this.writeln(`bash: ${this.fs.display(target.path)}: ${error.message}`);
          return 1;
        }
      }
      input = captured;
    }
    return status;
  }

  private exec([cmd, ...args]: string[], io: Io): Promise<number | null> | number {
    if (!args.length && /^[A-Za-z_][A-Za-z0-9_]*=/u.test(cmd)) {
      const eq = cmd.indexOf("=");
      this.ctx.env.set(cmd.slice(0, eq), cmd.slice(eq + 1));
      return 0;
    }
    if (COMPILERS.includes(cmd)) return this.compile(cmd, args, io);
    if (cmd.includes("/")) return this.run(cmd, io);
    if (isBuiltin(cmd)) return BUILTINS[cmd](args, io, this.ctx);
    io.err(`bash: ${cmd}: command not found\n`);
    return 127;
  }

  private async compile(cmd: string, args: string[], io: Io): Promise<number> {
    let out = "a.out";
    const inputs: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-o") {
        const name = args[++i];
        if (!name) {
          io.err(`${cmd}: error: argument to '-o' is missing (expected 1 value)\n`);
          return 1;
        }
        out = name;
      } else if (arg.startsWith("-o")) out = arg.slice(2);
      else if (!arg.startsWith("-")) inputs.push(arg);
    }
    if (!inputs.length) {
      io.err(`${cmd}: error: no input files\n`);
      return 1;
    }
    if (inputs.length > 1) {
      io.err(`${cmd}: error: only one input file is supported\n`);
      return 1;
    }
    let source: string;
    try {
      source = this.fs.readText(this.fs.resolve(inputs[0]));
    } catch (error) {
      if (!(error instanceof FsError)) throw error;
      io.err(`${cmd}: error: no such file or directory: '${inputs[0]}'\n`);
      return 1;
    }
    const wasm = await this.build(source, basename(inputs[0]), false, io.err);
    if (!wasm) return 1;
    try {
      this.fs.write(this.fs.resolve(out), wasm, true);
    } catch (error) {
      if (!(error instanceof FsError)) throw error;
      io.err(`${cmd}: error: cannot write '${out}': ${error.message}\n`);
      return 1;
    }
    return 0;
  }

  private async build(source: string, fileName: string, debug: boolean, err?: (text: string) => void): Promise<Uint8Array | null> {
    const id = this.chain;
    let downloading = false;
    const result = await compileC(source, fileName, debug, (loaded, total) => {
      if (id !== this.chain) return;
      downloading = true;
      this.term.write(`\r\x1b[2K${progressText(loaded, total)}`);
    });
    if (id !== this.chain) return null;
    if (downloading) this.term.write("\r\x1b[2K");
    if (result.output) (err ?? ((text: string) => this.term.write(text)))(result.output);
    return result.ok && result.wasm ? result.wasm : null;
  }

  private run(cmd: string, io: Io): Promise<number | null> | number {
    const abs = this.fs.resolve(cmd);
    const node = this.fs.stat(abs);
    if (!node) {
      io.err(`bash: ${cmd}: No such file or directory\n`);
      return 127;
    }
    if (node.kind === "dir") {
      io.err(`bash: ${cmd}: Is a directory\n`);
      return 126;
    }
    if (!node.exec || !(node.data instanceof Uint8Array)) {
      io.err(`bash: ${cmd}: Permission denied\n`);
      return 126;
    }
    const wasm = node.data;
    const decoder = new TextDecoder();
    const sink = io.tty ? undefined : (data: Uint8Array) => io.out(decoder.decode(data, { stream: true }).replace(/\r\n/gu, "\n"));
    return new Promise((resolve) => {
      const program = this.start(wasm, resolve, undefined, undefined, { sink, piped: io.stdin !== null });
      if (program && io.stdin !== null) {
        program.stdin(encoder.encode(io.stdin));
        program.stdin(new Uint8Array());
      }
    });
  }

  private start(
    wasm: Uint8Array,
    onExit: (code: number | null) => void,
    debugSource?: string,
    debug?: DebugHandlers,
    pipe?: { sink?: (data: Uint8Array) => void; piped: boolean },
  ): Program | null {
    let self: Running | null = null;
    let program: Program;
    try {
      program = startProgram(
        wasm,
        this.size,
        {
          onOutput: (data) => {
            if (this.running !== self) return;
            if (pipe?.sink) pipe.sink(data);
            else this.term.write(data);
          },
          onTermMode: (mode) => {
            if (self) self.mode = mode;
          },
          onExit: (code) => {
            if (this.running !== self) return;
            this.running = null;
            onExit(code);
          },
          onStop: debug?.onStop,
          onRunning: debug?.onRunning,
        },
        debugSource,
      );
    } catch (error) {
      this.writeln(`cannot run program: ${error instanceof Error ? error.message : String(error)}`);
      onExit(126);
      return null;
    }
    self = { program, mode: COOKED, pending: "", piped: pipe?.piped ?? false };
    this.running = self;
    return program;
  }

  private detach() {
    const r = this.running;
    if (!r) return;
    this.running = null;
    r.program.kill();
  }

  private finish() {
    this.busy = false;
    this.prompt();
  }

  private prompt() {
    this.line = "";
    this.cursor = 0;
    this.historyIndex = this.history.length;
    this.term.write("\x1b[0m\x1b[?25h", () => {
      this.term.write(this.term.buffer.active.cursorX > 0 ? `\r\n${this.promptText()}` : this.promptText());
    });
  }

  private promptText(): string {
    return `\x1b[38;5;244m${this.fs.display(this.fs.cwd)}\x1b[0m $ `;
  }

  private writeln(text: string) {
    this.term.write(`${text}\r\n`);
  }
}
