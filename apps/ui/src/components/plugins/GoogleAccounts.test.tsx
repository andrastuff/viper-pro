import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { googleApi, signedInSince, snapshotAccounts, type GoogleAccount, type GoogleStatus } from "@/lib/plugins/google-api";
import { GoogleAccounts } from "./GoogleAccounts";

const accounts: GoogleAccount[] = [
  { email: "ana@gmail.com", services: ["gmail"], connectedAt: "2026-11-01T00:00:00Z", isDefault: true },
  { email: "budi@kantor.id", services: ["gmail", "drive"], connectedAt: "2026-11-02T00:00:00Z", isDefault: false },
];
const status = (list: GoogleAccount[]): GoogleStatus => ({
  client: { configured: true }, connection: { connected: list.length > 0, services: [] }, accounts: list, callbackPath: "/cb",
});

describe("GoogleAccounts", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it("lists every account and marks the default", () => {
    render(<GoogleAccounts accounts={accounts} onChange={() => undefined} />);
    expect(screen.getByText("ana@gmail.com")).toBeTruthy();
    expect(screen.getByText("budi@kantor.id")).toBeTruthy();
    expect(screen.getAllByText("Default").length).toBe(1);
  });

  it("makes another account the default and reports the new status", async () => {
    const next = status(accounts.map((a) => ({ ...a, isDefault: a.email === "budi@kantor.id" })));
    const spy = vi.spyOn(googleApi, "setDefault").mockResolvedValue({ ok: true, data: next });
    const onChange = vi.fn();
    render(<GoogleAccounts accounts={accounts} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Jadikan default" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith("budi@kantor.id"));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(next));
  });

  it("disconnects only the chosen account after confirmation", async () => {
    const spy = vi.spyOn(googleApi, "disconnect").mockResolvedValue({ ok: true, data: status([accounts[0]!]) });
    render(<GoogleAccounts accounts={accounts} onChange={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Putuskan akun: budi@kantor.id" }));
    expect(spy).not.toHaveBeenCalled(); // asks first
    expect(screen.getByText(/Akun Google lain tetap terhubung/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Putuskan" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith("budi@kantor.id"));
  });

  it("renders nothing without accounts", () => {
    const { container } = render(<GoogleAccounts accounts={[]} onChange={() => undefined} />);
    expect(container.textContent).toBe("");
  });
});

describe("signedInSince", () => {
  it("fires for a new account or a re-authorized one, not before", () => {
    const before = snapshotAccounts(status(accounts));
    expect(signedInSince(before)(status(accounts))).toBe(false);
    expect(signedInSince(before)(status([...accounts, { email: "citra@gmail.com", services: [], connectedAt: "2026-11-03T00:00:00Z", isDefault: false }]))).toBe(true);
    expect(signedInSince(before)(status([{ ...accounts[0]!, connectedAt: "2026-11-09T00:00:00Z" }, accounts[1]!]))).toBe(true);
  });
});

describe("withAccounts", () => {
  it("reads an older server's single connection as one account, and keeps a newer server's list", async () => {
    const { withAccounts } = await import("@/lib/plugins/google-api");
    const old = { client: { configured: true }, connection: { connected: true, email: "ana@gmail.com", services: ["gmail"], connectedAt: "2026-11-01T00:00:00Z" }, callbackPath: "/cb" } as unknown as GoogleStatus;
    expect(withAccounts(old).accounts).toEqual([{ email: "ana@gmail.com", services: ["gmail"], connectedAt: "2026-11-01T00:00:00Z", isDefault: true }]);
    expect(withAccounts({ ...old, connection: { connected: false, services: [] } } as unknown as GoogleStatus).accounts).toEqual([]);
    expect(withAccounts(status(accounts)).accounts).toBe(accounts);
  });
});
