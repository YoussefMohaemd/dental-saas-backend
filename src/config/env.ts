import 'dotenv/config';
import { z } from 'zod';

const DEV_ACCESS_TOKEN_SECRET = 'dev_access_token_secret_change_me_12345';
const DEV_REFRESH_TOKEN_SECRET = 'dev_refresh_token_secret_change_me_12345';

const parseBoolean = z.preprocess((value) => {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') {
      return true;
    }

    if (normalized === 'false') {
      return false;
    }
  }

  return value;
}, z.boolean());

const optionalString = z.preprocess((value) => {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}, z.string().optional());

const optionalNonNegativeInteger = z.preprocess((value) => {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value === 'number') {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return undefined;
    }

    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return value;
}, z.number().int().min(0).optional());

const buildTokenSecretSchema = (fallbackSecret: string) =>
  optionalString.default(fallbackSecret).pipe(z.string().min(32, 'Must be at least 32 characters'));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ALLOWED_ORIGIN: z.string().min(1).default('http://localhost:4200'),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/dental_saas_dev'),
  AUTH_ACCESS_TOKEN_SECRET: buildTokenSecretSchema(DEV_ACCESS_TOKEN_SECRET),
  AUTH_REFRESH_TOKEN_SECRET: buildTokenSecretSchema(DEV_REFRESH_TOKEN_SECRET),
  AUTH_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  AUTH_REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(300).max(2_592_000).default(604_800),
  AUTH_JWT_ISSUER: z.string().min(1).default('dental-saas-backend'),
  AUTH_JWT_AUDIENCE: z.string().min(1).default('dental-saas-client'),
  AUTH_REFRESH_COOKIE_NAME: z.string().min(1).default('refresh_token'),
  AUTH_REFRESH_COOKIE_DOMAIN: optionalString,
  AUTH_REFRESH_COOKIE_PATH: z.string().startsWith('/').default('/api/auth'),
  AUTH_REFRESH_COOKIE_SECURE: parseBoolean.default(false),
  AUTH_REFRESH_COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('lax'),
  AUTH_REFRESH_COOKIE_HTTP_ONLY: parseBoolean.default(true),
  TRUST_PROXY_HOPS: optionalNonNegativeInteger.default(0),
  AUTH_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
  AUTH_RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10_000).default(20),
  AUTH_RATE_LIMIT_MAX_ATTEMPTS_PER_IP: z.coerce.number().int().min(1).max(100_000).default(100),
  AUTH_RATE_LIMIT_MAX_ATTEMPTS_PER_ACCOUNT: z.coerce.number().int().min(1).max(10_000).optional(),
  AI_ASSISTANT_PROVIDER: z.enum(['mock', 'vllm', 'groq', 'gemini', 'cloudflare']).default('vllm'),
  AI_ASSISTANT_ALLOW_MOCK: parseBoolean.default(false),
  AI_ASSISTANT_MODEL: z.string().min(1).default('qwen/qwen3.8-27b'),
  AI_ASSISTANT_VLLM_BASE_URL: z.string().url().default('http://127.0.0.1:8000/v1'),
  AI_ASSISTANT_VLLM_API_KEY: optionalString,
  AI_ASSISTANT_GROQ_API_KEY: optionalString,
  AI_ASSISTANT_GROQ_BASE_URL: optionalString,
  AI_ASSISTANT_GROQ_MAX_COMPLETION_TOKENS: z.coerce.number().int().min(64).max(2000).default(450),
  AI_ASSISTANT_GEMINI_API_KEY: optionalString,
  AI_ASSISTANT_GEMINI_THINKING_BUDGET: z.coerce.number().int().min(0).max(8192).default(512),
  CLOUDFLARE_ACCOUNT_ID: optionalString,
  CLOUDFLARE_AI_API_TOKEN: optionalString,
  AI_ASSISTANT_GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash'),
  STT_PROVIDER: z.enum(['groq', 'gemini', 'deepgram', 'mock']).default('groq'),
  GROQ_STT_MODEL: z.string().min(1).default('whisper-large-v3'),
  DEEPGRAM_STT_API_KEY: optionalString,
  DEEPGRAM_STT_MODEL: z.string().min(1).default('nova-3'),
  STT_GEMINI_MODEL: optionalString.default('gemini-3.8-flash').pipe(z.string().min(1)),
  STT_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(120_000).default(15_000),
  STT_TOTAL_DEADLINE_MS: z.coerce.number().int().min(5_000).max(120_000).default(40_000),
  STT_MAX_ATTEMPTS_PER_PROVIDER: z.coerce.number().int().min(1).max(4).default(2),
  STT_ESCALATION_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.8),
  STT_RETRY_ON_LOW_QUALITY: parseBoolean.default(true),
  STT_NO_SPEECH_PROB_THRESHOLD: z.coerce.number().min(0).max(1).default(0.6),
  STT_LOW_LOGPROB_THRESHOLD: z.coerce.number().default(-1),
  STT_COMPRESSION_RATIO_THRESHOLD: z.coerce.number().positive().default(2.4),
  STT_ENTITY_CORRECTION: parseBoolean.default(false),
  STT_SEND_PATIENT_NAMES: parseBoolean.default(false),
  AI_ASSISTANT_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(15_000),
  AI_ASSISTANT_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(2000).default(1024),
  AI_ASSISTANT_MAX_ACTIONS_PER_MESSAGE: z.coerce.number().int().min(1).max(20).default(8),
  AI_ASSISTANT_MAX_PLANNING_ROUNDS: z.coerce.number().int().min(1).max(12).default(4),
  AI_ASSISTANT_MAX_INPUT_CHARS: z.coerce.number().int().min(256).max(32_000).default(4_000),
  AI_ASSISTANT_CONFIRMATION_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
  AI_ASSISTANT_CREATE_TOOLS_ENABLED: parseBoolean.default(true),
  AI_ASSISTANT_PLANNER_PROMPT_VERSION: z.string().min(1).default('v1'),
});

const refinedEnvSchema = envSchema.superRefine((value, context) => {
  if (value.NODE_ENV === 'production' && value.AUTH_REFRESH_COOKIE_SECURE !== true) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AUTH_REFRESH_COOKIE_SECURE'],
      message: 'Must be true in production',
    });
  }

  if (value.AUTH_REFRESH_COOKIE_SAME_SITE === 'none' && value.AUTH_REFRESH_COOKIE_SECURE !== true) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AUTH_REFRESH_COOKIE_SAME_SITE'],
      message: 'sameSite=none requires AUTH_REFRESH_COOKIE_SECURE=true',
    });
  }

  if (
    value.NODE_ENV === 'production' &&
    value.AUTH_ACCESS_TOKEN_SECRET === DEV_ACCESS_TOKEN_SECRET
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AUTH_ACCESS_TOKEN_SECRET'],
      message: 'Must be overridden in production',
    });
  }

  if (
    value.NODE_ENV === 'production' &&
    value.AUTH_REFRESH_TOKEN_SECRET === DEV_REFRESH_TOKEN_SECRET
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AUTH_REFRESH_TOKEN_SECRET'],
      message: 'Must be overridden in production',
    });
  }

  if (value.AI_ASSISTANT_PROVIDER === 'groq' && !value.AI_ASSISTANT_GROQ_API_KEY) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AI_ASSISTANT_GROQ_API_KEY'],
      message: 'Required when AI_ASSISTANT_PROVIDER=groq',
    });
  }

  if (value.AI_ASSISTANT_PROVIDER === 'gemini' && !value.AI_ASSISTANT_GEMINI_API_KEY) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AI_ASSISTANT_GEMINI_API_KEY'],
      message: 'Required when AI_ASSISTANT_PROVIDER=gemini',
    });
  }

  if (value.AI_ASSISTANT_PROVIDER === 'cloudflare' && !value.CLOUDFLARE_ACCOUNT_ID) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['CLOUDFLARE_ACCOUNT_ID'],
      message: 'Required when AI_ASSISTANT_PROVIDER=cloudflare',
    });
  }

  if (value.AI_ASSISTANT_PROVIDER === 'cloudflare' && !value.CLOUDFLARE_AI_API_TOKEN) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['CLOUDFLARE_AI_API_TOKEN'],
      message: 'Required when AI_ASSISTANT_PROVIDER=cloudflare',
    });
  }

  if (
    value.AI_ASSISTANT_PROVIDER === 'mock' &&
    value.NODE_ENV !== 'test' &&
    value.AI_ASSISTANT_ALLOW_MOCK !== true
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AI_ASSISTANT_PROVIDER'],
      message: 'AI_ASSISTANT_PROVIDER=mock requires AI_ASSISTANT_ALLOW_MOCK=true outside test',
    });
  }

  if (
    value.STT_GEMINI_MODEL === 'gemini-2.5-flash' ||
    value.STT_GEMINI_MODEL === 'models/gemini-2.5-flash'
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['STT_GEMINI_MODEL'],
      message: 'gemini-2.5-flash is deprecated; use gemini-3.8-flash',
    });
  }

  if (value.STT_PROVIDER === 'deepgram' && !value.DEEPGRAM_STT_API_KEY) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DEEPGRAM_STT_API_KEY'],
      message: 'Required when STT_PROVIDER=deepgram',
    });
  }
});

const parsedEnv = refinedEnvSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const issues = parsedEnv.error.issues
    .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('; ');

  throw new Error(`Invalid environment configuration: ${issues}`);
}

export const env = {
  ...parsedEnv.data,
  AUTH_RATE_LIMIT_MAX_ATTEMPTS_PER_ACCOUNT:
    parsedEnv.data.AUTH_RATE_LIMIT_MAX_ATTEMPTS_PER_ACCOUNT ??
    parsedEnv.data.AUTH_RATE_LIMIT_MAX_ATTEMPTS,
};
