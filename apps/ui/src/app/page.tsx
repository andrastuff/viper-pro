import type { Metadata } from "next";
import { Landing } from "@/components/landing/Landing";

export const metadata: Metadata = {
  title: "Viper Pro",
  description: "Platform agen AI otonom untuk workspace, otomasi mandiri, dan eksekusi tugas cerdas.",
};

export default function LandingPage() {
  return <Landing />;
}
