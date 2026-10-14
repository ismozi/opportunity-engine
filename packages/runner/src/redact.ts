/**
 * Scrubs secrets from any text before it is persisted or displayed (guardrail 10).
 * Two layers: exact values of known secrets (from .env / secret-looking env vars), and generic token shapes.
 */

const TOKEN_PATTERNS: Array<[RegExp, string]> = [
  // CLI errors may print the proxy URL without matching its exact spelling from .env.
  [/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[REDACTED:proxy-auth]@"],
  [/sk-ant-[A-Za-z0-9_-]{16,}/g, "[REDACTED:anthropic-key]"],
  [/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, "[REDACTED:openai-key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, "[REDACTED:github-token]"],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/g, "[REDACTED:github-token]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[REDACTED:slack-token]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED:aws-key]"],
  [/\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, "[REDACTED:resend-key]"],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/g, "$1[REDACTED:bearer]"],
  [/("(?:access_token|refresh_token|id_token|api_key|apiKey|authorization)"\s*:\s*")[^"]{8,}(")/gi, "$1[REDACTED]$2"],
];

export type Redactor = (text: string) => string;

export function createRedactor(secrets: ReadonlyArray<{ name: string; value: string }>): Redactor {
  // Longest first so a secret containing another secret is replaced whole.
  const exact = secrets
    .filter((s) => s.value.length >= 8)
    .sort((a, b) => b.value.length - a.value.length);
  return (text: string) => {
    if (!text) return text;
    let out = text;
    for (const s of exact) {
      if (out.includes(s.value)) out = out.split(s.value).join(`[REDACTED:${s.name}]`);
    }
    for (const [re, replacement] of TOKEN_PATTERNS) out = out.replace(re, replacement);
    return out;
  };
}

/** Redacts every string inside a JSON-like value. */
export function redactDeep<T>(value: T, redact: Redactor): T {
  if (typeof value === "string") return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, redact);
    return out as T;
  }
  return value;
}
