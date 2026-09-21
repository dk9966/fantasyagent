import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { env } from "../env.js";

/**
 * Turn "provider/model-id" into an AI SDK language model.
 * Returns null when no model is configured so callers can skip the judge.
 */
export function resolveModel(spec: string = env.llmModel): LanguageModel | null {
  if (!spec) return null;
  const slash = spec.indexOf("/");
  if (slash <= 0) throw new Error(`LLM_MODEL must look like provider/model-id, got "${spec}"`);
  const provider = spec.slice(0, slash);
  const modelId = spec.slice(slash + 1);

  switch (provider) {
    case "anthropic":
      if (!env.anthropicApiKey) throw new Error("ANTHROPIC_API_KEY is required for anthropic/* models");
      return createAnthropic({ apiKey: env.anthropicApiKey })(modelId);
    case "openai":
      if (!env.openaiApiKey) throw new Error("OPENAI_API_KEY is required for openai/* models");
      return createOpenAI({ apiKey: env.openaiApiKey })(modelId);
    default:
      throw new Error(`Unsupported LLM provider "${provider}". Use anthropic or openai.`);
  }
}
