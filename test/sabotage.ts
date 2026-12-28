/** Runs a sabotage check: break the code in one place at a time, in a copy, and require a test to fail. */
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Mutant = [name: string, file: string, from: string, to: string];

/** Each group of tests runs only if the groups before it noticed nothing. */
export async function sabotage(mutants: Mutant[], groups: string[][], lanes: number): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "sabotage-"));
  const passes = (dir: string, files: string[]) => new Promise<boolean>((done) => {
    // A broken version that hangs has been noticed too.
    const p = spawn(process.execPath, ["--test", ...files], { cwd: dir, stdio: "ignore" }), t = setTimeout(() => p.kill(), 90_000);
    p.on("exit", (code) => { clearTimeout(t); done(code === 0); });
  });
  function copy(id: string): string {
    const dir = join(root, id);
    for (const d of ["src", "test", "data", "package.json"]) cpSync(d, join(dir, d), { recursive: true });
    mkdirSync(join(dir, "servers"));
    for (const d of ["node_modules", "servers/git", "servers/sqlite"]) symlinkSync(join(process.cwd(), d), join(dir, d), "junction");
    return dir;
  }
  const survived: string[] = [];
  try {
    if (!(await passes(copy("control"), groups.flat()))) throw new Error("the unbroken copy fails its own tests, so nothing can be concluded");
    const queue = [...mutants.entries()];
    await Promise.all(Array.from({ length: lanes }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const [i, [name, file, from, to]] = job, dir = copy(String(i)), path = join(dir, file), before = readFileSync(path, "utf8").replaceAll("\r\n", "\n"), n = before.split(from).length - 1;
        if (n !== 1) throw new Error(`"${name}": the text to break must occur exactly once in ${file}, found ${n}`);
        writeFileSync(path, before.replace(from, () => to));
        let noticed = false;
        for (const g of groups) if (!(await passes(dir, g))) { noticed = true; break; }
        if (!noticed) survived.push(name);
      }
    }));
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 200 }); }
  console.log(`${mutants.length - survived.length} of ${mutants.length} sabotaged versions were caught`);
  for (const s of survived) console.log(`  NOT caught: ${s}`);
  process.exitCode = survived.length ? 1 : 0;
}
