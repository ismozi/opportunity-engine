import { collectSecrets, createRedactor, redactDeep, type Redactor } from "@oe/runner";

/**
 * Process-wide redactor applied to everything persisted (events, run errors, job errors).
 * Built from secret-looking env vars plus every name defined in `.env` (except OE_* app config).
 */
let current: Redactor | undefined;

export function configureRedaction(envFileNames: string[] = [], env: NodeJS.ProcessEnv = process.env): void {
  current = createRedactor(collectSecrets(env, envFileNames.filter((n) => !n.startsWith("OE_"))));
}

export function redact(text: string): string {
  if (!current) configureRedaction();
  return current!(text);
}

export function redactValue<T>(value: T): T {
  return redactDeep(value, redact);
}
