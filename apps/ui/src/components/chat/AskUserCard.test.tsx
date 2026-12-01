import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n";
import { AskUserCard } from "./AskUserCard";
import { answerPayload, askRequestIn, parseAskRequest, type AskRequest } from "@/lib/ask-user/request";

const request = parseAskRequest({ kind: "viper_ask_user_v1", question: "Server mana yang diaudit?", header: "Target",
  options: [{ id: "staging", label: "Staging", description: "Aman untuk diuji", recommended: true }, { id: "prod", label: "Produksi" }] }) as AskRequest;
const mount = (ui: React.ReactElement) => render(<I18nProvider>{ui}</I18nProvider>);

describe("AskUserCard", () => {
  it("shows the question, options with the recommended badge, and sends the chosen option once", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const { container } = mount(<AskUserCard request={request} onSubmit={onSubmit} />);
    const card = within(container);
    expect(container.textContent).toMatch(/Server mana yang diaudit\?/);
    expect(container.textContent).toMatch(/Target/);
    expect(container.textContent).toMatch(/Rekomendasi|Recommended/);
    const send = card.getByRole("button", { name: /Kirim jawaban|Send answer/ });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(card.getByRole("radio", { name: /Produksi/ }));
    fireEvent.click(send);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ selected: ["prod"], freeText: "" }));
  });

  it("multi-select uses checkboxes; a typed note can be sent alone; 'let Viper decide' sends a typed instruction", async () => {
    const onSubmit = vi.fn();
    const multi = { ...request, multiSelect: true };
    const { container } = mount(<AskUserCard request={multi} onSubmit={onSubmit} />);
    const card = within(container);
    fireEvent.click(card.getByRole("checkbox", { name: /Staging/ }));
    fireEvent.click(card.getByRole("checkbox", { name: /Produksi/ }));
    fireEvent.change(card.getByRole("textbox"), { target: { value: "jangan sentuh database" } });
    fireEvent.click(card.getByRole("button", { name: /Kirim jawaban|Send answer/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ selected: ["staging", "prod"], freeText: "jangan sentuh database" }));
    fireEvent.click(card.getByRole("button", { name: /Biarkan Viper memutuskan|Let Viper decide/ }));
    expect(onSubmit).toHaveBeenCalledTimes(1); // a successful send locks the card: never a second answer
  });

  it("'let Viper decide' sends a typed instruction; a failed send unlocks the card for another try", async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
    const { container } = mount(<AskUserCard request={request} onSubmit={onSubmit} />);
    const decide = within(container).getByRole("button", { name: /Biarkan Viper memutuskan|Let Viper decide/ });
    fireEvent.click(decide);
    await waitFor(() => expect((decide as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(decide);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ selected: [], freeText: expect.stringMatching(/putuskan sendiri|decide yourself/) });
  });

  it("an answered card is read-only and shows the answer", () => {
    const { container } = mount(<AskUserCard request={request} onSubmit={vi.fn()} answered={{ selected: ["staging"], freeText: "" }} />);
    const card = within(container);
    expect((card.getByRole("radio", { name: /Staging/ }) as HTMLInputElement).checked).toBe(true);
    expect((card.getByRole("radio", { name: /Staging/ }) as HTMLInputElement).disabled).toBe(true);
    expect(card.queryByRole("button", { name: /Kirim jawaban|Send answer/ })).toBeNull();
  });
});

describe("ask-user request helpers", () => {
  it("parse mirrors the engine rules and finds the request among content blocks", () => {
    expect(parseAskRequest({ kind: "viper_ask_user_v1", question: "x", options: [{ id: "a", label: "A" }] })).toBeUndefined();
    expect(parseAskRequest({ kind: "other", question: "x" })).toBeUndefined();
    expect(askRequestIn([{ type: "text" }, { type: "json", data: { kind: "viper_ask_user_v1", question: "Lanjut?" } }])?.question).toBe("Lanjut?");
  });
  it("answer payload: readable text plus the json the engine validates", () => {
    expect(answerPayload(request, { selected: ["staging"], freeText: " tanpa restart " })).toEqual({
      text: "Staging\nCatatan: tanpa restart", data: { kind: "ask_user_answer", selected: ["staging"], freeText: "tanpa restart" } });
  });
});
