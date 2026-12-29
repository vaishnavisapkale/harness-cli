import { load_config } from "../config/config";
import catalog from "../model.json";

export interface Session {
    provider: string,
    model: string,
    apiKey: string
}

const MODELS: Record<string, string[]> = catalog;
export const PROVIDERS = Object.keys(MODELS);

const ENV_KEYS: Record<string, string> = {
    gemini: "GEMINI_API_KEY",
    openai: "OPENAI_API_KEY",
    anthropic: "ANTHROPIC_API_KEY",
};

// HARNESS_API_KEY without HARNESS_PROVIDER has always meant Gemini.
const pinnedProvider = () =>
    process.env.HARNESS_PROVIDER || (process.env.HARNESS_API_KEY ? "gemini" : undefined);

function keyFor(provider: string): string | undefined {
    return process.env[ENV_KEYS[provider] ?? ""]
        || (provider === pinnedProvider() ? process.env.HARNESS_API_KEY : undefined)
        || load_config().providers[provider]?.apiKey
        || undefined;
}

// Providers the user can switch to right now.
export function availableProviders(): string[] {
    const pinned = pinnedProvider();
    return (pinned ? [pinned] : PROVIDERS).filter(keyFor);
}

// Order: environment pin, then the provider chosen with /login or /model, then any provider with a key.
export function activeProvider(): string | undefined {
    const pinned = pinnedProvider();
    if (pinned) return pinned;
    const chosen = load_config().defaultProvider;
    return chosen && keyFor(chosen) ? chosen : availableProviders()[0];
}

export function resolveSession(flagModel?: string): Session {
    const provider = activeProvider();
    if (!provider) {
        throw new Error("No API key found. Run /login, or `harness providers login`.");
    }
    const apiKey = keyFor(provider);
    if (!apiKey) {
        throw new Error(`No API key found for ${provider}. Run /login, or \`harness providers login\`.`);
    }

    const models = MODELS[provider] ?? [];
    const override = flagModel ?? process.env.HARNESS_MODEL; // may name a model not in model.json
    const model = override || load_config().providers[provider]?.model || models[0];
    if (!model) {
        throw new Error(`No model for provider "${provider}". Set HARNESS_MODEL or add it to model.json.`);
    }
    if (!override && !models.includes(model)) {
        throw new Error(`Model "${model}" is not available for ${provider}. Pick one with /model: ${models.join(", ")}`);
    }
    return { provider, model, apiKey };
}
