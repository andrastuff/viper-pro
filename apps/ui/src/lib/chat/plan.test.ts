import { describe, expect, it } from "vitest";
import { extractPlan, parseMarkdownChecklist, formatPlanToMarkdown } from "./plan";
import type { ToolActivity } from "./types";

describe("extractPlan", () => {
  it("returns null when no progress tool exists", () => {
    const tools: ToolActivity[] = [
      { id: "t1", name: "os_shell_exec", title: "Shell", status: "succeeded" },
    ];
    expect(extractPlan(tools)).toBeNull();
  });

  it("extracts plan data from progress_update", () => {
    const tools: ToolActivity[] = [
      {
        id: "t1",
        name: "progress_update",
        title: "Update Plan",
        status: "succeeded",
        arguments: {
          project: "viper",
          task: "ui",
          progress: {
            goal: "Refactor UI",
            status: "working",
            completed: ["Setup config", "Add diff view"],
            next: ["Add terminal view", "Add plan checklist"],
            blockers: ["API rate limit"],
          },
        },
      },
    ];

    const plan = extractPlan(tools);
    expect(plan).not.toBeNull();
    expect(plan?.goal).toBe("Refactor UI");
    expect(plan?.status).toBe("working");
    expect(plan?.completed).toEqual(["Setup config", "Add diff view"]);
    expect(plan?.next).toEqual(["Add terminal view", "Add plan checklist"]);
    expect(plan?.blockers).toEqual(["API rate limit"]);
    expect(plan?.totalSteps).toBe(4);
    expect(plan?.currentStep).toBe(3); // working on 3rd step
  });

  it("ensures latest call wins in consecutive updates", () => {
    const tools: ToolActivity[] = [
      {
        id: "t1",
        name: "progress_update",
        title: "Update Plan 1",
        status: "succeeded",
        arguments: {
          goal: "Build app",
          status: "working",
          completed: [],
          next: ["Step 1", "Step 2"],
          blockers: [],
        },
      },
      {
        id: "t2",
        name: "os_shell_exec",
        title: "Run command",
        status: "succeeded",
      },
      {
        id: "t3",
        name: "progress_update",
        title: "Update Plan 2",
        status: "succeeded",
        arguments: {
          goal: "Build app",
          status: "done",
          completed: ["Step 1", "Step 2"],
          next: [],
          blockers: [],
        },
      },
    ];

    const plan = extractPlan(tools);
    expect(plan).not.toBeNull();
    expect(plan?.status).toBe("done");
    expect(plan?.completed).toEqual(["Step 1", "Step 2"]);
    expect(plan?.next).toEqual([]);
    expect(plan?.totalSteps).toBe(2);
    expect(plan?.currentStep).toBe(2);
  });

  it("parses markdown checklist correctly", () => {
    const md = `
# Project Plan: Build Feature
Status: in progress

- [x] Initial setup
- [ ] Create UI components
* [X] Configure routing
2. [ ] Write unit tests
`;
    const res = parseMarkdownChecklist(md);
    expect(res.title).toBe("Project Plan: Build Feature");
    expect(res.completed).toEqual(["Initial setup", "Configure routing"]);
    expect(res.next).toEqual(["Create UI components", "Write unit tests"]);
  });

  it("formats plan to markdown checklist", () => {
    const md = formatPlanToMarkdown({
      goal: "Implement Todo Planner",
      status: "working",
      completed: ["Step A"],
      next: ["Step B"],
      blockers: ["Waiting for review"],
    });

    expect(md).toContain("# Implement Todo Planner");
    expect(md).toContain("Status: **working**");
    expect(md).toContain("- ⚠️ Waiting for review");
    expect(md).toContain("- [x] Step A");
    expect(md).toContain("- [ ] Step B");
  });
});
