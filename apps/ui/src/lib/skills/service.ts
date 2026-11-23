import { readBrowserToken } from "@/lib/auth/session";
import { createViperClient } from "@/lib/viper/client";

export function browserSkills() {
  const token = readBrowserToken();
  const api = createViperClient({
    baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api",
    getToken: () => token,
  });
  return api.skills;
}
