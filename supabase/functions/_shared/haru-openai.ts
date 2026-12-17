import { budgetedOpenAIResponse, type BudgetDb } from "./ai-budget.ts";

// Local scheduling is opt-in and confined to synthetic identities.
export function localScheduleFixture(url: string, email: string | undefined) {
  if (!email?.toLowerCase().endsWith("@verify.local")) return false;
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === "http:" &&
      /^(?:localhost|127\.0\.0\.1|kong|supabase_kong_[a-z0-9_-]+)$/.test(hostname)
    );
  } catch {
    return false;
  }
}

export async function openAIResponse(
  db: BudgetDb,
  options: Parameters<typeof budgetedOpenAIResponse>[1],
  transport: typeof fetch = fetch,
) {
  const response = await budgetedOpenAIResponse(db, options, transport);
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    const reason =
      problem?.error?.type === "budget_exhausted" ? "budget_exhausted" : "provider_error";
    throw new OpenAIError(response.status, reason);
  }
  const body = await response.json();
  if (
    body?.status !== "completed" ||
    body.error ||
    body.incomplete_details ||
    !Array.isArray(body.output) ||
    body.output.some(
      (item: { type?: string }) => item?.type !== "message" && item?.type !== "reasoning",
    )
  )
    throw new OpenAIError(502, "incomplete");
  const messages = body.output.filter((item: { type: string }) => item.type === "message");
  const [message] = messages;
  if (
    messages.length !== 1 ||
    message.role !== "assistant" ||
    message.status !== "completed" ||
    !Array.isArray(message.content) ||
    message.content.length !== 1 ||
    message.content[0]?.type !== "output_text" ||
    typeof message.content[0].text !== "string"
  )
    throw new OpenAIError(422, "refusal");
  const usage = body.usage;
  if (
    !Number.isSafeInteger(usage?.input_tokens) ||
    usage.input_tokens < 1 ||
    !Number.isSafeInteger(usage?.output_tokens) ||
    usage.output_tokens < 1 ||
    usage.output_tokens > options.maxTokens
  )
    throw new OpenAIError(502, "invalid_usage");
  try {
    return { parsed: JSON.parse(message.content[0].text) as unknown, usage };
  } catch {
    throw new OpenAIError(502, "invalid_json");
  }
}

export class OpenAIError extends Error {
  constructor(
    public status: number,
    public reason: string,
  ) {
    super(reason);
  }
}

// Preserve the application validators after generation. JSON Schema is a
// constrained decoding aid, not authority to publish, charge or schedule.
type Schema<T> = {
  toJSONSchema: () => unknown;
  safeParse: (value: unknown) => { success: true; data: T } | { success: false };
};
export function strictOutputSchema(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("invalid_schema");
  const source = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["type", "enum", "description", "minItems", "maxItems", "pattern"]) {
    if (k in source) out[k] = source[k];
  }
  if (source.anyOf && Array.isArray(source.anyOf)) out.anyOf = source.anyOf.map(strictOutputSchema);
  if (source.items) out.items = strictOutputSchema(source.items);
  if (source.properties) {
    const properties = Object.entries(source.properties);
    if (
      !Array.isArray(source.required) ||
      properties.some(([name]) => !(source.required as unknown[]).includes(name))
    )
      throw new Error("optional_output_field");
    out.properties = Object.fromEntries(
      properties.map(([name, child]) => [name, strictOutputSchema(child)]),
    );
    out.required = source.required;
    out.additionalProperties = false;
  }
  if (!out.type && !out.anyOf) throw new Error("unsupported_schema");
  return out;
}

export function openAIText(
  db: BudgetDb,
  key: string,
  timeoutMs: number,
  permitted?: () => Promise<boolean>,
) {
  return {
    async parse<T>(options: {
      model: string;
      maxTokens: number;
      schema: Schema<T>;
      system: string;
      messages: { role: "user"; content: string }[];
    }) {
      if (options.messages.length !== 1 || options.messages[0].role !== "user")
        throw new Error("invalid_input");
      if (permitted && !(await permitted())) throw new Error("consent_changed");
      const response = await openAIResponse(db, {
        model: options.model,
        key,
        maxTokens: options.maxTokens,
        timeoutMs,
        purpose: "editor",
        instructions: options.system,
        input: options.messages[0].content,
        schema: strictOutputSchema(options.schema.toJSONSchema()),
      });
      if (permitted && !(await permitted())) throw new Error("consent_changed");
      const value = options.schema.safeParse(response.parsed);
      return { parsed_output: value.success ? value.data : null, usage: response.usage };
    },
  };
}

export async function pairConsent(db: BudgetDb, left: string, right: string) {
  const read = async () => {
    const { data, error } = await db.rpc("openai_pair_consent", { p_left: left, p_right: right });
    return !error && typeof data === "string" && data.length > 0 ? data : null;
  };
  const revision = await read();
  if (!revision) return null;
  return { revision, current: async () => (await read()) === revision };
}
