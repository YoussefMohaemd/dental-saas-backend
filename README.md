# dental-saas-backend

Production-oriented Node.js (LTS) + TypeScript + Express backend scaffold.

## Scripts

- `npm run dev` - start in watch mode with `tsx`
- `npm run lint` - run ESLint
- `npm run typecheck` - run TypeScript type checks
- `npm run test` - run Vitest test suite (includes Supertest API integration checks)
- `npm run build` - compile to `dist/`
- `npm run start` - build then run compiled server
- `npm run seed:dev` - seed local development data from backend `seed-data` JSON files (non-production)

## Environment

Copy `.env.example` to `.env` and adjust values as needed.

- `NODE_ENV` (`development` | `test` | `production`)
- `PORT` (default `3000`)
- `LOG_LEVEL` (`fatal` | `error` | `warn` | `info` | `debug` | `trace` | `silent`)
- `CORS_ALLOWED_ORIGIN` allowed frontend origin for credentialed browser API calls (default `http://localhost:4200`)
- `AUTH_ACCESS_TOKEN_SECRET` / `AUTH_REFRESH_TOKEN_SECRET` (min 32 chars; safe development defaults are used when omitted, but production must override)
- `AUTH_ACCESS_TOKEN_TTL_SECONDS` (default `900`, max `3600`)
- `AUTH_REFRESH_TOKEN_TTL_SECONDS` (default `604800`)
- `AUTH_JWT_ISSUER` / `AUTH_JWT_AUDIENCE`
- `AUTH_REFRESH_COOKIE_NAME`
- `AUTH_REFRESH_COOKIE_DOMAIN` (optional)
- `AUTH_REFRESH_COOKIE_PATH` (default `/api/auth`)
- `AUTH_REFRESH_COOKIE_SECURE` (`true` required in production)
- `AUTH_REFRESH_COOKIE_SAME_SITE` (`strict` | `lax` | `none`; `none` requires secure cookie)
- `AUTH_REFRESH_COOKIE_HTTP_ONLY` (default `true`)
- `TRUST_PROXY_HOPS` number of trusted proxy hops for Express `req.ip` resolution (default `0`; configure in production behind reverse proxies)
- `AUTH_RATE_LIMIT_WINDOW_SECONDS` login rate-limit window length in seconds (default `900`)
- `AUTH_RATE_LIMIT_MAX_ATTEMPTS_PER_IP` maximum login attempts allowed per IP in each window (default `100`)
- `AUTH_RATE_LIMIT_MAX_ATTEMPTS_PER_ACCOUNT` maximum login attempts allowed per tenant/email account key in each window (default falls back to `AUTH_RATE_LIMIT_MAX_ATTEMPTS`, then `20`)
- `AUTH_RATE_LIMIT_MAX_ATTEMPTS` backward-compatible fallback for per-account attempts when `AUTH_RATE_LIMIT_MAX_ATTEMPTS_PER_ACCOUNT` is not set
- `MONGODB_URI` MongoDB connection URI used by app startup and seed script
- `AI_ASSISTANT_PROVIDER` (`mock` | `vllm` | `groq` | `gemini` | `cloudflare`, default `vllm`)
- `AI_ASSISTANT_ALLOW_MOCK` (`true` | `false`, default `false`; required as `true` to run `mock` outside `NODE_ENV=test`)
- `AI_ASSISTANT_MODEL` (default `qwen/qwen3.8-27b`)
- `AI_ASSISTANT_VLLM_BASE_URL` internal OpenAI-compatible vLLM endpoint (default `http://127.0.0.1:8000/v1`)
- `AI_ASSISTANT_VLLM_API_KEY` optional internal service token for vLLM gateway
- `AI_ASSISTANT_GROQ_API_KEY` required when `AI_ASSISTANT_PROVIDER=groq`
- `AI_ASSISTANT_GROQ_BASE_URL` optional Groq API base URL override
- `AI_ASSISTANT_GROQ_MAX_COMPLETION_TOKENS` max completion tokens for Groq (default `450`)
- `AI_ASSISTANT_GEMINI_API_KEY` required when `AI_ASSISTANT_PROVIDER=gemini`
- `CLOUDFLARE_ACCOUNT_ID` required when `AI_ASSISTANT_PROVIDER=cloudflare`
- `CLOUDFLARE_AI_API_TOKEN` required when `AI_ASSISTANT_PROVIDER=cloudflare`
- `AI_ASSISTANT_TIMEOUT_MS` provider request timeout (default `15000`)
- `AI_ASSISTANT_MAX_OUTPUT_TOKENS` max output tokens for assistant responses across providers (default `450`)
- `AI_ASSISTANT_MAX_ACTIONS_PER_MESSAGE`
- `AI_ASSISTANT_MAX_PLANNING_ROUNDS`
- `AI_ASSISTANT_MAX_INPUT_CHARS`
- `AI_ASSISTANT_CONFIRMATION_TTL_SECONDS`
- `AI_ASSISTANT_PLANNER_PROMPT_VERSION`
- `STT_PROVIDER` (`groq` | `gemini` | `deepgram` | `mock`, default `groq`)
- `GROQ_STT_MODEL` (default `whisper-large-v3`)
- `DEEPGRAM_STT_API_KEY` required when `STT_PROVIDER=deepgram`
- `DEEPGRAM_STT_MODEL` (default `nova-3`)
- `STT_GEMINI_MODEL` (default `gemini-3.8-flash`)
- `STT_TIMEOUT_MS` single provider timeout in ms (default `15000`)
- `STT_TOTAL_DEADLINE_MS` total request deadline across retries/fallback in ms (default `40000`)
- `STT_MAX_ATTEMPTS_PER_PROVIDER` retry attempts per provider for transient failures (default `2`)

## Included baseline

- Strict TypeScript config (`tsconfig.json` + build config)
- ESLint flat config + Prettier
- Zod-based environment validation
- Pino + pino-http structured logging
- Express middleware baseline with 404 and centralized error handling
- Modular-monolith baseline (`src/modules` + `src/shared`)
- Health endpoint at `GET /api/health`
- Auth foundation endpoints:
  - `POST /api/auth/login`
  - `POST /api/auth/refresh`
  - `POST /api/auth/logout`
  - `GET /api/auth/me` (protected)
  - Auth responses (`login`/`refresh`/`me`) now include `user.capabilities`,
    a server-derived permission list for role-based frontend UX.
  - `POST /api/auth/sessions/revoke` (protected, requires `auth.sessions.revoke` capability)
  - No public registration endpoint is exposed
- Assistant foundation endpoints (protected, under `/api/v1`):
  - `GET /api/v1/assistant/suggestions`
  - `POST /api/v1/assistant/conversations`
  - `GET /api/v1/assistant/conversations/:id`
  - `POST /api/v1/assistant/conversations/:id/messages`
  - `POST /api/v1/assistant/actions/:id/confirm`
  - Admin review endpoints (also aliased under `/api/v1/ai/**`):
    - `GET /api/v1/assistant/admin/conversations` and `GET /api/v1/assistant/admin/conversations/:id` (requires `assistant.conversations.review`)
    - `POST /api/v1/assistant/admin/reviews`, `GET /api/v1/assistant/admin/reviews`, `GET /api/v1/assistant/admin/approved-answers` (requires `assistant.conversations.review`)
    - `GET /api/v1/assistant/admin/audit-events` (requires `assistant.conversations.review`)
    - `GET/PUT /api/v1/assistant/admin/catalog/company-profile`
    - `GET/POST/PUT/DELETE /api/v1/assistant/admin/catalog/services` (catalog endpoints require `assistant.catalog.manage`)
- User/role provisioning endpoints under `/api/v1`:
  - `GET /api/v1/users` (protected)
  - `GET /api/v1/users/:userId` (protected)
  - `POST /api/v1/users` (protected, requires `users.manage` capability)
  - `PATCH /api/v1/users/:userId/role-status` (protected, requires `users.manage` capability)
  - `POST /api/v1/users/:userId/deactivate` (protected, requires `users.manage` capability)
  - `POST /api/v1/users/:userId/reactivate` (protected, requires `users.manage` capability)

## OpenAPI / Swagger docs

- OpenAPI JSON: `GET /api/docs/openapi.json`
- Swagger UI: `GET /api/docs`
- Spec includes all implemented endpoint groups: auth, users, clinics, doctors,
  patients, orders/sub-orders, cases, billing, change-requests, scan-centers,
  reports, documents, notifications, settings, and health.
- Reporting includes `GET /api/v1/reports/sub-orders`, a tenant-scoped
  operational report for sub-order status, service throughput, overdue work,
  and priority breakdowns.
- Auth-protected routes declare `bearerAuth` (JWT) and admin-only operations
  include explicit role requirements in operation metadata/description.
- Tenant/user scope for `/api/v1/**` is derived from authenticated JWT claims,
  not from client-supplied tenant/user headers.
- Tenant-sensitive repositories and reporting/application services use the
  authenticated tenant scope for CRUD, pagination, relation checks, counts,
  and related-record name lookups. Document creation also verifies supplied
  doctor, patient, clinic, order, sub-order, and uploader references belong to
  the authenticated tenant.
- Non-admin doctor and clinic visibility remains governed by the existing
  authenticated data-scope rules; no new role restrictions were introduced.
- Doctor-scoped access now fails closed: non-admin users with doctor role must
  resolve to an active doctor profile in the authenticated tenant, otherwise
  the request is rejected with `403 FORBIDDEN`.
- Startup logging redacts MongoDB connection credentials; full `MONGODB_URI`
  values are not emitted to logs.
- Postman collection (all endpoints): `postman/Dental-SaaS-API.postman_collection.json`

See `docs/README.md` for architecture boundaries and dependency direction.
See `docs/audit-remediation-report.md` for the verified tenant-isolation
remediation, validation results, and remaining release concerns.

## Local Docker reproducibility

- `Dockerfile` provides `dev` and `runtime` targets.
- `docker-compose.yml` runs backend + MongoDB for local development.
- `deploy/ai-inference/docker-compose.yml` provisions private Qwen3.5-9B vLLM inference runtime for assistant integration.
- Runbook: `docs/dev-runbook.md`.

## Development login bootstrap

After running `npm run seed:dev`, sample data from
`dental-saas-backend/seed-data/*.json` is imported into MongoDB and development users are seeded with password `ChangeMe123!`:

- `dev-admin@example.test`
- `dev-tech@example.test`
- `dev-staff@example.test`
- `dev-manager@example.test`
- `dev-admin-tenant2@example.test`
- `dev-doctor-tenant2@example.test`

Seeded tenant ids for local multi-tenant verification:

- Tenant 1: `66f100000000000000000001`
- Tenant 2: `66f100000000000000000101`

The login endpoint validates `tenantId` + `email` together. To test tenant isolation, authenticate each tenant separately and verify that lists/details (including `/api/v1/change-requests`) do not leak records across tenant boundaries.

Seed files included by default:

- `clinics.json`
- `doctors.json`
- `patients.json`
- `scan-centers.json`
- `orders.json`
- `sub-orders.json`
- `cases.json`
- `billing.json`
- `change-requests.json`
- `documents.json`
- `notifications.json`
