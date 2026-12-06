# strudel

Resource group: rg-strudel

Strudel Studio: a browser-based live-coding music environment built on the Strudel npm packages, with an enhanced,
touch-friendly interface and a cloud library (snippets, works, setups).

- Hosting: Azure Static Web App `swa-strudel` (Free) with managed functions (`api/`, Node.js 22) and built-in
  authentication (GitHub, Microsoft). Defined in `infra/main.bicep`.
- Database: Azure Cosmos DB for NoSQL, free tier, throughput capped at 1000 RU/s; database `strudel`, container
  `items` partitioned by `/ownerId`. The API reads its endpoint and key from Static Web App application settings,
  which the deployment workflow sets.
- Build: Vite + React + TypeScript (`src/`), output `dist/`.
- CI: `.github/workflows/ci.yml` (tests, builds, Bicep check, browser smoke test).
- Deployment: `.github/workflows/deploy.yml` on pushes to main.
- Custom domain: https://strudel.ralphkink.com. The CNAME is published through ralphkink/agent-platform;
  `.github/workflows/custom-domain.yml` binds and verifies it.
- Required resource providers: Microsoft.Web, Microsoft.DocumentDB (registered through ralphkink/agent-platform).
