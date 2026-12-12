// On-disk state of the demo: off-chain/.demo-state/<planHash>/{plan.json, meta.json, funding-ledger.json,
// receipt-ledger.json, receipt.json, funding.json}. Only non-secret data lives here. Writes are atomic.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PLAN_HASH_RE = /^[0-9a-f]{64}$/;

export class DemoState {
  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true });
  }

  /** The directory of a plan. The hash is validated, so a request can never walk out of the state root. */
  dir(hash: string): string {
    if (!PLAN_HASH_RE.test(hash)) throw new Error("invalid plan hash");
    return join(this.root, hash);
  }

  path(hash: string, file: string): string {
    return join(this.dir(hash), file);
  }

  hasPlan(hash: string): boolean {
    return PLAN_HASH_RE.test(hash) && existsSync(this.path(hash, "plan.json"));
  }

  readText(hash: string, file: string): string | null {
    const p = this.path(hash, file);
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  }

  readJson<T>(hash: string, file: string): T | null {
    const t = this.readText(hash, file);
    return t === null ? null : (JSON.parse(t) as T);
  }

  writeText(hash: string, file: string, text: string): void {
    mkdirSync(this.dir(hash), { recursive: true });
    const p = this.path(hash, file);
    const tmp = `${p}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, p);
  }

  writeJson(hash: string, file: string, value: unknown): void {
    this.writeText(hash, file, JSON.stringify(value, null, 2) + "\n");
  }

  /** Root-level files (not tied to a plan), e.g. the top-up ledger. The name is a fixed safe pattern. */
  readRootJson<T>(file: string): T | null {
    const p = this.rootPath(file);
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : null;
  }

  writeRootJson(file: string, value: unknown): void {
    const p = this.rootPath(file);
    const tmp = `${p}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
    renameSync(tmp, p);
  }

  private rootPath(file: string): string {
    if (!/^[a-z0-9-]+\.json$/.test(file)) throw new Error("invalid state file name");
    return join(this.root, file);
  }

  /** Plans on disk, newest first. */
  list(): { hash: string; createdAt: string }[] {
    if (!existsSync(this.root)) return [];
    const out: { hash: string; createdAt: string }[] = [];
    for (const name of readdirSync(this.root)) {
      if (!PLAN_HASH_RE.test(name) || !this.hasPlan(name)) continue;
      const meta = this.readJson<{ createdAt?: string }>(name, "meta.json");
      out.push({ hash: name, createdAt: meta?.createdAt ?? new Date(0).toISOString() });
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }
}
