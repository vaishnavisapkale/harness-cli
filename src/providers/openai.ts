import OpenAI from "openai";
import { toResponseInputItems } from "openai/lib/responses/ResponseInputItems";
import { Provider, GenerateInput, GenerateResult, NeutralMessage, SearchInput, SearchResult } from "./types";
import { toJsonSchema } from "./schema";

type InputItem = OpenAI.Responses.ResponseInputItem;

function toOpenAIInput(messages: NeutralMessage[], model: string): InputItem[] {
    const out: InputItem[] = [];
    for (const m of messages) {
        if (m.role === "tool") {
            out.push({ type: "function_call_output", call_id: m.toolCallId!, output: String(m.toolResult ?? "") });
        } else if (m.role === "user") {
            out.push({ role: "user", content: m.text ?? "" });
        } else if (m.raw?.model === model) {
            // Encrypted reasoning must go back with the tool calls it produced.
            out.push(...toResponseInputItems(m.raw.items));
        } else {
            if (m.text) out.push({ role: "assistant", content: m.text });
            for (const c of m.toolCalls ?? []) {
                out.push({ type: "function_call", call_id: c.id!, name: c.name, arguments: JSON.stringify(c.args) });
            }
        }
    }
    return out;
}

export const openaiProvider: Provider = {
    async generate({ model, apiKey, system, messages, tools }: GenerateInput): Promise<GenerateResult> {
        const client = new OpenAI({ apiKey, maxRetries: 4 });

        const response = await client.responses
            .stream({
                model,
                instructions: system,
                input: toOpenAIInput(messages, model),
                store: false, // we resend the full history, so nothing needs to be kept by OpenAI
                tools: tools.map((t) => ({
                    type: "function" as const,
                    name: t.name,
                    description: t.description,
                    parameters: toJsonSchema(t.parameters),
                    strict: false,
                })),
            })
            .finalResponse();

        if (response.status !== "completed") {
            // Truncated responses can contain incomplete tool calls, so never run them.
            const why = response.error?.message ?? response.incomplete_details?.reason ?? response.status;
            throw new Error(`OpenAI's response stopped early (${why}).`);
        }

        let text = "";
        const toolCalls: GenerateResult["toolCalls"] = [];
        for (const item of response.output) {
            if (item.type === "function_call") {
                toolCalls.push({ id: item.call_id, name: item.name, args: JSON.parse(item.arguments || "{}") });
            } else if (item.type === "message") {
                for (const part of item.content) text += part.type === "refusal" ? part.refusal : part.text;
            }
        }
        return { text, toolCalls, raw: { model, items: response.output } };
    },

    async search({ model, apiKey, query }: SearchInput): Promise<SearchResult> {
        const client = new OpenAI({ apiKey, maxRetries: 4 });
        const response = await client.responses
            .stream({ model, input: query, store: false, tools: [{ type: "web_search" }] })
            .finalResponse();

        const result: SearchResult = { text: "", sources: [] };
        for (const item of response.output) {
            if (item.type !== "message") continue;
            for (const part of item.content) {
                if (part.type !== "output_text") continue;
                result.text += part.text;
                for (const a of part.annotations) {
                    if (a.type === "url_citation") result.sources.push({ title: a.title, url: a.url });
                }
            }
        }
        return result;
    },
};
