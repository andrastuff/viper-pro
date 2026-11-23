import type { Metadata } from "next";
import { SetupWizard } from "@/components/auth/SetupWizard";

export const metadata: Metadata = { title: "Setup · Viper Pro" };

export default function SetupPage() {
  return <SetupWizard />;
}
