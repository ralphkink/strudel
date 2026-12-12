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
- AI assistant (signed-in users): writes a new pattern or changes the current code from a short description. The
  browser calls `/api/ai/assist`; only the API calls the OpenAI Responses API, so the key never reaches the browser.
  The suggestion is shown first and replaces the editor code only on request (Undo restores the previous code).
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
| `POST` | `/api/ai/assist` | AI assistant: `{ prompt, code }` → `{ code, explanation, remainingToday }` |
| `GET` | `/api/health` | Public health check (release commit, database reachability, whether the AI key is set) |

### AI assistant settings

| Setting | Source | Default |
| --- | --- | --- |
| `OPENAI_API_KEY` | Repository secret `OPENAI_API_KEY`, written to the Static Web App settings by `deploy.yml` | none (assistant disabled) |
| `OPENAI_MODEL` | Repository variable `OPENAI_MODEL` (optional) | `gpt-6.2-sol` |
| `OPENAI_REASONING_EFFORT`, `OPENAI_MAX_OUTPUT_TOKENS` | App setting (optional) | `low`, `6000` |
| `AI_LIMIT_PER_MINUTE`, `AI_LIMIT_PER_DAY` | App setting (optional) | `5`, `50` per account |

Usage is counted per account in one Cosmos DB document (`id: "ai-usage"`, `docType: "ai-usage"`). Requests are sent
with `store: false` and a hashed account id as `safety_identifier`. The OpenAI call is aborted after 38 seconds to stay
below the 45-second limit of managed functions; the answer is returned in one piece (no streaming). Answers are short, and
the structured result (code plus explanation) can only be applied once it is complete.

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
