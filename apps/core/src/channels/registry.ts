/**
 * Singleton ChannelRegistry — pre-registers adapters for each built-in channel.
 *
 * Usage at startup:
 *   import { sharedChannelRegistry } from "./channels/registry.js";
 *   sharedChannelRegistry.register(new WhatsAppChannelAdapter());
 *   sharedChannelRegistry.register(new TelegramChannelAdapter({ connections, supervisor }));
 *   sharedChannelRegistry.register(new EmailChannelAdapter({ emails }));
 *
 * Runtime health check:
 *   const health = await sharedChannelRegistry.healthAll();
 */
export { ChannelRegistry } from "./adapter.js";
import { ChannelRegistry } from "./adapter.js";

/** Shared singleton registry. Populated at application startup in host.ts / start.ts. */
export const sharedChannelRegistry = new ChannelRegistry();
