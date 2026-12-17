import { OPENAI_TRANSFER } from "@/lib/policy";

export function OpenAITransferNotice() {
  return <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{OPENAI_TRANSFER}</p>;
}
