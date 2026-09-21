import { config } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const rootEnv = resolve(process.cwd(), "../.env");
const localEnv = resolve(process.cwd(), ".env");
if (existsSync(rootEnv)) config({ path: rootEnv });
else if (existsSync(localEnv)) config({ path: localEnv });
else config();

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

export const env = {
  yahooClientId: optional("YAHOO_CLIENT_ID", ""),
  yahooClientSecret: optional("YAHOO_CLIENT_SECRET", ""),
  yahooRedirectUri: optional(
    "YAHOO_REDIRECT_URI",
    "http://localhost:3000/auth/yahoo/callback",
  ),
  publicClientUrl: optional("PUBLIC_CLIENT_URL", "http://localhost:5173"),
  databaseUrl: optional(
    "DATABASE_URL",
    "postgres://fantasy:fantasy@localhost:5433/fantasyagent",
  ),
  sessionSecret: optional("SESSION_SECRET", "dev-session-secret-change-me"),
  tokenEncryptionKey: optional(
    "TOKEN_ENCRYPTION_KEY",
    "dev-token-encryption-key-change-me",
  ),
  /** provider/model, e.g. anthropic/claude-haiku-4-5 or openai/gpt-5-mini. Empty disables the LLM judge. */
  llmModel: optional("LLM_MODEL", ""),
  /** Cheaper model for high-volume work (intel extraction). Falls back to LLM_MODEL. */
  llmModelSmall: optional("LLM_MODEL_SMALL", "") || optional("LLM_MODEL", ""),
  anthropicApiKey: optional("ANTHROPIC_API_KEY", ""),
  openaiApiKey: optional("OPENAI_API_KEY", ""),
  /** X (Twitter) is pay-per-read; both must be set to enable that intel source. */
  xBearerToken: optional("X_BEARER_TOKEN", ""),
  xListId: optional("X_LIST_ID", ""),
  xDailyReadCap: Number(optional("X_DAILY_READ_CAP", "0")),
  port: Number(optional("PORT", "3000")),
  nodeEnv: optional("NODE_ENV", "development"),
  get isProd() {
    return this.nodeEnv === "production";
  },
};

export function assertYahooConfigured(): void {
  required("YAHOO_CLIENT_ID");
  required("YAHOO_CLIENT_SECRET");
}
