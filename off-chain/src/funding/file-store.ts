import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { LedgerStore } from "./ledger.js";

/** JSON file store (Node only). Atomic: write temp then rename, so a crash never leaves half a ledger. */
export class FileStore implements LedgerStore {
  constructor(private path: string) {}
  read() { return existsSync(this.path) ? readFileSync(this.path, "utf8") : null; }
  write(text: string) {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, this.path);
  }
}
