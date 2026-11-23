import type { Metadata } from "next";
import { Landing } from "@/components/landing/Landing";

export const metadata: Metadata = {
  title: "Ask Viper",
  description: "Asisten Duluin untuk data karyawan, kehadiran, dan jadwal shift. Aksi yang mengubah data selalu menunggu persetujuan Anda.",
};

export default function LandingPage() {
  return <Landing />;
}
