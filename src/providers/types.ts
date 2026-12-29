export interface ToolCall{
    id?: string, // set by the agent when the provider has none (Gemini)
    name:string,
    args: Record<string, any>
}

// The provider's own version of an assistant turn (with its reasoning), replayed
// unchanged while the same model is in use. Any edit to the history must remove it.
export interface RawTurn{
    model: string,
    items: any[]
}

export interface NeutralMessage{
   role: "user" | "tool" | "assistant";
   text?: string;
   toolCalls? : ToolCall[];
   toolName? : string;
   toolCallId?: string;
   raw?: RawTurn;
   toolResult?: any;
}
export interface GenerateInput{
    model: string;
    apiKey: string;
    system: string;
    messages: NeutralMessage[];
    tools: any[];
}

export interface GenerateResult{
    text: string,
    toolCalls: ToolCall[];
    raw?: RawTurn;
}

export interface SearchInput{
    model: string;
    apiKey: string;
    query: string;
}

export interface SearchResult{
    text: string;
    sources: { title: string; url: string }[];
}

export interface Provider{
  generate(input: GenerateInput): Promise<GenerateResult>
  // Uses the provider's built-in web search, in a request separate from the chat.
  search(input: SearchInput): Promise<SearchResult>
}