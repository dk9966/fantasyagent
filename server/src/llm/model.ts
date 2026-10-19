import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createXai } from "@ai-sdk/xai";
import type { LanguageModel } from "ai";
import { env } from "../env.js";

/** The xAI provider, or null without XAI_API_KEY. Its tools (X search) only exist on this provider. */
export function xaiProvider() {
  return env.xaiApiKey ? createXai({ apiKey: env.xaiApiKey }) : null;
}

/**
 * Grok, when XAI_API_KEY is set. Add/drop decisions use it so the same model
 * that reads the injury reports also picks the move. Falls back to LLM_MODEL.
 */
export function waiverModel(): LanguageModel | null {
  const xai = xaiProvider();
  if (xai) return xai(env.liveModel);
  return resolveModel();
}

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
    case "xai": {
      const xai = xaiProvider();
      if (!xai) throw new Error("XAI_API_KEY is required for xai/* models");
      return xai(modelId);
    }
    default:
      throw new Error(`Unsupported LLM provider "${provider}". Use anthropic, openai, or xai.`);
  }
}
