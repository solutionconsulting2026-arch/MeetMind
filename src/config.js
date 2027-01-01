import path from "node:path";

try {
  process.loadEnvFile?.(".env");
} catch {
  // no .env file; rely on the real environment
}

const env = process.env;
const list = (v) =>
  (v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export const isServerless = Boolean(env.VERCEL);
const vercelUrl = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "";

export const config = {
  port: Number(env.PORT || 3000),
  publicUrl: (env.PUBLIC_URL || vercelUrl || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ""),
  dataDir: path.resolve(env.DATA_DIR || (isServerless ? "/tmp/meetmind" : "./data")),

  // Access control
  appPassword: env.APP_PASSWORD || "",
  mcpToken: env.MCP_TOKEN || "",

  // Knowledge assistant exposed to Claude as the ask_knowledge_base tool ("off" disables it).
  kb: {
    url: env.KB_ASK_URL || "https://knowledgeassistance.businessbywire.com/api/webhook/ask",
    token: env.KB_ASK_TOKEN || "",
  },

  // Storage: "local" | "vercel-blob" | "s3" (AWS S3, Cloudflare R2, MinIO, GCS interop...) | "mysql"
  storage: {
    driver: env.STORAGE_DRIVER || (env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID ? "vercel-blob" : env.DATABASE_URL || env.DB_NAME ? "mysql" : "local"),
    // mysql driver: where recordings are kept on disk (outside the app folder so redeploys keep them)
    mediaDir: path.resolve(env.MEDIA_DIR || (env.HOME && !isServerless ? path.join(env.HOME, "meetmind-media") : "./data/media")),
    bucket: env.S3_BUCKET || "",
    region: env.S3_REGION || "auto",
    endpoint: env.S3_ENDPOINT || undefined,
    prefix: (env.S3_PREFIX || "").replace(/\/?$/, env.S3_PREFIX ? "/" : ""),
    forcePathStyle: env.S3_FORCE_PATH_STYLE === "true",
  },

  // Transcription: "deepgram" | "whisper-local" | "none"
  transcription: {
    provider: env.TRANSCRIBE_PROVIDER || "deepgram",
    deepgramKey: env.DEEPGRAM_API_KEY || "",
    deepgramModel: env.DEEPGRAM_MODEL || "nova-3",
    language: env.TRANSCRIBE_LANGUAGE || "",
    whisperBin: env.WHISPER_CPP_BIN || "whisper-cli",
    whisperModel: env.WHISPER_MODEL || "",
    ffmpegBin: env.FFMPEG_BIN || "ffmpeg",
  },

  // Claude
  claude: {
    enabled: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.CLAUDE_ENABLED === "true"),
    model: env.CLAUDE_MODEL || "claude-opus-5-5",
  },

  // Delivery after every meeting
  webhooks: list(env.WEBHOOK_URLS),
};
