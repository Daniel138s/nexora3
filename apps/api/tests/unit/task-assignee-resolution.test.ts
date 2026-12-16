import { describe, expect, it } from "vitest";
import { extractRequestedAssigneeName, isTaskAssigneeRequest, normalizeCreateTaskAssigneeInput } from "../../src/modules/ai/task-assignee-resolution.js";
import type { ProviderMessage } from "../../src/modules/ai/provider.js";

const MAYA_ID = "00000000-0000-4000-8000-000000000103";
const OTHER_ID = "00000000-0000-4000-8000-000000000104";

function memberTranscript(items: Array<{ id: string; name: string }>, sampleMayBeTruncated = false): ProviderMessage[] {
  return [{ role: "user", text: "current assignment request" }, {
    role: "tool",
    results: [{
      callId: "members-lookup",
      name: "list_workspace_members",
      content: JSON.stringify({ items, sampleMayBeTruncated }),
      isError: false,
    }],
  }];
}

describe("task assignee resolution", () => {
  it("extracts explicit English and Persian teammate names", () => {
    expect(extractRequestedAssigneeName("Create a task called Release notes and assign it to Maya.")).toBe("maya");
    expect(extractRequestedAssigneeName("Create a task called Release notes and assign it to a teammate.\nMaya")).toBe("maya");
    expect(extractRequestedAssigneeName("یه تسک با عنوان گزارش بساز و به یکی از اعضای تیم واگذار کن\nمایا")).toBe("مایا");
    expect(extractRequestedAssigneeName("Create a task called Release notes and assign it to a teammate.")).toBeUndefined();
    expect(extractRequestedAssigneeName("یه تسک با عنوان گزارش بساز و به مایا واگذار کن")).toBe("مایا");
    expect(isTaskAssigneeRequest("Create a task and assign it to Maya")).toBe(true);
    expect(isTaskAssigneeRequest("یه تسک بساز و بده به مایا")).toBe(true);
  });

  it("replaces a model-guessed or invalid ID with the verified member UUID", () => {
    const result = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes", assigneeId: "maya" },
      "Create a task called Prepare release notes and assign it to Maya.",
      memberTranscript([{ id: MAYA_ID, name: "Maya" }]),
    );
    expect(result).toMatchObject({ status: "resolved", memberId: MAYA_ID, memberName: "Maya", normalized: true });
    if (result.status === "resolved") expect(result.input).toEqual({ title: "Prepare release notes", assigneeId: MAYA_ID });
  });

  it("resolves an unambiguous first-name reference against a full workspace display name", () => {
    const result = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes" },
      "Create a task called Prepare release notes and assign it to Maya.",
      memberTranscript([{ id: MAYA_ID, name: "Maya Chen" }]),
    );
    expect(result).toMatchObject({ status: "resolved", memberId: MAYA_ID, memberName: "Maya Chen" });
  });

  it("resolves Persian assignment using the same verified member result", () => {
    const result = normalizeCreateTaskAssigneeInput(
      { title: "آماده‌سازی گزارش" },
      "یه تسک با عنوان آماده‌سازی گزارش بساز و به مایا واگذار کن",
      memberTranscript([{ id: MAYA_ID, name: "مایا" }]),
    );
    expect(result).toMatchObject({ status: "resolved", memberId: MAYA_ID });
  });

  it("never reuses a member lookup from an earlier user turn", () => {
    const result = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes", assigneeId: MAYA_ID },
      "Create a task called Prepare release notes and assign it to Maya.",
      [
        { role: "user", text: "List team members" },
        { role: "tool", results: [{ callId: "old-members", name: "list_workspace_members", content: JSON.stringify({ items: [{ id: MAYA_ID, name: "Maya" }] }), isError: false }] },
        { role: "user", text: "Create a task called Prepare release notes and assign it to Maya." },
      ],
    );
    expect(result.status).toBe("error");
  });

  it("blocks a truncated lookup because uniqueness cannot be proven", () => {
    const result = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes" },
      "Create a task called Prepare release notes and assign it to Maya.",
      memberTranscript([{ id: MAYA_ID, name: "Maya" }], true),
    );
    expect(result.status).toBe("error");
  });

  it("does not trust a model ID when no verified member lookup exists", () => {
    const result = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes", assigneeId: MAYA_ID },
      "Create a task called Prepare release notes and assign it to Maya.",
      [],
    );
    expect(result.status).toBe("error");
  });

  it("blocks unknown and ambiguous names instead of creating an unassigned task", () => {
    const unknown = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes" },
      "Create a task called Prepare release notes and assign it to Maya.",
      memberTranscript([{ id: OTHER_ID, name: "Alex" }]),
    );
    expect(unknown.status).toBe("error");

    const ambiguous = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes" },
      "Create a task called Prepare release notes and assign it to Maya.",
      memberTranscript([{ id: MAYA_ID, name: "Maya" }, { id: OTHER_ID, name: "Maya" }]),
    );
    expect(ambiguous.status).toBe("error");

    const ambiguousFirstName = normalizeCreateTaskAssigneeInput(
      { title: "Prepare release notes" },
      "Create a task called Prepare release notes and assign it to Maya.",
      memberTranscript([{ id: MAYA_ID, name: "Maya" }, { id: OTHER_ID, name: "Maya Chen" }]),
    );
    expect(ambiguousFirstName.status).toBe("error");
  });

  it("leaves non-assignment task inputs untouched", () => {
    const input = { title: "Study chemistry" };
    expect(normalizeCreateTaskAssigneeInput(input, "Create a task called Study chemistry", [])).toEqual({
      status: "not_requested",
      input,
      normalized: false,
    });
  });
});
