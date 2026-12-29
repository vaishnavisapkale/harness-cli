// Tools are declared with Gemini's upper-case types ("OBJECT"); Anthropic and OpenAI
// expect standard JSON Schema ("object").
export function toJsonSchema(schema: any): any {
    const out = { ...schema, type: String(schema.type).toLowerCase() };
    if (schema.items) out.items = toJsonSchema(schema.items);
    if (schema.properties) {
        out.properties = Object.fromEntries(
            Object.entries(schema.properties).map(([name, prop]) => [name, toJsonSchema(prop)]),
        );
    }
    return out;
}
