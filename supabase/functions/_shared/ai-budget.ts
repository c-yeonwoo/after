/** Server-only OpenAI text spend fence. Price in USD per million tokens.
 * Unknown usage, provider errors and timeouts keep the whole reservation.
 * No retry, alternate endpoint, conversation storage or unpriced tools.
 * https://developers.openai.com/api/docs/models/gpt-5.4
 */
export type BudgetDb = {
  rpc: (
    name: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
};
const KRW_PER_USD = 1800 * 1.1;
const denied = () =>
  new Response(
    JSON.stringify({ error: { type: "budget_exhausted", message: "AI usage budget unavailable" } }),
    { status: 429, headers: { "content-type": "application/json", "x-should-retry": "false" } },
  );
async function sendWithBudget(
  db: BudgetDb,
  request: Request,
  model: string,
  estimate: { price: [number, number]; krw: number; openAIMaxOutput?: number },
  providerFetch: typeof fetch,
) {
  const id = crypto.randomUUID();
  const reserved = await db.rpc("reserve_ai_budget", {
    p_id: id,
    p_model: model,
    p_krw: estimate.krw,
  });
  if (reserved.error || reserved.data !== true) return denied();
  const response = await providerFetch(request);
  if (response.ok) {
    try {
      const result = await response.clone().json();
      const u = result.usage;
      if (
        estimate.openAIMaxOutput !== undefined &&
        (u.input_tokens < 1 || u.output_tokens < 1 || u.output_tokens > estimate.openAIMaxOutput)
      )
        return response;
      const counts = [
        u.input_tokens,
        u.output_tokens,
        u.cache_creation_input_tokens ?? 0,
        u.cache_read_input_tokens ?? 0,
      ];
      if (counts.every((n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0)) {
        const [i, o, w, r] = counts;
        // Cache reads charged conservatively at full input price; cache writes at 2x.
        const krw = Math.ceil(
          (((i + r + w * 2) * estimate.price[0] + o * estimate.price[1]) / 1e6) * KRW_PER_USD,
        );
        if (krw <= estimate.krw) await db.rpc("settle_ai_budget", { p_id: id, p_krw: krw });
      }
    } catch {
      /* Unknown outcome keeps its full reservation. Never retry a paid response. */
    }
  }
  return response;
}

// Standard global text inference, USD per million tokens:
// https://developers.openai.com/api/docs/models/gpt-5.4-mini
// https://developers.openai.com/api/docs/models/gpt-5.4-nano
const openAIPrices = new Map<string, [number, number]>([
  ["gpt-5.4", [2.5, 15]],
  ["gpt-5.4-mini", [0.75, 4.5]],
  ["gpt-5.4-nano", [0.2, 1.25]],
]);

export function supportedOpenAIModel(model: string) {
  return openAIPrices.has(model);
}

// Only admit fixed-cost structured text. The caller cannot supply a URL,
// tools, background execution, conversation identifiers or a priority tier.
export async function budgetedOpenAIResponse(
  db: BudgetDb,
  options: {
    model: string;
    key: string;
    instructions: string;
    input: string;
    schema: Record<string, unknown>;
    maxTokens: number;
    timeoutMs?: number;
    purpose?: "editor" | "schedule";
  },
  providerFetch: typeof fetch = fetch,
) {
  const { model, key, instructions, input, schema, maxTokens } = options;
  const price = openAIPrices.get(model);
  if (
    !price ||
    !key ||
    !Number.isSafeInteger(maxTokens) ||
    maxTokens < 16 ||
    maxTokens > (options.purpose === "editor" ? 4096 : 512) ||
    typeof instructions !== "string" ||
    typeof input !== "string" ||
    schema.type !== "object" ||
    schema.additionalProperties !== false
  )
    return denied();
  const body = JSON.stringify({
    model,
    store: false,
    service_tier: "default",
    reasoning: { effort: "none" },
    max_output_tokens: maxTokens,
    instructions,
    input,
    text: {
      format: {
        type: "json_schema",
        name: options.purpose === "editor" ? "after_editor" : "haru_schedule",
        strict: true,
        schema,
      },
    },
  });
  const bytes = new TextEncoder().encode(body).length;
  if (bytes > (options.purpose === "editor" ? 100000 : 16000)) return denied();
  const krw = Math.ceil((((bytes + 8192) * price[0] + maxTokens * price[1]) / 1e6) * KRW_PER_USD);
  const request = new Request("https://api.openai.com/v1/responses", {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(options.timeoutMs ?? 6500),
  });
  return sendWithBudget(
    db,
    request,
    model,
    { price, krw, openAIMaxOutput: maxTokens },
    providerFetch,
  );
}
