import type { Metadata } from "next";
import { SettingsPage } from "@/components/settings/SettingsPage";

export const metadata: Metadata = { title: "Pengaturan · Viper Pro" };

export default function Settings() {
  return <SettingsPage />;
}
