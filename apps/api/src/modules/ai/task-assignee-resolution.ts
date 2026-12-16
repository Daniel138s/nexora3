import { normalizeDialogueText } from "./dialogue-intelligence.js";
import type { ProviderMessage } from "./provider.js";

const ASSIGNMENT_CUE = /(?:\bassign(?:ed)?\b|\bdelegate(?:d)?\b|\bgive\s+(?:it|this task)\s+to\b|واگذار|محول|بسپار|تخصیص|مسئول(?:یت)?|بده\s+به)/iu;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type MemberRecord = { id: string; name: string };

export type TaskAssigneeNormalization =
  | { status: "not_requested"; input: unknown; normalized: false }
  | { status: "resolved"; input: Record<string, unknown>; memberId: string; memberName: string; normalized: boolean }
  | { status: "error"; input: unknown; message: string };

export function isTaskAssigneeRequest(text: string): boolean {
  return ASSIGNMENT_CUE.test(normalizeDialogueText(text));
}

/** Extract only a directly named assignee. Never infer a teammate from context or a model-generated ID. */
function cleanRequestedAssigneeName(raw: string): string | undefined {
  const cleaned = normalizeDialogueText(raw)
    .replace(/\s+(?:and|with|by|on|for|please|thanks|thank you)\b.*$/iu, "")
    .replace(/^[\s"'«»“”]+|[\s"'«»“”]+$/gu, "")
    .replace(/[،,؛.!?]+$/gu, "")
    .trim();
  const generic = new Set([
    "a teammate", "teammate", "someone", "someone on the team", "a team member",
    "one of the team members", "anyone", "any teammate", "یکی از اعضای تیم",
    "یکی از اعضا", "یک عضو تیم", "یه عضو تیم", "یک نفر", "یه نفر", "یکی",
  ]);
  if (cleaned.length < 2 || cleaned.length > 100 || generic.has(cleaned)) return undefined;
  if (/^(?:yes|yeah|yep|sure|ok|okay|no|nope|بله|آره|اره|باشه|حتما|حتماً|اوکی|نه|خیر)$/iu.test(cleaned)) return undefined;
  return cleaned;
}

function extractDirectAssigneeName(text: string): string | undefined {
  const normalized = normalizeDialogueText(text);
  const english = normalized.match(
    /(?:\bassign(?:ed)?(?:\s+(?:it|this|the task))?\s+to|\bdelegate(?:d)?(?:\s+(?:it|this|the task))?\s+to|\bgive\s+(?:it|this task)\s+to)\s+(.+?)(?=[,.!?;]|$)/iu,
  );
  const persian = normalized.match(
    /(?:به|برای)\s+(.+?)\s+(?:واگذار|محول|بسپار|تخصیص\s+بده|مسئول(?:یت)?(?:\s+کن)?)(?:\s|$)/u,
  ) ?? normalized.match(/(?:بده|بسپر)\s+به\s+(.+?)(?=[،,.!?؛]|$)/u);
  const raw = english?.[1] ?? persian?.[1];
  return raw ? cleanRequestedAssigneeName(raw) : undefined;
}

export function extractRequestedAssigneeName(text: string): string | undefined {
  const lines = text.split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);
  const latestLine = lines.at(-1) ?? text;
  const latestDirectName = extractDirectAssigneeName(latestLine);
  if (latestDirectName) return latestDirectName;

  // When the assistant asked which teammate should receive the task, the
  // user's next turn is often just a name (e.g. "Maya" or "مایا"). Accept
  // that short answer only when the preceding scoped user context contains an
  // explicit assignment request; never reinterpret an unrelated short reply.
  const priorAssignmentRequest = lines.slice(0, -1).some((line) => ASSIGNMENT_CUE.test(normalizeDialogueText(line)));
  if (priorAssignmentRequest && lines.length > 1) {
    const shortReply = cleanRequestedAssigneeName(latestLine);
    if (shortReply && !/(?:\b(?:create|make|add|task|assign|delegate|schedule|delete|update)\b|تسک|وظیفه|کار|واگذار|محول|بسپار|بساز|ایجاد|حذف|ویرایش|جابه)/iu.test(shortReply)
      && !/(?:\d|ساعت|امروز|فردا|tomorrow|today)/iu.test(shortReply)) return shortReply;
  }

  return extractDirectAssigneeName(text);
}

function latestMemberLookup(messages: ProviderMessage[]): { members: MemberRecord[]; truncated: boolean } | undefined {
  let lastUserIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "user") lastUserIndex = index;
  });
  if (lastUserIndex < 0) return undefined;
  for (let messageIndex = messages.length - 1; messageIndex > lastUserIndex; messageIndex -= 1) {
    const message = messages[messageIndex];
    if (message?.role !== "tool") continue;
    for (let resultIndex = message.results.length - 1; resultIndex >= 0; resultIndex -= 1) {
      const result = message.results[resultIndex];
      if (result?.name !== "list_workspace_members" || result.isError) continue;
      try {
        const parsed = JSON.parse(result.content) as { items?: unknown; sampleMayBeTruncated?: unknown };
        const items = Array.isArray(parsed.items) ? parsed.items : [];
        const members = items.flatMap((item): MemberRecord[] => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return [];
          const record = item as Record<string, unknown>;
          if (typeof record.id !== "string" || typeof record.name !== "string") return [];
          return [{ id: record.id, name: record.name }];
        });
        return { members, truncated: parsed.sampleMayBeTruncated === true };
      } catch {
        return { members: [], truncated: true };
      }
    }
  }
  return undefined;
}

/**
 * Replace model-supplied assignee IDs with the ID of the uniquely matched
 * workspace member returned by the authenticated read tool. If the member
 * cannot be grounded, block the write proposal instead of guessing.
 */
export function normalizeCreateTaskAssigneeInput(
  input: unknown,
  requestText: string,
  conversation: ProviderMessage[],
): TaskAssigneeNormalization {
  if (!isTaskAssigneeRequest(requestText)) return { status: "not_requested", input, normalized: false };
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { status: "error", input, message: "The task arguments are invalid. No task was prepared." };
  }

  const requestedName = extractRequestedAssigneeName(requestText);
  if (!requestedName) {
    return { status: "error", input, message: "I could not identify the teammate's name. Ask the user which workspace member should receive the task." };
  }

  const lookup = latestMemberLookup(conversation);
  if (!lookup) {
    return { status: "error", input, message: "The teammate has not been verified against the selected workspace. List workspace members before preparing this assigned task." };
  }

  const normalizedName = normalizeDialogueText(requestedName);
  const matches = lookup.members.filter((member) => {
    const normalizedMemberName = normalizeDialogueText(member.name);
    return normalizedMemberName === normalizedName || normalizedMemberName.startsWith(`${normalizedName} `);
  });
  if (lookup.truncated) {
    return { status: "error", input, message: `The workspace member search for "${requestedName}" was truncated, so the assignee could not be verified as unique. Ask the user for a more specific full name.` };
  }
  if (matches.length === 0) {
    return {
      status: "error",
      input,
      message: lookup.truncated
        ? `I could not uniquely verify "${requestedName}" in the returned member sample. Ask for the teammate's full name or a more specific selection.`
        : `I could not find a workspace member named "${requestedName}". Ask the user to choose a current member of this workspace.`,
    };
  }
  if (matches.length > 1) {
    return { status: "error", input, message: `More than one workspace member is named "${requestedName}". Ask the user to distinguish them before preparing the task.` };
  }

  const member = matches[0]!;
  if (!UUID_PATTERN.test(member.id)) {
    return { status: "error", input, message: "The verified workspace member record did not contain a valid member ID. No task was prepared." };
  }

  const record = input as Record<string, unknown>;
  return {
    status: "resolved",
    input: { ...record, assigneeId: member.id },
    memberId: member.id,
    memberName: member.name,
    normalized: record.assigneeId !== member.id,
  };
}
