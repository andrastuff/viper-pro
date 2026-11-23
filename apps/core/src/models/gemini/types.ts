export interface GeminiModelConfig {
  readonly provider: "gemini";
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly maxRetries: number;
}
