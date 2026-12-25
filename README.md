<p align="center">
  <img src="docs/assets/banner.svg" alt="Desk — Expenses Dashboard" width="100%">
</p>

# Desk — Expenses Dashboard

<p align="center">
<a href="https://github.com/MohamedRostom/Expenses-Dashboard/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/MohamedRostom/Expenses-Dashboard/actions/workflows/ci.yml/badge.svg?branch=main"></a>
<a href="https://github.com/MohamedRostom/Expenses-Dashboard/releases"><img alt="Release" src="https://img.shields.io/github/v/release/MohamedRostom/Expenses-Dashboard?include_prereleases&label=release"></a>
<a href="https://github.com/MohamedRostom/Expenses-Dashboard/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/MohamedRostom/Expenses-Dashboard/actions/workflows/codeql.yml/badge.svg"></a>
<a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/MohamedRostom/Expenses-Dashboard"></a>
</p>

Desk is an expense tracker for people who spend in more than one currency. Add an expense in seconds, on a phone or at a desk, and see where the month stands against your budgets. It is a web app you can install, open to anyone, with each account kept separate.

"Desk" is a working name until a product name is decided.

## What it does

- **Any currency, exactly.** Each expense keeps its original amount, the European Central Bank rate used and that rate's date.
- **Budgets at a glance.** Month and year views show spending by category against what you planned.
- **Less typing.** Sync both ways with your Notion table, let your phone's automations send expenses in, or import a CSV.
- **The rest of your day, if you want it.** Optional read-only mail and calendar panels, weather and currency widgets, stock closes and a short news page.

Some of these are switched off by default; the [roadmap](docs/ROADMAP.md) says what is live. Bank connections are not part of version 1.

## Run it locally

You need Git and Docker.

```sh
git clone https://github.com/MohamedRostom/Expenses-Dashboard.git
cd Expenses-Dashboard
docker compose -f infra/docker-compose.yml up -d --build --wait
```

Open <http://localhost:5173> and sign up with any address. The confirmation email arrives at <http://localhost:8025>. To change the code, follow the [development guide](docs/DEVELOPMENT.md).

Built with TypeScript, Vue 3, Hono and Postgres. It runs on Fly.io today and is due to move to Cloudflare Workers.

## Documentation

| Read | For |
| --- | --- |
| [Development](docs/DEVELOPMENT.md) | Setup, tests, feature flags, conventions, troubleshooting |
| [Architecture](docs/ARCHITECTURE.md) | The stack, how data flows, where the code lives |
| [CI and deployment](docs/DEPLOYMENT.md) | Pipelines, environments, secrets |
| [Roadmap](docs/ROADMAP.md) | What is built, what is next |
| [Decisions](docs/adr/) | Why things are the way they are |
| [Runbooks](docs/runbooks/) | Operating Desk: cut-over, restore, provider keys and limits |
| [Product](PRODUCT.md) and [design system](DESIGN.md) | Who it is for, and how it looks |
| [Changelog](CHANGELOG.md) | What changed |

Found a security problem? Report it privately, as [SECURITY.md](SECURITY.md) explains.

## Licence and attribution

MIT — see `LICENSE` (provisional until ADR-0002 settles the licence).

Weather data by [Open-Meteo.com](https://open-meteo.com/) (licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Exchange rates from the European Central Bank via [Frankfurter](https://frankfurter.dev/). Stock closes from [EODHD](https://eodhd.com/) and news from [the Guardian](https://www.theguardian.com/), whose free key is for non-commercial use only (ADR-0013).
