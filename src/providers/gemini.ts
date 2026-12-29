import { Content, GoogleGenAI, Part } from "@google/genai";
import { Provider, GenerateInput, GenerateResult, NeutralMessage, SearchInput, SearchResult } from "./types";


async function withRetry<T>(fn: () => Promise<T>, tries = 5): Promise<T> {
    let lastErr:any;
    for(let i = 0; i< tries; i++){
        try{
            return await fn();
        }catch(e: any){
       const info = `${e?.status ?? ""} ${e?.code ?? ""} ${e?.message??e}`;
       const retriable =   /\b(429|500|503)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|INTERNAL|overloaded|high demand/i.test(info);
       if(!retriable || i === tries-1) throw e;
       lastErr = e;
       const wait = 1000 * 2 ** i;
       await new Promise((r)=> setTimeout(r,wait));
        }
    }
    throw lastErr;
}
async function withRetryy<T>(fn: () => Promise<T>, tries = 5): Promise<T> {
    let lastErr: any;
    for (let i = 0; i < tries; i++) {
        try {
            return await fn();
        } catch (e: any) {
            const info = `${e?.status ?? ""} ${e?.code ?? ""} ${e?.message ?? e}`;
            const retriable =
                /\b(429|500|503)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|INTERNAL|overloaded|high demand/i.test(info);
            if (!retriable || i === tries - 1) throw e;
            lastErr = e;
            const wait = 1000 * 2 ** i; // 1s, 2s, 4s, 8s, 16s
            await new Promise((r) => setTimeout(r, wait));
        }
    }
    throw lastErr;
}

// Gemini signs its tool calls and rejects unsigned ones. This value marks calls that
// came from another model, which have no Gemini signature.
const UNSIGNED = "skip_thought_signature_validator";

function toGeminiContents(messages: NeutralMessage[], model: string): Content[] {
    const out: Content[] = [];
    let results: Part[] | null = null; // open user turn collecting tool results

    for (const m of messages) {
        if (m.role === "tool") {
            // Results of parallel calls go back together in one turn.
            if (!results) {
                results = [];
                out.push({ role: "user", parts: results });
            }
            results.push({ functionResponse: { name: m.toolName, response: { result: m.toolResult ?? "" } } });
            continue;
        }
        results = null;

        if (m.role === "user") {
            out.push({ role: "user", parts: [{ text: m.text ?? "" }] });
            continue;
        }

        // Replay Gemini's own turns unchanged so their signatures stay attached.
        const parts: Part[] = m.raw?.model === model ? m.raw.items : [
            ...(m.text ? [{ text: m.text }] : []),
            ...(m.toolCalls ?? []).map((c) => ({
                functionCall: { name: c.name, args: c.args },
                thoughtSignature: UNSIGNED,
            })),
        ];
        if (parts.length) out.push({ role: "model", parts });
    }
    return out;
}

export const geminiProvider: Provider = {
    async generate({model,apiKey,system,messages,tools}: GenerateInput): Promise<GenerateResult> {
        const client = new GoogleGenAI({
            apiKey
        });
        const response = await withRetry(() =>
            client.models.generateContent({
                model,
                contents: toGeminiContents(messages, model),
                config: {
                    systemInstruction: system,
                    ...(tools.length && { tools: [{ functionDeclarations: tools }] }),
                },
            })
        );
        const parts = response.candidates?.[0]?.content?.parts ?? [];
        const text = parts.map((p: any) => (p.thought ? "" : p.text || "")).join("");

        const toolCalls = parts
            .filter((p: any) => p.functionCall)
            .map((p: any) => ({ name: p.functionCall.name, args: p.functionCall.args ?? {} }));

        return { text, toolCalls, raw: { model, items: parts } };
    },

    async search({ model, apiKey, query }: SearchInput): Promise<SearchResult> {
        const client = new GoogleGenAI({ apiKey });
        const response = await withRetry(() =>
            client.models.generateContent({ model, contents: query, config: { tools: [{ googleSearch: {} }] } })
        );
        const candidate = response.candidates?.[0];
        return {
            text: (candidate?.content?.parts ?? []).map((p) => (p.thought ? "" : p.text ?? "")).join(""),
            sources: (candidate?.groundingMetadata?.groundingChunks ?? [])
                .flatMap((c) => (c.web?.uri ? [{ title: c.web.title ?? "", url: c.web.uri }] : [])),
        };
    },
}
