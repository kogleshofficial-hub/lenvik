import type { Rule } from "./types";

export type PromptTriggerMode = "manual" | "file" | "interval" | "webhook";
export type PromptActionType = "none" | "slack" | "discord" | "webhook";
export type PromptAiTask = "Summarize" | "Classify" | "Draft Reply" | "Extract Custom JSON";

export type PromptPlan = {
  trigger: string;
  verification: string;
  action: string;
  triggerMode: PromptTriggerMode;
  actionType: PromptActionType;
  aiTask: PromptAiTask;
  rules: Rule[];
};

function cleanClause(value: string): string {
  return value
    .replace(/^[\s,;:]+|[\s,;:]+$/g, "")
    .replace(/\s*,?\s*(and|then)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function startCase(value: string): string {
  const clean = cleanClause(value);
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : clean;
}

function inferTriggerMode(text: string): PromptTriggerMode {
  const lower = text.toLowerCase();
  if (/\b(poll|polling|every\s+\d+|each\s+\d+|interval|watch continuously|monitor a url|sync every)\b/.test(lower)) return "interval";
  if (/\b(refund request|new lead webhook|webhook|stripe|shopify|checkout|payment|subscription|order event|github event)\b/.test(lower)) return "webhook";
  if (/\b(upload|file|pdf|document|spreadsheet|csv|xlsx|invoice arrives|invoice is received|bill of lading|packing list|commercial invoice|container number|freight)\b/.test(lower)) return "file";
  return "manual";
}

function inferActionType(text: string): PromptActionType {
  const lower = text.toLowerCase();
  if (/\bslack\b/.test(lower)) return "slack";
  if (/\bdiscord\b/.test(lower)) return "discord";
  if (/\b(webhook|https?:\/\/|endpoint|http api)\b/.test(lower)) return "webhook";
  return "none";
}

function inferAiTask(text: string): PromptAiTask {
  const lower = text.toLowerCase();
  if (/\b(classify|categorize|category|sentiment|urgency|priority|qualify|score|risk)\b/.test(lower)) return "Classify";
  if (/\b(extract|parse fields|pull out|structured json|custom json)\b/.test(lower)) return "Extract Custom JSON";
  if (/\b(draft a reply|draft reply|write a response)\b/.test(lower)) return "Draft Reply";
  return "Summarize";
}

export function derivePromptPlan(prompt: string): PromptPlan {
  const text = prompt.trim().replace(/\s+/g, " ");
  const lower = text.toLowerCase();
  const triggerMatch = text.match(/\b(?:when|whenever|once|after|if)\s+(.+?)(?=(?:,\s*(?:and\s+)?(?:check|verify|validate|ensure|require|block|prevent|reject|flag|classify|score|reconcile|send|post|notify|alert)\b)|(?:\s+(?:check|verify|validate|ensure|require|block|prevent|reject|flag|classify|score|reconcile)\b)|[.;]|$)/i);
  const inferredMode = inferTriggerMode(text);
  const trigger = triggerMatch
    ? "When " + cleanClause(triggerMatch[1])
    : inferredMode === "interval"
      ? "On the configured polling interval"
      : inferredMode === "file"
        ? "When a file or text record is supplied"
        : inferredMode === "webhook"
          ? "When the connected service sends an event"
          : "When a test event is submitted in the workspace";

  const checkMatch = text.match(/\b(check|verify|validate|ensure|require|block|prevent|reject|flag|classify|score|reconcile|compare|deduplicate|match|filter)\b/i);
  const actionMatch = text.match(/\b(send|post|notify|alert|forward|create|update|export|write|push|pause|hold|route|flag|approve|review)\b/i);
  let verification = "";
  if (checkMatch && checkMatch.index !== undefined) {
    const checkEnd = actionMatch && actionMatch.index !== undefined && actionMatch.index > checkMatch.index ? actionMatch.index : text.length;
    verification = cleanClause(text.slice(checkMatch.index, checkEnd));
  }
  if (!verification) verification = "Apply required-field, type, duplicate, and integrity checks before any outbound action.";
  verification = startCase(verification);

  let action = "";
  if (actionMatch && actionMatch.index !== undefined) {
    action = startCase(text.slice(actionMatch.index));
  } else {
    const actionType = inferActionType(text);
    action = actionType === "none"
      ? /\b(refund|approval|approve|flag|pause|hold|review)\b/i.test(lower)
        ? "Route exceptions to Needs Approval and record the verified outcome locally."
        : "Save a local run receipt. No external destination is connected."
      : "Send the verified result to " + actionType.charAt(0).toUpperCase() + actionType.slice(1) + ".";
  }

  const rules: Rule[] = [];
  const amount = text.match(/(?:over|above|greater than|exceed(?:s|ing)?)\s*\$?([\d,]+(?:\.\d{1,2})?)/i);
  const upperAmount = text.match(/(?:under|below|less than|up to)\s*\$?([\d,]+(?:\.\d{1,2})?)/i);
  const thresholdMatch = amount || upperAmount;
  if (thresholdMatch) rules.push({
    id: "threshold",
    label: amount ? "Review amounts above " + Number(thresholdMatch[1].replace(/,/g, "")) : "Approve amounts up to " + Number(thresholdMatch[1].replace(/,/g, "")),
    kind: "threshold",
    field: "amount",
    value: Number(thresholdMatch[1].replace(/,/g, ""))
  });
  if (/duplicate|already processed|same invoice/i.test(lower)) rules.push({ id: "duplicate", label: "Block duplicate transaction identifiers", kind: "duplicate", field: "id" });
  if (/total|line item|reconcil|math|purchase order/i.test(lower)) rules.push({ id: "math", label: "Reconcile line items against document total", kind: "math" });
  if (/vendor|customer|trust|flagged|risk/i.test(lower)) rules.push({ id: "trust", label: "Check entity trust and risk flags", kind: "trust", field: "entity" });
  if (/missing|required|tax|vat|email|date|invoice/i.test(lower)) rules.push({ id: "required", label: "Require key business fields", kind: "required" });
  if (/currency|usd|eur|gbp|myr/i.test(lower)) rules.push({ id: "currency", label: "Validate currency consistency", kind: "currency" });
  if (!rules.length) rules.push({ id: "required", label: "Check required fields and payload types", kind: "required" });

  return {
    trigger: startCase(trigger),
    verification,
    action,
    triggerMode: inferredMode,
    actionType: inferActionType(text),
    aiTask: inferAiTask(text),
    rules
  };
}

export function mergePromptRefinement(current: string, refinement: string): string {
  const next = refinement.trim();
  if (!next) return current;
  const lower = next.toLowerCase();
  const replacement = next.match(/\b(?:instead of|rather than)\s+(slack|discord)\b/i);
  if (replacement && replacement.index !== undefined) {
    const oldPlatform = replacement[1].toLowerCase();
    const before = next.slice(0, replacement.index);
    const targetMatch = before.match(/\b(slack|discord)\b/i);
    if (targetMatch) {
      const targetPlatform = targetMatch[1].toLowerCase();
      return current.replace(new RegExp("\\b" + oldPlatform + "\\b", "gi"), targetPlatform);
    }
  }
  const switchMatch = next.match(/\b(?:switch|change|route|send|post)\b[\s\S]*?\bto\s+(slack|discord)\b/i);
  if (switchMatch && /\b(?:instead|rather|switch|change|route)\b/i.test(lower)) {
    const targetPlatform = switchMatch[1].toLowerCase();
    const oldPlatform = targetPlatform === "slack" ? "discord" : "slack";
    if (new RegExp("\\b" + oldPlatform + "\\b", "i").test(current)) {
      return current.replace(new RegExp("\\b" + oldPlatform + "\\b", "gi"), targetPlatform);
    }
  }
  if (current.toLowerCase().includes(next.toLowerCase())) return current;
  return current.trim() ? current.trim() + " " + next : next;
}
