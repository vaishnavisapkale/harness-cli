import Anthropic from "@anthropic-ai/sdk";
import { Provider, GenerateInput, GenerateResult, NeutralMessage, SearchInput, SearchResult } from "./types";
import { toJsonSchema } from "./schema";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.BetaContentBlockParam;

const MAX_TOKENS = 64_000;

function toAnthropicMessages(messages: NeutralMessage[], model: string): MessageParam[] {
    const out: MessageParam[] = [];
    let results: ContentBlockParam[] | null = null; // open user message collecting tool results

    for (const m of messages) {
        if (m.role === "tool") {
            // Results of parallel calls must all go back in one user message.
            if (!results) {
                results = [];
                out.push({ role: "user", content: results });
            }
            results.push({
                type: "tool_result",
                tool_use_id: m.toolCallId!,
                content: String(m.toolResult ?? ""),
            });
            continue;
        }
        results = null;

        if (m.role === "user") {
            if (m.text) out.push({ role: "user", content: m.text });
            continue;
        }

        // Thinking blocks must be replayed unchanged, but only to the model that wrote them.
        if (m.raw?.model === model) {
            if (m.raw.items.length) out.push({ role: "assistant", content: m.raw.items });
            continue;
        }
        const content: ContentBlockParam[] = [];
        if (m.text?.trim()) content.push({ type: "text", text: m.text });
        for (const c of m.toolCalls ?? []) {
            content.push({ type: "tool_use", id: c.id!, name: c.name, input: c.args });
        }
        if (content.length) out.push({ role: "assistant", content });
    }
    return out;
}

export const anthropicProvider: Provider = {
    async generate({ model, apiKey, system, messages, tools }: GenerateInput): Promise<GenerateResult> {
        const client = new Anthropic({ apiKey, authToken: null, maxRetries: 4 });

        // If a safety check wrongly declines a request, let the API retry it on another
        // Claude model. Haiku has no server-side fallback.
        const fallback = model.includes("haiku")
            ? {}
            : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

        const response = await client.beta.messages
            .stream({
                model,
                max_tokens: MAX_TOKENS,
                system,
                cache_control: { type: "ephemeral" }, // each agent step resends the history
                output_config: { effort: "medium" },
                messages: toAnthropicMessages(messages, model),
                ...(tools.length && {
                    tools: tools.map((t) => ({
                        name: t.name,
                        description: t.description,
                        input_schema: toJsonSchema(t.parameters),
                    })),
                }),
                ...fallback,
            })
            .finalMessage();

        const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");

        switch (response.stop_reason) {
            case "tool_use":
                return {
                    text,
                    toolCalls: response.content
                        .filter((b) => b.type === "tool_use")
                        .map((b) => ({ id: b.id, name: b.name, args: b.input as Record<string, any> })),
                    raw: { model, items: response.content },
                };
            case "end_turn":
            case "stop_sequence":
                // No raw here if a refused model left an unanswered tool call before the fallback took over.
                return response.content.some((b) => b.type === "tool_use")
                    ? { text, toolCalls: [] }
                    : { text, toolCalls: [], raw: { model, items: response.content } };
            case "refusal":
                throw new Error("Claude declined this request for safety reasons. Try rephrasing the task.");
            default:
                // Truncated responses can contain incomplete tool calls, so never run them.
                throw new Error(`Claude's response stopped early (${response.stop_reason}). Try a smaller task.`);
        }
    },
    async search({ model, apiKey, query }: SearchInput): Promise<SearchResult> {
        const client = new Anthropic({ apiKey, authToken: null, maxRetries: 4 });
        const messages: Anthropic.MessageParam[] = [{ role: "user", content: query }];
        const result: SearchResult = { text: "", sources: [] };

        // A long search can pause; sending the reply back unchanged resumes it.
        for (let turn = 0; turn < 4; turn++) {
            const response = await client.messages
                .stream({
                    model,
                    max_tokens: 16_000,
                    messages,
                    tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 5, allowed_callers: ["direct"] }],
                })
                .finalMessage();

            for (const block of response.content) {
                if (block.type !== "text") continue;
                result.text += block.text;
                for (const c of block.citations ?? []) {
                    if (c.type === "web_search_result_location") result.sources.push({ title: c.title ?? "", url: c.url });
                }
            }
            if (response.stop_reason !== "pause_turn") break;
            messages.push({ role: "assistant", content: response.content });
        }
        return result;
    },
};
