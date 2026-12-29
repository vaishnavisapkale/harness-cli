import { Provider } from "./types";
import { geminiProvider } from "./gemini";
import { openaiProvider } from "./openai";
import { anthropicProvider } from "./anthropic";

const registry: Record<string, Provider> = {
  gemini: geminiProvider,
  openai: openaiProvider,
  anthropic: anthropicProvider,
};

export function getProvider(name: string): Provider {
  const p = registry[name];
  if (!p) throw new Error(`Unknown provider "${name}". Available: ${Object.keys(registry).join(", ")}`);
  return p;
}
