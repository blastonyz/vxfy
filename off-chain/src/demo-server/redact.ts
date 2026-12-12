// Nothing secret may leave the demo server: not in responses, not in job logs, not in errors.
// Known secrets (mnemonics, API keys) are removed by value; a run of 12+ bare lowercase words (the shape of a
// mnemonic) is removed as a last resort, so even a secret we did not register cannot be echoed back.

const MNEMONIC_SHAPE = /(?:\b[a-z]{3,8}\b[ \t]+){11,}\b[a-z]{3,8}\b/g;

export type Redactor = (text: string) => string;

export function makeRedactor(secrets: Iterable<string>): Redactor {
  const list = [...secrets].map((s) => s.trim()).filter((s) => s.length >= 8);
  // Longest first so a secret that contains another is removed whole.
  list.sort((a, b) => b.length - a.length);
  return (text: string) => {
    let out = String(text);
    for (const s of list) out = out.split(s).join("[redacted]");
    return out.replace(MNEMONIC_SHAPE, "[redacted]");
  };
}

/** Secrets to register for a mnemonic: the phrase itself, with any whitespace normalisation. */
export function mnemonicSecrets(words: string[]): string[] {
  return [words.join(" "), words.join("  "), words.join("\n")];
}

export function errorText(e: unknown, redact: Redactor): string {
  return redact(e instanceof Error ? e.message : String(e));
}
