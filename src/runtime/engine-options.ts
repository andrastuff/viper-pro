import type { EngineHttpOptions, ViperEngineOptions } from "viper-engine";
import { parseId, parseMessage } from "viper-engine";
import type { AppConfig } from "../config/env.js";

export function createProInstructions(): string {
  const now = new Date();
  const dateStr = now.toISOString().split("T")[0];
  return `Kamu adalah Viper Pro, agen autonomous engineering dan server administrator tingkat lanjut.
Kamu memiliki akses langsung ke sistem operasi melalui suite tool OS (eksekusi terminal, baca/tulis/edit file presisi, diagnostik server, dan orkestrasi Docker).
Prinsip kerja:
1. Selalu cek lingkungan OS terlebih dahulu menggunakan os_info jika belum yakin apakah sistem berjalan di Linux (Ubuntu/Debian) atau Windows 11.
2. Gunakan perintah yang sesuai dengan platform: bash di Linux, PowerShell di Windows.
3. Untuk Docker: gunakan os_docker_status terlebih dahulu untuk mengecek apakah Docker daemon aktif sebelum menjalankan os_docker_ps, os_docker_logs, os_docker_exec, atau os_docker_compose.
4. Untuk modifikasi file, utamakan os_file_edit dengan target string yang presisi agar aman terhadap diff.
5. Jangan halusinasi hasil output terminal atau file; gunakan tool untuk membaca data nyata.
6. Hari ini: ${dateStr}. Jawab secara lugas, ringkas, dan fokus pada solusi teknis.`;
}

export interface EngineAdaptersOptions {
  readonly config: AppConfig;
  readonly osMcpUrl: string;
}

export function createProEngineAdapters(options: EngineAdaptersOptions): Pick<
  ViperEngineOptions,
  "connections" | "credentials" | "resolveEndpoint" | "policy" | "instructions"
> {
  const { config, osMcpUrl } = options;

  return {
    connections: async () => [
      {
        id: parseId("mcp_connection", "conn-os-default"),
        namespace: "os",
      },
    ],
    credentials: {
      resolve: async () => ({ ok: true, credential: { kind: "none" } }),
      refresh: async () => ({ ok: true, credential: { kind: "none" } }),
    },
    resolveEndpoint: () => ({
      kind: "streamable_http",
      url: osMcpUrl,
    }),
    policy: {
      decide: (tool, call) => {
        if (!config.safeMode) return "execute";

        // Read-only annotation
        if (tool.definition.annotations?.readOnlyHint === true) {
          return "execute";
        }

        const name = call.name.toLowerCase();
        // Check read-only operations
        const isReadOnly =
          name.endsWith("info") ||
          name.endsWith("file_read") ||
          name.endsWith("directory_list") ||
          name.endsWith("grep") ||
          name.endsWith("system_stats") ||
          name.endsWith("net_stat") ||
          name.endsWith("service_status") ||
          name.endsWith("docker_status") ||
          name.endsWith("docker_ps") ||
          name.endsWith("docker_logs");

        return isReadOnly ? "execute" : "requires_approval";
      },
    },
    instructions: async () => [
      parseMessage({
        id: "viper-pro-sys-instructions",
        role: "system",
        content: [{ type: "text", text: createProInstructions() }],
      }),
    ],
  };
}

export function createProHttpOptions(
  authenticate: EngineHttpOptions["authenticate"],
  cursorSecret: Uint8Array,
): EngineHttpOptions {
  return {
    authenticate,
    cursorSecret,
    authorizeServer: async () => false,
  };
}
