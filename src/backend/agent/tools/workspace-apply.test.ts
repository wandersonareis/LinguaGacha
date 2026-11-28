import { agent_tool_call } from "../../../test/agent-tool-fixture";
import { describe, expect, it, vi } from "vitest";
import { validateToolArguments, type ToolCall } from "@earendil-works/pi-ai";
import { create_agent_workspace_apply_tool } from "./workspace-apply";
import type { AgentWorkspacePort } from "../workspace/service";

describe("workspace_apply", () => {
  it("把审批请求交给统一端口后提交并返回回执，拒绝额外参数", async () => {
    const result = { status: "applied", changes: { items: { updated: 2 } } };
    const summary = {
      items: 2,
      glossary: 0,
      textPreserve: 0,
      preReplacement: 0,
      postReplacement: 0,
      prompts: 0,
      knowledge: 0,
      files: 0,
    };
    const before_write = vi.fn(async () => () => undefined);
    const apply_workspace = vi.fn<AgentWorkspacePort["apply_workspace"]>(
      async (request_approval) => {
        await request_approval?.({ summary, preview: null, risk: null });
        return result;
      },
    );
    const tool = create_agent_workspace_apply_tool({
      workspace: { apply_workspace },
      approval: { before_write },
    });
    expect(() =>
      validateToolArguments(tool, {
        type: "toolCall",
        id: "apply",
        name: tool.name,
        arguments: { target: "items" },
      } as ToolCall),
    ).toThrow();
    expect((await tool.execute({}, ...agent_tool_call("apply"))).details).toEqual(result);
    expect(apply_workspace).toHaveBeenCalledWith(expect.any(Function));
    expect(before_write).toHaveBeenCalledWith(
      "apply",
      { summary, preview: null, risk: null },
      undefined,
    );
  });
});
