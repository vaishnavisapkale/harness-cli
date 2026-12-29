import { createHash, randomUUID } from "crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { CONFIG_DIR, writePrivate } from "./config/config";
import type { NeutralMessage } from "./providers/types";

export interface ChatSession {
    version: 1;
    id: string;
    cwd: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    messages: NeutralMessage[];
}

// Each project folder has its own list of chats.
function projectDir(): string {
    const hash = createHash("sha256").update(process.cwd()).digest("hex").slice(0, 16);
    return join(CONFIG_DIR, "sessions", hash);
}

export function newSession(): ChatSession {
    const now = new Date().toISOString();
    return {
        version: 1,
        id: `${Date.now()}-${randomUUID().slice(0, 8)}`,
        cwd: process.cwd(),
        title: "",
        createdAt: now,
        updatedAt: now,
        messages: [],
    };
}

export function saveSession(session: ChatSession) {
    if (!session.messages.length) return;
    session.title ||= (session.messages[0]!.text ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    session.updatedAt = new Date().toISOString();
    // `raw` is only valid with the exact prompt and tools that produced it, so it can't
    // outlive this run. Providers rebuild the turn from its text and tool calls instead.
    const messages = session.messages.map(({ raw, ...m }) => m);
    writePrivate(join(projectDir(), `${session.id}.json`), JSON.stringify({ ...session, messages }));
}

// Providers reject history in which a tool call has no result, which is what
// quitting while a tool runs leaves behind.
function answerInterruptedCalls(messages: NeutralMessage[]): NeutralMessage[] {
    const answered = new Set(messages.filter((m) => m.role === "tool").map((m) => m.toolCallId));
    const out: NeutralMessage[] = [];
    let missing: NeutralMessage[] = [];
    for (const m of messages) {
        if (m.role !== "tool") {
            out.push(...missing);
            missing = [];
        }
        out.push(m);
        for (const c of m.toolCalls ?? []) {
            if (!answered.has(c.id)) {
                missing.push({ role: "tool", toolName: c.name, toolCallId: c.id, toolResult: "Interrupted, no result. The tool may have partly run." });
            }
        }
    }
    return [...out, ...missing];
}

function readSession(path: string): ChatSession | null {
    try {
        const session = JSON.parse(readFileSync(path, "utf-8"));
        if (session?.version !== 1 || !Array.isArray(session.messages)) return null;
        return { ...session, messages: answerInterruptedCalls(session.messages) };
    } catch {
        return null;
    }
}

// This project's chats, newest first. Unreadable files are skipped.
export function listSessions(limit = 10): ChatSession[] {
    const dir = projectDir();
    if (!existsSync(dir)) return [];
    const paths = readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => join(dir, name))
        .map((path) => ({ path, time: statSync(path).mtimeMs }))
        .sort((a, b) => b.time - a.time);

    const sessions: ChatSession[] = [];
    for (const { path } of paths) {
        if (sessions.length === limit) break;
        const session = readSession(path);
        if (session) sessions.push(session);
    }
    return sessions;
}
