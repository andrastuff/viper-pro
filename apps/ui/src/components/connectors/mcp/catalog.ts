import { siAtlassian, siCloudflare, siFigma, siGithub, siHuggingface, siLinear, siNotion, siPaypal, siSentry, siStripe, siSupabase, siVercel,
  type SimpleIcon } from "simple-icons";

/**
 * Remote MCP servers that connect in one click (name + URL known, standard MCP OAuth with dynamic client registration,
 * or no login). Each URL was checked on 2026-12-02: it answers 401 with OAuth metadata (or 200 without login).
 * `ownClient`: the provider has no dynamic registration, so the owner registers an OAuth app once (GitHub).
 */
export interface McpCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly description: string;
  readonly icon?: SimpleIcon;
  readonly ownClient?: { readonly createUrl: string; readonly note: string };
}

export const MCP_CATALOG: readonly McpCatalogEntry[] = [
  { id: "cloudflare", name: "Cloudflare", url: "https://mcp.cloudflare.com/mcp", description: "Workers, DNS, KV, R2, dan observability", icon: siCloudflare },
  { id: "github", name: "GitHub", url: "https://api.githubcopilot.com/mcp/", description: "Repo, issue, pull request, dan Actions", icon: siGithub,
    ownClient: { createUrl: "https://github.com/settings/applications/new", note: "GitHub belum mendukung pendaftaran klien otomatis: buat OAuth App sekali, lalu isi Client ID dan secret-nya." } },
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", description: "Halaman, database, dan pencarian workspace", icon: siNotion },
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", description: "Issue, proyek, dan siklus tim", icon: siLinear },
  { id: "atlassian", name: "Atlassian", url: "https://mcp.atlassian.com/v1/mcp", description: "Jira dan Confluence", icon: siAtlassian },
  { id: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", description: "Error, issue, dan performa aplikasi", icon: siSentry },
  { id: "vercel", name: "Vercel", url: "https://mcp.vercel.com", description: "Deployment, proyek, dan log", icon: siVercel },
  { id: "supabase", name: "Supabase", url: "https://mcp.supabase.com/mcp", description: "Database, tabel, dan proyek Supabase", icon: siSupabase },
  { id: "stripe", name: "Stripe", url: "https://mcp.stripe.com", description: "Pelanggan, pembayaran, dan langganan", icon: siStripe },
  { id: "figma", name: "Figma", url: "https://mcp.figma.com/mcp", description: "Desain, komponen, dan variabel", icon: siFigma },
  { id: "canva", name: "Canva", url: "https://mcp.canva.com/mcp", description: "Desain dan aset Canva" },
  { id: "paypal", name: "PayPal", url: "https://mcp.paypal.com/mcp", description: "Transaksi, invoice, dan pembayaran", icon: siPaypal },
  { id: "huggingface", name: "Hugging Face", url: "https://huggingface.co/mcp", description: "Model, dataset, dan Spaces (tanpa login)", icon: siHuggingface },
];

/** Same server regardless of case, trailing slash or default port. */
export function sameServer(a: string, b: string): boolean {
  const norm = (value: string) => {
    try { const url = new URL(value); return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, "")}`; } catch { return value; }
  };
  return norm(a) === norm(b);
}
