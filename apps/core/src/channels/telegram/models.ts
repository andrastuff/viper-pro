import type { InlineButton, TelegramCallback, TelegramPort } from "./api.js";

export interface ModelChoice { readonly provider: string; readonly model: string }
const EFFORT_LABELS = { low: "Cepat", medium: "Seimbang", high: "Mendalam" } as const;
export type ModelEffort = keyof typeof EFFORT_LABELS;
export interface ModelCatalogView {
  readonly current: ModelChoice & { readonly effort?: string };
  readonly providers: readonly { readonly id: string; readonly name: string; readonly enabled: boolean;
    readonly models: readonly { readonly id: string; readonly name: string }[] }[];
}
/** Talks to the same per-account model preference the Web UI uses (GET/POST /api/v1/models). */
export interface ModelsPort {
  catalog(signal: AbortSignal): Promise<ModelCatalogView>;
  select(choice: ModelChoice | { readonly effort: ModelEffort }, signal: AbortSignal): Promise<{ readonly ok: boolean; readonly message?: string }>;
  currentEffort?(signal: AbortSignal): Promise<ModelEffort | undefined>;
}

const PAGE = 20; // DashScope alone serves ~68 chat models: page them instead of truncating the list.
const PROVIDER = /^mdp:(\d{1,3})$/;
const NAV = /^mdn:(\d{1,3}):(\d{1,3})$/;
const MODEL = /^mdm:(\d{1,3})$/;
const EFFORT = /^mde:(low|medium|high)$/;
export const isModelCallback = (data?: string) => PROVIDER.test(data ?? "") || NAV.test(data ?? "") || MODEL.test(data ?? "") || EFFORT.test(data ?? "");
type View = ModelCatalogView["providers"][number];
interface Listing { readonly providers: readonly View[]; readonly current: ModelCatalogView["current"]; models: readonly ModelChoice[] }

/**
 * `/model`: provider buttons first, then that provider's models page by page, so a long list is never cut off.
 * The choice applies to the next run, in Web and Telegram alike.
 */
export class TelegramModels {
  private readonly listed = new Map<number, Listing>();
  private readonly effortMenus = new Map<number, number>();
  constructor(private readonly api: TelegramPort, private readonly models: ModelsPort | undefined, private readonly signal: () => AbortSignal) {}

  async show(chatId: number) {
    if (!this.models) return this.api.send(chatId, "Ganti model belum didukung pada koneksi ini. Gunakan Pengaturan Web.");
    const catalog = await this.models.catalog(this.signal()).catch(() => undefined);
    if (!catalog) return this.api.send(chatId, "⚠️ Daftar model belum dapat dibaca. Coba lagi sebentar lagi.");
    // ChatGPT Bridge starts runs with a signed-in browser session. The bot uses an account API token.
    const providers = catalog.providers.filter(provider => provider.id !== "chatgpt" && provider.enabled && provider.models.length);
    this.listed.set(chatId, { providers, current: catalog.current, models: [] });
    if (!providers.length) return this.api.send(chatId, "Belum ada provider model yang aktif. Atur API key di Pengaturan Web.");
    const buttons = providers.map((provider, index): InlineButton[] => [{
      text: `${provider.id === catalog.current.provider ? "✅ " : ""}${provider.name} (${provider.models.length})`.slice(0, 60), callback_data: `mdp:${index}` }]);
    const active = this.activeName(catalog.providers, catalog.current);
    const label = catalog.current.provider === "chatgpt" ? `${active} (khusus sesi Web)` : active;
    await this.api.send(chatId, `🤖 Model aktif: ${label}\nPilih provider:`, buttons);
  }

  async choose(query: TelegramCallback, chatId: number) {
    const data = query.data ?? "", listing = this.listed.get(chatId);
    const effort = EFFORT.exec(data)?.[1] as ModelEffort | undefined;
    if (effort) return this.pickEffort(query, chatId, effort);
    if (!listing || !this.models) return this.api.answer(query.id, "Daftar kedaluwarsa. Ketik /model lagi.");
    const provider = PROVIDER.exec(data), nav = NAV.exec(data), chosen = MODEL.exec(data);
    if (provider) return this.provider(query, chatId, listing, Number(provider[1]));
    if (nav) return this.page(query, chatId, listing, Number(nav[1]), Number(nav[2]));
    if (chosen) return this.pick(query, chatId, listing, Number(chosen[1]));
    return this.api.answer(query.id, "Daftar kedaluwarsa. Ketik /model lagi.");
  }

  async showEffort(chatId: number) {
    if (!this.models) return this.api.send(chatId, "Ganti mode belum didukung pada koneksi ini. Gunakan Pengaturan Web.");
    const catalog = await this.models.catalog(this.signal()).catch(() => undefined);
    if (!catalog) return this.api.send(chatId, "Mode aktif belum dapat dibaca. Coba lagi sebentar lagi.");
    const rows = (Object.keys(EFFORT_LABELS) as ModelEffort[]).map(effort => [{
      text: `${catalog.current.effort === effort ? "✓ " : ""}${EFFORT_LABELS[effort]}`, callback_data: `mde:${effort}`,
    }]);
    const message = await this.api.send(chatId, "Pilih mode berpikir untuk tugas berikutnya.", rows);
    this.effortMenus.set(chatId, message.message_id);
  }

  private async pickEffort(query: TelegramCallback, chatId: number, effort: ModelEffort) {
    const id = this.effortMenus.get(chatId);
    if (!this.models || id === undefined || id !== query.message?.message_id) {
      return this.api.answer(query.id, "Menu kedaluwarsa. Ketik /mode lagi.");
    }
    this.effortMenus.delete(chatId);
    const result = await this.models.select({ effort }, this.signal()).catch(() => ({ ok: false, message: "Gagal menghubungi Viper." }));
    if (!result.ok) {
      if (!this.effortMenus.has(chatId)) this.effortMenus.set(chatId, id);
      return this.api.answer(query.id, (result.message ?? "Mode tidak dapat dipilih.").slice(0, 190));
    }
    await this.api.answer(query.id, `Mode ${EFFORT_LABELS[effort]} disimpan.`);
    await this.api.edit(chatId, id, `✓ Mode ${EFFORT_LABELS[effort]} disimpan untuk tugas berikutnya.`, []);
  }

  private async pick(query: TelegramCallback, chatId: number, listing: Listing, index: number) {
    const choice = listing.models[index];
    if (!choice || !this.models) return this.api.answer(query.id, "Daftar kedaluwarsa. Ketik /model lagi.");
    const result = await this.models.select(choice, this.signal()).catch(() => ({ ok: false, message: "Gagal menghubungi Viper." }));
    if (!result.ok) return this.api.answer(query.id, (result.message ?? "Model tidak dapat dipilih.").slice(0, 190));
    await this.api.answer(query.id, "Model diganti.");
    await this.api.send(chatId, `✅ Model diganti ke ${choice.model}. Berlaku mulai tugas berikutnya.`);
  }

  private async provider(query: TelegramCallback, chatId: number, listing: Listing, index: number) {
    const provider = listing.providers[index];
    if (!provider) return this.api.answer(query.id, "Daftar kedaluwarsa. Ketik /model lagi.");
    listing.models = provider.models.map(model => ({ provider: provider.id, model: model.id }));
    await this.api.answer(query.id, provider.name);
    await this.page(query, query.message?.chat.id ?? chatId, listing, index, 0);
  }

  private async page(query: TelegramCallback, chatId: number, listing: Listing, providerIndex: number, page: number) {
    const provider = listing.providers[providerIndex];
    if (!provider) return this.api.answer(query.id, "Daftar kedaluwarsa. Ketik /model lagi.");
    const total = Math.ceil(listing.models.length / PAGE), start = page * PAGE;
    if (page >= total) return this.api.answer(query.id, "Halaman terakhir.");
    const names = new Map(provider.models.map(model => [model.id, model.name]));
    const rows = listing.models.slice(start, start + PAGE).map((choice, i): InlineButton[] => [{
      text: `${choice.provider === listing.current.provider && choice.model === listing.current.model ? "✅ " : ""}${names.get(choice.model) ?? choice.model}`.slice(0, 60),
      callback_data: `mdm:${start + i}` }]);
    if (total > 1) {
      const nav: InlineButton[] = [];
      if (page > 0) nav.push({ text: "‹ Sebelumnya", callback_data: `mdn:${providerIndex}:${page - 1}` });
      if (page < total - 1) nav.push({ text: "Berikutnya ›", callback_data: `mdn:${providerIndex}:${page + 1}` });
      rows.push(nav);
    }
    const range = total > 1 ? ` (${start + 1}–${Math.min(start + PAGE, listing.models.length)} dari ${listing.models.length})` : "";
    if (page > 0) await this.api.answer(query.id, `Halaman ${page + 1}/${total}`);
    await this.api.send(chatId, `${provider.name}${range}: pilih model (berlaku juga di Web):`, rows);
  }

  private activeName(providers: readonly View[], now: ModelCatalogView["current"]) {
    return providers.find(provider => provider.id === now.provider)?.models.find(model => model.id === now.model)?.name ?? now.model;
  }
}
