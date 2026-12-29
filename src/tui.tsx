import React, { useState, useRef } from "react";
import Gradient from "ink-gradient";
import BigText from "ink-big-text";
import { render, Box, Text, useApp, useInput } from "ink";
import Spinner from "ink-spinner";
import TextInput from "ink-text-input";
import { SelectList } from "./select-list";
import { runAgent } from "./agent/agent";
import type { NeutralMessage } from "./providers/types";
import { ChatSession, listSessions, newSession, saveSession } from "./sessions";
import { approve, deny } from "./agent/approval";
import { load_config, save_config } from "./config/config";
import { PROVIDERS, activeProvider, availableProviders, resolveSession } from "./agent/resolve";
import catalog from "./model.json";

type Line = { kind: "user" | "tool_call" | "tool_result" | "tool_error" | "text" | "done" | "system"; text: string };

const PROVIDER_INFO: Record<string, { label: string; keyUrl: string }> = {
  gemini: { label: "Gemini", keyUrl: "https://aistudio.google.com/apikey" },
  openai: { label: "OpenAI", keyUrl: "https://platform.openai.com/api-keys" },
  anthropic: { label: "Anthropic", keyUrl: "https://platform.claude.com/settings/keys" },
};

const providerItems = PROVIDERS.map((p) => ({ label: PROVIDER_INFO[p]?.label ?? p, value: p }));

function hasKey(): boolean {
  try {
    return availableProviders().length > 0;
  } catch {
    return false;
  }
}

const ART = [
  "██╗  ██╗ █████╗ ██████╗ ███╗   ██╗███████╗███████╗███████╗",
  "██║  ██║██╔══██╗██╔══██╗████╗  ██║██╔════╝██╔════╝██╔════╝",
  "███████║███████║██████╔╝██╔██╗ ██║█████╗  ███████╗███████╗",
  "██╔══██║██╔══██║██╔══██╗██║╚██╗██║██╔══╝  ╚════██║╚════██║",
  "██║  ██║██║  ██║██║  ██║██║ ╚████║███████╗███████║███████║",
  "╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝╚══════╝╚══════╝╚══════╝",
].join("\n");

// Shows which login is in use, so a key saved earlier is never a surprise.
function sessionLabel(): string {
  try {
    const { provider, model } = resolveSession();
    return `Logged in: ${PROVIDER_INFO[provider]?.label ?? provider} · ${model}`;
  } catch (err: any) {
    return err.message;
  }
}

function Banner() {
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Gradient name="vice">{ART}</Gradient>

      <Box marginTop={1}>
        <Gradient colors={["#06B6D4", "#3B82F6", "#9D35DE"]}>
          <Text bold>Your AI engineer in the terminal.</Text>
        </Gradient>
      </Box>
    </Box>
  );
}

// Rebuilds the visible chat from a saved one.
function toLines(messages: NeutralMessage[]): Line[] {
  return messages.flatMap((m): Line[] => {
    if (m.role === "user") return [{ kind: "user", text: m.text ?? "" }];
    if (m.role === "tool") {
      const failed = String(m.toolResult ?? "").startsWith("Error");
      return [{ kind: failed ? "tool_error" : "tool_result", text: m.toolName ?? "tool" }];
    }
    const calls = (m.toolCalls ?? []).map((c): Line => ({ kind: "tool_call", text: c.name }));
    return [...(m.text ? [{ kind: calls.length ? "text" : "done", text: m.text } as Line] : []), ...calls];
  });
}

function App({ continueLast }: { continueLast: boolean }) {
  const { exit } = useApp();
  const [query, setQuery] = useState("");
  const [previous] = useState(() => (continueLast ? listSessions(1)[0] : undefined));
  const [lines, setLines] = useState<Line[]>(() =>
    previous ? toLines(previous.messages)
      : continueLast ? [{ kind: "system", text: "No earlier chat in this folder. Starting a new one." }] : []);
  const [running, setRunning] = useState(false);
  const session = useRef<ChatSession>(previous ?? newSession());
  const saveFailed = useRef(false);
  const [resumable, setResumable] = useState<ChatSession[] | null>(null);
  const [approvalCommand, setApprovalCommand] = useState<string | null>(null);

  const [question, setQuestion] = useState<{ text: string; resolve: (answer: string) => void } | null>(null);
  const [answer, setAnswer] = useState("");

  const [needsKey, setNeedsKey] = useState(!hasKey());
  const [loginProvider, setLoginProvider] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [keyError, setKeyError] = useState("");

  const [selectingModel, setSelectingModel] = useState(false);
  const [modelItems, setModelItems] = useState<{ label: string; value: string }[]>([]);

  const add = (line: Line) => setLines((p) => [...p, line]);

  const save = () => {
    try {
      saveSession(session.current);
    } catch (err: any) {
      if (!saveFailed.current) add({ kind: "system", text: `This chat can't be saved: ${err?.message ?? err}` });
      saveFailed.current = true;
    }
  };

  const onResume = (id: string) => {
    const chosen = resumable?.find((s) => s.id === id);
    setResumable(null);
    if (!chosen) return;
    session.current = chosen;
    setLines(toLines(chosen.messages));
  };

  useInput((input, key) => {
    if (key.escape) setResumable(null);
    if (!approvalCommand) return;
    if (input.toLowerCase() === "y") { approve(); setApprovalCommand(null); }
    if (input.toLowerCase() === "n") { deny(); setApprovalCommand(null); }
  });

  // Called by the agent: stays pending until the user submits an answer.
  const askUser = (text: string) =>
    new Promise<string>((resolve) => {
      setAnswer("");
      setQuestion({ text, resolve });
    });

  const submitAnswer = (value: string) => {
    const reply = value.trim();
    if (!question || !reply) return;
    add({ kind: "system", text: `? ${question.text}` });
    add({ kind: "user", text: reply });
    setQuestion(null);
    question.resolve(reply);
  };

  const saveKey = (value: string) => {
    const key = value.trim();
    if (!key || !loginProvider) return;
    if (key.length < 10 || /\s/.test(key)) {
      setKeyError("That doesn't look like a valid API key. Please try again.");
      setKeyInput("");
      return;
    }
    setKeyError("");
    const cfg: any = (() => { try { return load_config() ?? {}; } catch { return {}; } })();
    cfg.providers = cfg.providers ?? {};
    const models: string[] = (catalog as any)[loginProvider];
    const saved = cfg.providers[loginProvider]?.model;
    cfg.defaultProvider = loginProvider;
    cfg.providers[loginProvider] = { apiKey: key, model: models.includes(saved) ? saved : models[0] };
    save_config(cfg);
    setNeedsKey(false);
    add({ kind: "system", text: `API key saved. Using ${cfg.providers[loginProvider].model} — enter a task to begin.` });
  };

  const onModelSelect = (item: { label: string; value: string }) => {
    const cfg: any = load_config();
    const provider = PROVIDERS.find((p) => (catalog as any)[p].includes(item.value))!;
    cfg.defaultProvider = provider;
    cfg.providers[provider] = { apiKey: "", ...cfg.providers[provider], model: item.value };
    save_config(cfg);
    add({ kind: "system", text: `Model set to ${item.value}.` });
    setSelectingModel(false);
  };

  const handleSubmit = async (value: string) => {
    const prompt = value.trim();
    if (!prompt || running) return;
    setQuery("");

    if (prompt.startsWith("/")) {
      const cmd = prompt.slice(1).split(" ")[0];
      if (cmd === "clear") { setLines([]); session.current = newSession(); }
      else if (cmd === "resume") {
        const chats = listSessions().filter((s) => s.id !== session.current.id);
        if (chats.length) setResumable(chats);
        else add({ kind: "system", text: "No other saved chats in this folder." });
      }
      else if (cmd === "exit" || cmd === "quit") exit();
      else if (cmd === "help") add({ kind: "system", text: "/login  set API key   ·   /logout  remove key   ·   /model  switch model   ·   /resume  reopen a saved chat   ·   /clear  start a new chat   ·   /exit  quit. Anything else = a task for the agent." });
      else if (cmd === "login") { setNeedsKey(true); setLoginProvider(null); setKeyInput(""); setKeyError(""); }
      else if (cmd === "logout") {
        try {
          const cfg: any = load_config() ?? {};
          const p = activeProvider();
          if (p && cfg.providers?.[p]) { delete cfg.providers[p].apiKey; save_config(cfg); }
        } catch { /* ignore */ }
        session.current = newSession();
        setLines([]);
        setKeyInput("");
        setLoginProvider(null);
        setNeedsKey(!hasKey()); // no key left: go straight to the login screen
        add({ kind: "system", text: "Logged out. Saved API key removed." });
      }
      else if (cmd === "model") {
        const models: string[] = availableProviders().flatMap((p) => (catalog as any)[p] ?? []);
        if (!models.length) { add({ kind: "system", text: "No API key set. Run /login first." }); return; }
        const current = (() => { try { return resolveSession().model; } catch { return null; } })();
        setModelItems(models.map((m) => ({ label: m === current ? `${m}  (current)` : m, value: m })));
        setSelectingModel(true);
      }
      else add({ kind: "system", text: `Unknown command: ${prompt}  (try /help)` });
      return;
    }

    add({ kind: "user", text: prompt });
    setRunning(true);
    try {
      await runAgent(prompt, (e) => {
        if (e.type === "approval_request") setApprovalCommand(e.command);
        if (e.type === "tool_call" || e.type === "tool_result") save();
        if (e.type === "tool_call") add({ kind: "tool_call", text: e.name });
        if (e.type === "tool_result") {
          const failed = typeof e.result === "string" && e.result.startsWith("Error");
          add({ kind: failed ? "tool_error" : "tool_result", text: e.name });
        }
        if (e.type === "text") add({ kind: "text", text: e.text });
        if (e.type === "done") add({ kind: "done", text: e.text });
      }, session.current.messages, askUser);
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      if (/401|403|unauthenticated|API_KEY_INVALID|permission.?denied|api[_. ]?key/i.test(msg)) {
        add({ kind: "tool_error", text: "Your API key looks invalid or missing. Run /login to update it." });
      } else {
        add({ kind: "done", text: `Error: ${msg}` });
      }
    } finally {
      save();
      setRunning(false);
    }
  };

  // --- onboarding screen (no key yet) ---
  if (needsKey) {
    return (
      <Box flexDirection="column" paddingY={1}>
        <Banner />
        {loginProvider ? (
          <Box flexDirection="column" marginTop={1}>
            <Text>Enter your {PROVIDER_INFO[loginProvider]?.label} API key.</Text>
            <Text dimColor>Get a key at {PROVIDER_INFO[loginProvider]?.keyUrl}</Text>
            <Box marginTop={1}>
              <Text color="cyan">API key ❯ </Text>
              <TextInput value={keyInput} onChange={setKeyInput} onSubmit={saveKey} mask="*" />
            </Box>
          </Box>
        ) : (
          <Box flexDirection="column" marginTop={1}>
            <Text>Welcome! Choose a provider (use ↑↓ and Enter):</Text>
            <SelectList items={providerItems} onSelect={(item) => setLoginProvider(item.value)} />
          </Box>
        )}
        {keyError ? <Box marginTop={1}><Text color="red">✗ {keyError}</Text></Box> : null}
        <Box marginTop={1}><Text dimColor>Your key is stored locally. You can remove it anytime with /logout.</Text></Box>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" paddingY={1}>
      <Banner />
      <Box marginTop={1}><Text dimColor>{sessionLabel()}</Text></Box>
      <Box marginBottom={1}>
        <Text dimColor>Type a task to begin.  Commands: </Text>
        <Text color="cyan">/login  /logout  /model  /resume  /clear  /help  /exit</Text>
      </Box>

      {lines.map((l, i) => {
        if (l.kind === "user") return <Text key={i} color="cyan">❯ {l.text}</Text>;
        if (l.kind === "tool_call") return <Text key={i} color="yellow">→ {l.text}</Text>;
        if (l.kind === "tool_result") return <Text key={i} color="green">✓ {l.text}</Text>;
        if (l.kind === "text") return <Text key={i} dimColor>{l.text}</Text>;
        if (l.kind === "done") return <Text key={i}>● {l.text}</Text>;
        if (l.kind === "system") return <Text key={i} color="magenta">{l.text}</Text>;
        if (l.kind === "tool_error") return <Text key={i} color="red">✗ {l.text}</Text>;
        return null;
      })}

      {resumable ? (
        <Box flexDirection="column" marginTop={1}>
          <Text color="cyan">Reopen a chat (use ↑↓ and Enter, Esc to cancel):</Text>
          <SelectList
            items={resumable.map((s) => ({ value: s.id, label: `${s.title || "Untitled"}  (${new Date(s.updatedAt).toLocaleString()})` }))}
            onSelect={(item) => onResume(item.value)}
          />
        </Box>
      ) : selectingModel ? (
        <Box flexDirection="column" marginTop={1}>
          <Text color="cyan">Select a model (use ↑↓ and Enter):</Text>
          <SelectList items={modelItems} onSelect={onModelSelect} />
        </Box>
      ) : approvalCommand ? (
        <Box borderStyle="round" borderColor="yellow" flexDirection="column" padding={1} marginTop={1}>
          <Text color="yellow" bold>Approval required</Text>
          <Text>{approvalCommand}</Text>
          <Text dimColor>Press Y to approve, N to deny.</Text>
        </Box>
      ) : question ? (
        <Box borderStyle="round" borderColor="cyan" flexDirection="column" padding={1} marginTop={1}>
          <Text color="cyan" bold>The agent has a question</Text>
          <Text>{question.text}</Text>
          <Box marginTop={1}>
            <Text color="cyan">❯ </Text>
            <TextInput value={answer} onChange={setAnswer} onSubmit={submitAnswer} />
          </Box>
        </Box>
      ) : running ? (
        <Box flexDirection="column">
          <Text color="gray"><Spinner type="dots" /> Thinking…</Text>
          <Text dimColor>(type /exit anytime to quit)</Text>
        </Box>
      ) : (
        <Box>
          <Text color="cyan">❯ </Text>
          <TextInput value={query} onChange={setQuery} onSubmit={handleSubmit} />
        </Box>
      )}
    </Box>
  );
}

export function startTui({ continueLast = false } = {}) {
  render(<App continueLast={continueLast} />);
}

