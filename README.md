# Strudel Studio

A live-coding music editor for the browser, built on the [Strudel](https://strudel.cc) packages, with an
interface for touch screens and keyboards and a cloud library for snippets, works and setups.

Live: https://strudel.ralphkink.com · Managed by `ralphkink/agent-platform` (project `strudel`).

## Features

- Strudel editor, scheduler and Web Audio output from the official npm packages (`@strudel/codemirror`,
  `@strudel/core`, `@strudel/webaudio`, `@strudel/mini`, `@strudel/tonal`, `@strudel/soundfonts`, …).
- Responsive layout. Features are chosen by input capability (`pointer`/`hover` media queries), not by device type.
  Every keyboard or hover feature has a touch alternative:
  - Play/Update and Stop buttons for `Ctrl+Enter` / `Ctrl+.`.
  - Command palette (menu button) for all shortcuts.
  - Edit bar on touch screens: Docs (for `Ctrl+Space` and the Ctrl-hover docs), comment, undo/redo, cursor keys and
    symbols that are hard to reach on phone keyboards.
  - Long-press on icon buttons shows their names (hover tooltips on pointer devices).
- Library of snippets, works and setups. Saved locally first (offline cache), synced to the account when signed in,
  with conflict detection across devices. A setup runs before the patterns, e.g. to load samples.
- AI assistant (signed-in users): writes a new pattern or changes the current code from a short description, with a
  choice of model and reasoning effort. The browser calls `/api/ai/assist`; only the API calls the OpenAI Responses API,
  so the key never reaches the browser. Progress streams live: the reasoning summary, then the answer as it is
  written. The suggestion replaces the editor code only on request (Undo restores the previous code).
- Docked side panel: the AI assistant and the commands open as tabs on the right (width adjustable by dragging its
  edge) or below the editor on narrow screens, with the tabs at the bottom. Their toggles form a separate group in the
  top bar.
- Access control: only allow-listed accounts (Microsoft e-mail addresses or GitHub user names) can use the library and
  the assistant. The admin account (`rpkink@hotmail.com`, Microsoft sign-in, hard-wired in `api/src/access.ts`) manages
  the allow-list and the signed-up users in the Account window, and can remove accounts (blocked, data kept) or
  restore them. Without an account, the editor works on the device as before.
- Sign-in with GitHub or Microsoft (Azure Static Web Apps built-in authentication).
- Code links: the code travels in the URL fragment, compatible with strudel.cc links. Nothing is uploaded.

## Structure

| Path | Content |
| --- | --- |
| `src/core/` | App logic without React: engine (Strudel), library and sync, settings, commands, auth, API client. Reusable by a future native shell (PWA/Capacitor). |
| `src/ui/` | React UI. Talks only to `src/core`. |
| `shared/model.ts` | Data model and validation shared by the web app and the API. |
| `api/` | Azure Functions (Node.js 22, programming model v4), deployed as managed functions of the Static Web App. |
| `public/` | Static files: `staticwebapp.config.json` (routes, auth, CSP), Impressum and privacy pages, manifest. |
| `infra/main.bicep` | Static Web App (Free) and Cosmos DB (free tier, capped at 1000 RU/s). |
| `tests/` | Unit tests (Vitest). `scripts/smoke.mjs` is the browser smoke test. |

## Data model

Every item has an `ownerId` (`<provider>:<userId>`), a `kind` (`snippet`, `work`, `setup`) and a `visibility`.
Only `private` is accepted for now; `unlisted` and `public` and the `forkOf` reference are in the model so sharing
and forking can follow without a migration. Items are stored in the Cosmos DB container `items`, partitioned by
`/ownerId`. Every write increases `revision`; clients send the revision they edited (`baseRevision`) and get
`409` with the current item when another device changed it in the meantime.

API (all require sign-in, enforced by `staticwebapp.config.json` and again in the functions):

| Method | Path | |
| --- | --- | --- |
| `GET` | `/api/items` | List the user's items |
| `GET` | `/api/items/{id}` | Read an item |
| `PUT` | `/api/items/{id}` | Create or update (client-generated UUID) |
| `DELETE` | `/api/items/{id}` | Delete |
| `POST` | `/api/ai/assist` | AI assistant: `{ prompt, code, model, effort }` → server-sent events (`reasoning`, `output`, then `result` or `error`) |
| `GET` | `/api/ai/credits` | Credits left today; `POST /api/ai/credits/reset` resets them (admin only) |
| `GET` | `/api/me` | Records the account as signed up; returns `{ allowed, admin, removed }` |
| `GET`, `PUT` | `/api/manage/allowlist` | Admin: read or replace the allow-list |
| `GET` | `/api/manage/users` | Admin: signed-up accounts with their status |
| `POST` | `/api/manage/users/remove`, `/restore` | Admin: `{ ownerId }`, block or unblock an account (data kept) |
| `GET` | `/api/health` | Public health check (release commit, database reachability, whether the AI key is set) |

### AI assistant

Models and efforts are an allow-list in `shared/ai.ts`, used by the UI and enforced by the API:

| Model | Credits per request (low / medium / high effort) |
| --- | --- |
| `gpt-6-luna` (Luna, fast, lowest cost) | 1 / 2 / 4 |
| `gpt-6.1-terra` (Terra, efficient) | 1 / 2 / 4 |
| `gpt-6.2-sol` (Sol, balanced, default) | 2 / 4 / 8 |
| `gpt-6.3-astra` (Astra, strongest) | 6 / 12 / 24 |

Each account has 100 credits per UTC day and at most 5 requests per minute. Usage is stored in one Cosmos DB document
per account (`id: "ai-usage"`, `docType: "ai-usage"`). Requests are sent with `store: false`, a hashed account id as
`safety_identifier`, and reasoning summaries (`summary: "auto"`); if OpenAI refuses summaries, the API retries without
them.

The API streams with `enableHttpStream` (Azure Functions Node.js v4). `.github/workflows/stream-probe.yml` verified on a
staging environment that the Static Web Apps proxy passes managed-function streams through live and does not end a
70-second stream at the usual ~45-second limit. The API ends a request after 120 seconds and sends a keep-alive comment
every 10 seconds. On each deployment, `scripts/check-openai-models.mjs` sends one minimal request per allowed model and
reports models that fail as warnings.

| Setting | Source | Default |
| --- | --- | --- |
| `OPENAI_API_KEY` | Repository secret `OPENAI_API_KEY`, written to the Static Web App settings by `deploy.yml` | none (assistant disabled) |
| `AI_CREDITS_PER_DAY`, `AI_LIMIT_PER_MINUTE` | App setting (optional) | `100`, `5` per account |
| `AI_TIMEOUT_MS` | App setting (optional) | `120000` |

## Development

```sh
npm ci && npm ci --prefix api
npm run dev          # web app on http://localhost:5173 (signed out; the API needs the SWA CLI or Azure)
npm test             # unit tests
npm run build        # type-check and production build
npm run build --prefix api
```

## CI and deployment

- `.github/workflows/ci.yml` runs on pull requests and branches: unit tests, type checks, web and API builds,
  Bicep validation and a Chromium smoke test (desktop and phone) with screenshots as an artifact.
- `.github/workflows/deploy.yml` runs on pushes to `main`: it provisions `infra/main.bicep` in `rg-strudel` with the
  repository's deployment identity, stores the Cosmos DB settings as Static Web App application settings, publishes
  the site and API, and verifies the release, the API, the database connection and the sign-in endpoints.

## License

GNU Affero General Public License v3 or later (see `LICENSE`), as required by Strudel. The source of the running
version is linked in the app.
