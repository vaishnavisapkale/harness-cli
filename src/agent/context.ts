import { NeutralMessage } from "../providers/types";

export interface ContextOptions {
    windowTokens: number;
    triggerRatio?: number;
    keepRecentMessages?: number;
    maxToolResultChars?: number;
    summarize: (oldMessages: NeutralMessage[]) => Promise<string>;
}

const TRUNCATED = (n: number) =>
    `\n[...truncated ${n} chars to save context — re-run the tool if you need it]`;

export const SUMMARY_SYSTEM = `You are compacting an agent transcript so it can continue with no loss of actionable detail. Output these sections, skipping any that are empty:

GOAL: the task and hard constraints.
DONE: what has been accomplished and verified.
STATE: files changed, exact paths, key values/ids, working commands, test status.
DECISIONS: choices made and why.
ERRORS: failures hit and how they were resolved (or still open).
NEXT: concrete next steps.

Preserve file paths, identifiers, commands, and numbers VERBATIM. No filler.`;

function messageChars(m: NeutralMessage): number {
    const a = m as any;
    let n = (a.text ?? "").length;
    if (a.toolCalls) n += JSON.stringify(a.toolCalls).length;
    if (a.toolResult != null) {
        n += typeof a.toolResult === "string" ? a.toolResult.length : JSON.stringify(a.toolResult).length;
    }
    if (a.toolName) n += a.toolName.length;
    return n;
}

export function estimateTokens(messages: NeutralMessage[]): number {
    return Math.ceil(messages.reduce((sum, m) => sum + messageChars(m), 0) / 4);
}

function safeSplitIndex(history: NeutralMessage[], keepRecent: number, pinned: number): number {
    let idx = Math.max(pinned, history.length - keepRecent);
    while (idx > pinned && (history[idx] as any).role === "tool") idx--;
    return idx;
}

export function compactOldToolOutputs(messages: NeutralMessage[], end: number, max: number): NeutralMessage[] {
    return messages.map((m, i) => {
        if (i >= end) return m;
        const a = m as any;
        let next = m;

        if (a.toolResult != null) {
            const s = typeof a.toolResult === "string" ? a.toolResult : JSON.stringify(a.toolResult);
            if (s.length > max) next = { ...next, toolResult: s.slice(0, max) + TRUNCATED(s.length - max) };
        }
        if (typeof a.text === "string" && a.text.length > max) {
            next = { ...next, text: a.text.slice(0, max) + TRUNCATED(a.text.length - max) };
        }
        return next;
    });
}

export function renderTranscript(messages: NeutralMessage[]): string {
    return messages
        .map((m) => {
            const a = m as any;
            const tag = a.toolName ? `${a.role}(${a.toolName})` : a.role;
            const body = a.text
                ?? (a.toolResult != null
                    ? (typeof a.toolResult === "string" ? a.toolResult : JSON.stringify(a.toolResult))
                    : "");
            const calls = a.toolCalls ? `  → calls: ${JSON.stringify(a.toolCalls)}` : "";
            return `${tag}:${body} ${calls} `;
        })
        .join("\n");
}

export async function manageContext(
    history: NeutralMessage[],
    opts: ContextOptions,
): Promise<void> {
    const {
        windowTokens,
        triggerRatio = 0.7,
        keepRecentMessages = 12,
        maxToolResultChars = 4000,
        summarize,
    } = opts;

    const budget = windowTokens * triggerRatio;
    if (estimateTokens(history) <= budget) return;

   
    const pinned = (history[0] as any)?.role === "user" ? 1 : 0;
    const split = safeSplitIndex(history, keepRecentMessages, pinned);
    if (split <= pinned) return;


    // Providers reject saved reasoning once the history before it changes, so drop it all here.
    const compacted = compactOldToolOutputs(history, split, maxToolResultChars)
        .map(({ raw, ...m }) => m);
    history.splice(0, history.length, ...compacted); 
    if (estimateTokens(history) <= budget) return;

    const old = history.slice(pinned, split);
    const summaryText = await summarize(old).catch(() => "(summary unavailable)");
    const summaryMsg = {
        role: "user",
        text: `=== SUMMARY OF EARLIER CONVERSATION (older turns compacted) ===\n${summaryText}`,
    } as unknown as NeutralMessage;

    history.splice(pinned, split - pinned, summaryMsg);
}