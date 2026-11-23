import type { ChatError, PendingApproval, ToolActivity } from "./types";

export interface MockScript {
  readonly tools: readonly Omit<ToolActivity, "status">[];
  readonly toolOutcome?: ToolActivity["status"];
  readonly answer: string;
}

export type MockScenario =
  | { readonly kind: "answer"; readonly script: MockScript }
  | { readonly kind: "approval"; readonly lead: MockScript; readonly approval: Omit<PendingApproval, "approvalId">;
      readonly onAccept: MockScript; readonly onReject: MockScript }
  | { readonly kind: "input"; readonly question: string; readonly then: MockScript }
  | { readonly kind: "error"; readonly error: ChatError };

const profileTool = { id: "t-profile", name: "hris_employees_get_profile", title: "Profil Karyawan" };
const scheduleTool = { id: "t-schedule", name: "hris_attendance_create_schedule", title: "Buat Jadwal Shift" };
const capabilityTool = { id: "t-caps", name: "viper_core_get_capabilities", title: "Inspeksi Kemampuan Viper" };
const analyticsTool = { id: "t-analytics", name: "viper_analytics_evaluate", title: "Analisis Alur Kerja" };
const embedTool = { id: "t-embed", name: "viper_embed_inspect_config", title: "Panduan Integrasi SDK" };

const PROFILE_ANSWER = [
  "**Ardi Mahendra** (D-0005) lahir di Sinar Seputih pada **25 Januari 1991**, usia 35 tahun.",
  "",
  "| Data | Nilai |",
  "| --- | --- |",
  "| Tanggal bergabung | 8 November 2023 |",
  "| Masa kerja | 3 tahun 0 bulan |",
  "| Status | Aktif |",
].join("\n");

const CAPABILITIES_ANSWER = [
  "Saya adalah **Viper Agent**, platform AI otonom berbasis arsitektur **MCP (Model Context Protocol)** yang dirancang untuk integrasi sistem dan otomatisasi tugas tingkat lanjut.",
  "",
  "| Fitur & Kapabilitas | Deskripsi Operasional |",
  "| --- | --- |",
  "| **Eksekusi Tools & MCP** | Menghubungkan agen langsung ke server tools/MCP untuk membaca dan mengeksekusi aksi. |",
  "| **Human-in-the-Loop** | Aksi mutatif (seperti modifikasi data/jadwal) dilindungi oleh gerbang persetujuan (*approval card*). |",
  "| **Klarifikasi Ambigu** | Mampu mengajukan pertanyaan klarifikasi jika perintah membutuhkan parameter lanjutan. |",
  "| **Multi-Platform Embed** | Siap disematkan ke panel samping web dengan loader ringan (<5KB) atau antarmuka chat penuh. |",
].join("\n");

const ANALYTICS_ANSWER = [
  "Berikut adalah analisis alur kerja sistem dan ringkasan efisiensi operasional:",
  "",
  "1. **Automasi Pipeline**: Loop agen otonom mampu memangkas waktu penyelesaian tugas rutin hingga 75%.",
  "2. **Persetujuan Interaktif**: Memastikan keamanan dan validasi tata kelola (*governance*) pada aksi berdampak besar.",
  "3. **Audit Trail Deterministik**: Seluruh riwayat pemanggilan tool dan respons model tersimpan secara terstruktur.",
].join("\n");

const INTEGRATION_ANSWER = [
  "Untuk menyematkan **Ask Viper** ke dalam situs atau aplikasi Anda, pasang skrip loader berikut:",
  "",
  "```html",
  '<script src="https://your-domain.com/embed/v1.js" data-viper-endpoint="https://your-domain.com/embed" async></script>',
  "```",
  "",
  "Gunakan atribut `data-viper-toggle` pada tombol antarmuka host Anda untuk membuka dan menutup panel secara instan.",
].join("\n");

const LONG_ANSWER = Array.from({ length: 12 }, (_, i) =>
  `${i + 1}. Karyawan ${i + 1} hadir 5 dari 5 hari kerja, tidak ada keterlambatan tercatat.`).join("\n");

const SCENARIOS: readonly { readonly match: (text: string) => boolean; readonly scenario: MockScenario }[] = [
  { match: (t) => t.includes("error"), scenario: { kind: "error", error: { kind: "provider", message: "Layanan AI sedang sibuk. Coba lagi sebentar." } } },
  {
    match: (t) => t.includes("buat jadwal") || t.includes("jadwalkan") || t.includes("approval") || t.includes("persetujuan"),
    scenario: {
      kind: "approval",
      lead: { tools: [], answer: "Saya akan menjalankan tindakan ini setelah Anda memberikan persetujuan." },
      approval: {
        toolName: scheduleTool.name, toolTitle: scheduleTool.title, expiresAt: null,
        summary: "Buat jadwal Shift Pagi untuk Agus Setiawan pada 25 November 2026.",
        arguments: { employee: "Agus Setiawan", shift_type: "Shift Pagi", date: "2026-11-25" },
      },
      onAccept: { tools: [scheduleTool], answer: "Jadwal **Shift Pagi** untuk Agus Setiawan pada 25 November 2026 sudah dibuat." },
      onReject: { tools: [], answer: "Baik, tindakan dibatalkan karena Anda menolak persetujuan." },
    },
  },
  {
    match: (t) => t.includes("ulang tahun ardi"),
    scenario: {
      kind: "input",
      question: "Ada beberapa karyawan bernama Ardi: Ardi Mahendra (D-0005), Ardik Susilo, Ardinas Bagus Prasetyo. Yang mana?",
      then: { tools: [profileTool], answer: "Ardi Mahendra berulang tahun pada **25 Januari**." },
    },
  },
  {
    match: (t) => t.includes("kemampuan") || t.includes("capabilities") || t.includes("fitur") || t.includes("bisa apa") || t.includes("apa saja"),
    scenario: { kind: "answer", script: { tools: [capabilityTool], answer: CAPABILITIES_ANSWER } },
  },
  {
    match: (t) => t.includes("analisis") || t.includes("riset") || t.includes("rekomendasi"),
    scenario: { kind: "answer", script: { tools: [analyticsTool], answer: ANALYTICS_ANSWER } },
  },
  {
    match: (t) => t.includes("integrasi") || t.includes("embed") || t.includes("widget") || t.includes("pasang"),
    scenario: { kind: "answer", script: { tools: [embedTool], answer: INTEGRATION_ANSWER } },
  },
  { match: (t) => t.includes("kosong"), scenario: { kind: "answer", script: { tools: [profileTool], answer: "Tidak ada data yang cocok dengan kriteria tersebut." } } },
  { match: (t) => t.includes("panjang"), scenario: { kind: "answer", script: { tools: [profileTool], answer: LONG_ANSWER } } },
  { match: (t) => t.includes("ardi") || t.includes("profil"), scenario: { kind: "answer", script: { tools: [profileTool], answer: PROFILE_ANSWER } } },
];

export function pickScenario(text: string): MockScenario {
  const lower = text.toLowerCase();
  return SCENARIOS.find((entry) => entry.match(lower))?.scenario ?? {
    kind: "answer",
    script: { tools: [capabilityTool], answer: CAPABILITIES_ANSWER },
  };
}
