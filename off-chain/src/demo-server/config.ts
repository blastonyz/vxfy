// Startup configuration and the guards of demo mode. Nothing here is printed except addresses.
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseDotenv } from "dotenv";
import { loadEnv, type GiftCardEnv } from "../node.js";
import { assertPreprodEnv } from "../receipt/params.js";
import { mnemonicSecrets } from "./redact.js";

export interface DemoConfig {
  /** The funder: MNEMONIC from off-chain/.env.local (and the provider settings). */
  env: GiftCardEnv;
  benEnvFiles: { b1: string; b2: string };
  benMnemonics: { b1: string[]; b2: string[] };
  stateDir: string;
  port: number;
  feeAddress: string;
  feeLovelace: bigint | undefined;
  secrets: string[];
}

export const expandHome = (p: string): string => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

export const defaultBenEnvFile = (who: "b1" | "b2"): string => {
  const override = (process.env[who === "b1" ? "DEMO_B1_ENV" : "DEMO_B2_ENV"] ?? "").trim();
  return resolve(expandHome(override || join("~", "vxfy-bene", who, ".env.local")));
};

/** Reads ONLY the MNEMONIC of a beneficiary env file. Never loads it into process.env. */
export function readMnemonicFile(file: string, who: string): string[] {
  if (!existsSync(file)) throw new Error(`the ${who} wallet file does not exist (${file}). Run: npm run demo-setup`);
  const words = (parseDotenv(readFileSync(file, "utf8")).MNEMONIC ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 12) throw new Error(`the ${who} wallet file has no valid MNEMONIC (${file}). Run: npm run demo-setup`);
  return words;
}

export function loadDemoConfig(): DemoConfig {
  const r = loadEnv(); // also loads off-chain/.env.local into process.env, where DEMO_SERVER may be set
  if (process.env.DEMO_SERVER !== "1") throw new Error("Refusing to start: demo mode is off. Set DEMO_SERVER=1 (the server signs with throwaway PREPROD wallets on request).");
  if (!r.ok) throw new Error(`Missing configuration: ${r.missing.join(", ")}`);
  const { env } = r;
  assertPreprodEnv(env);
  if (env.provider.kind !== "blockfrost") throw new Error("the demo server runs on preprod through Demeter/Blockfrost, not on a local devnet (unset INDEXER_URL)");

  const benEnvFiles = { b1: defaultBenEnvFile("b1"), b2: defaultBenEnvFile("b2") };
  const benMnemonics = { b1: readMnemonicFile(benEnvFiles.b1, "b1"), b2: readMnemonicFile(benEnvFiles.b2, "b2") };
  const feeLovelaceText = (process.env.RECEIPT_FEE_LOVELACE ?? "").trim();
  const secrets = [
    ...mnemonicSecrets(env.mnemonic),
    ...mnemonicSecrets(benMnemonics.b1),
    ...mnemonicSecrets(benMnemonics.b2),
    (process.env.DEMETER_API_KEY ?? "").trim(),
    env.provider.kind === "blockfrost" ? (env.provider.apiKeyHeader ?? "") : "",
  ].filter((s) => s !== "");
  return {
    env,
    benEnvFiles,
    benMnemonics,
    stateDir: resolve(process.env.DEMO_STATE_DIR?.trim() || ".demo-state"),
    port: Number(process.env.DEMO_PORT ?? 8787),
    feeAddress: (process.env.RECEIPT_FEE_ADDRESS ?? "").trim(),
    feeLovelace: feeLovelaceText ? BigInt(feeLovelaceText) : undefined,
    secrets,
  };
}
