import { expect, it, vi } from "vitest";
import { OPEN_SETTINGS_EVENT, openLinkedSettings } from "./navigation";

it("opens general settings from a Telegram link once and preserves other query parameters", async () => {
  const previous = window.location.href;
  const listener = vi.fn();
  window.addEventListener(OPEN_SETTINGS_EVENT, listener);
  try {
    window.history.replaceState(null, "", "/chat?settings=general&keep=1");
    openLinkedSettings();
    openLinkedSettings();
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    expect(listener.mock.calls[0]?.[0].detail.tab).toBe("general");
    expect(window.location.search).toBe("?keep=1");
  } finally {
    window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
    window.history.replaceState(null, "", previous);
  }
});
