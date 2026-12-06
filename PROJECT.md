# strudel

Resource group: rg-strudel

A browser-based live-coding music environment in the spirit of strudel.cc, with an enhanced interface. The current release is a static placeholder page.

- Hosting: Azure Static Web App `swa-strudel` (Free), defined in `infra/site.bicep`.
- Site source: `site/` (published as-is).
- Deployment: `.github/workflows/deploy.yml` on pushes to main.
- Custom domain: https://strudel.ralphkink.com. The CNAME is published through ralphkink/agent-platform; `.github/workflows/custom-domain.yml` binds and verifies it.
