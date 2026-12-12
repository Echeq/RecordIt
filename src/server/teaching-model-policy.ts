import { teachingOutputBudget } from "../domain/generation-policy";
export type ReasoningEffort = "low" | "high" | "max";
/** Output limits include reasoning for PPIO GLM. Headroom is not a guaranteed partition. */
export function teachingModelPolicy(
  characters: number,
  merge: boolean,
  model: string,
  baseUrl: string,
  effort: string | undefined = undefined,
): { maxTokens: number; reasoningEffort?: ReasoningEffort } {
  const answerBudget = teachingOutputBudget(characters, merge);
  let ppio = false;
  try {
    ppio = new URL(baseUrl).hostname.toLowerCase() === "api.ppio.com";
  } catch {}
  if (!ppio || model.toLowerCase() !== "zai-org/glm-5.3-flash")
    return { maxTokens: answerBudget };
  const maxTokens = Math.ceil((answerBudget + 8192) / 8192) * 8192;
  // Native model supports low/high/max; PPIO acceptance must be checked in real inference.
  // Explicit provider_default is an operator escape hatch, never an automatic retry.
  return {
    maxTokens,
    ...(effort === "provider_default"
      ? {}
      : {
          reasoningEffort:
            effort === "high" || effort === "max" ? effort : "low",
        }),
  };
}
