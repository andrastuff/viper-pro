import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICTIONARIES } from "@/lib/i18n";
import { updatePrefs } from "@/lib/prefs";
import { EmptyHero } from "./EmptyHero";

const profile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/profile", async original => ({
  ...await original<typeof import("@/lib/profile")>(), useProfile: profile,
}));

afterEach(() => {
  cleanup();
  profile.mockReset();
  vi.unstubAllEnvs();
  updatePrefs({ locale: "id" });
});

describe("EmptyHero", () => {
  it("shows the first name and passes the full task when a shortcut is clicked", () => {
    vi.stubEnv("NEXT_PUBLIC_VIPER_EDITION", "pro");
    updatePrefs({ locale: "id" });
    profile.mockReturnValue({ name: "Ardi Pratama" });
    const choose = vi.fn();
    render(<EmptyHero onSuggestion={choose} dock={<textarea aria-label="Tanya Viper" />} />);
    expect(screen.getByRole("heading").textContent).toBe(DICTIONARIES.id.empty.greeting("Ardi"));
    expect(screen.getByRole("textbox", { name: "Tanya Viper" })).toBeTruthy();
    for (const { title, prompt } of DICTIONARIES.id.empty.proSuggestions) {
      fireEvent.click(screen.getByRole("button", { name: title }));
      expect(choose).toHaveBeenLastCalledWith(prompt);
    }
  });

  it("keeps the host suggestions and anonymous greeting in the selected language", () => {
    vi.stubEnv("NEXT_PUBLIC_VIPER_EDITION", "host");
    updatePrefs({ locale: "en" });
    render(<EmptyHero onSuggestion={vi.fn()} dock={null} />);
    const { greetingAnon, suggestions } = DICTIONARIES.en.empty;
    expect(screen.getByRole("heading").textContent).toBe(greetingAnon);
    expect(screen.getAllByRole("button").map(button => button.textContent)).toEqual(suggestions.map(item => item.title));
  });
});
