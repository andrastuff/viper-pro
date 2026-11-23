import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { SkillProposalApproval } from "./SkillProposalApproval";

describe("SkillProposalApproval UI", () => {
  afterEach(cleanup);
  const mockArgs = {
    name: "nginx-log-parser",
    description: "Parser otomatis untuk log akses Nginx",
    instructions: "1. Baca file /var/log/nginx/access.log\n2. Ekstrak IP dan HTTP code",
    explanation: "Dibuat untuk mempercepat analisis log berkala tanpa menulis ulang script regex.",
    tags: ["nginx", "logs", "analytics"],
    scripts: {
      "scripts/parser.py": "import sys\nprint('Parsed Nginx Logs')",
      "scripts/filter.sh": "#!/bin/bash\necho 'Filtering'",
    },
  };

  it("renders proposal header with name, description, explanation, and tags", () => {
    render(
      <SkillProposalApproval
        args={mockArgs}
        onDecide={vi.fn()}
        submitting={false}
        expired={false}
      />
    );

    expect(screen.getByText("Autonomous Toolmaker")).toBeDefined();
    expect(screen.getByText("nginx-log-parser")).toBeDefined();
    expect(screen.getByText("Parser otomatis untuk log akses Nginx")).toBeDefined();
    expect(screen.getByText(/Dibuat untuk mempercepat analisis log berkala/)).toBeDefined();
    expect(screen.getByText("#nginx")).toBeDefined();
    expect(screen.getByText("#logs")).toBeDefined();
  });

  it("toggles between SOP and Scripts tabs and views script code", () => {
    render(
      <SkillProposalApproval
        args={mockArgs}
        onDecide={vi.fn()}
        submitting={false}
        expired={false}
      />
    );

    // Default tab is SOP
    expect(screen.getByText(/Baca file \/var\/log\/nginx\/access\.log/)).toBeDefined();

    // Switch to scripts tab
    const scriptsTab = screen.getByRole("button", { name: /Skrip \(2\)/ });
    fireEvent.click(scriptsTab);

    // Shows first script code
    expect(screen.getByText(/Parsed Nginx Logs/)).toBeDefined();

    // Switch to second script
    const secondScriptBtn = screen.getByRole("button", { name: "scripts/filter.sh" });
    fireEvent.click(secondScriptBtn);
    expect(screen.getByText(/echo 'Filtering'/)).toBeDefined();
  });

  it("calls onDecide with 'reject' when clicking Tolak Usulan", () => {
    const onDecide = vi.fn();
    render(
      <SkillProposalApproval
        args={mockArgs}
        onDecide={onDecide}
        submitting={false}
        expired={false}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Tolak Usulan" }));
    expect(onDecide).toHaveBeenCalledWith("reject");
  });

  it("calls onDecide with 'accept' when clicking Pasang ke Katalog Skill", () => {
    const onDecide = vi.fn();
    render(
      <SkillProposalApproval
        args={mockArgs}
        onDecide={onDecide}
        submitting={false}
        expired={false}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Pasang ke Katalog Skill/ }));
    expect(onDecide).toHaveBeenCalledWith("accept");
  });

  it("disables buttons when submitting or expired", () => {
    const { rerender } = render(
      <SkillProposalApproval
        args={mockArgs}
        onDecide={vi.fn()}
        submitting={true}
        expired={false}
      />
    );

    expect((screen.getByRole("button", { name: "Tolak Usulan" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Pasang ke Katalog Skill/ }) as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <SkillProposalApproval
        args={mockArgs}
        onDecide={vi.fn()}
        submitting={false}
        expired={true}
      />
    );

    expect((screen.getByRole("button", { name: "Tolak Usulan" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Pasang ke Katalog Skill/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
