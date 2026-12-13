<p align="center">
  <img src="public/shiro-logo.svg" alt="" width="96" />
</p>

<h1 align="center">OpenDashboards</h1>

<p align="center"><strong>Ask any question. Get a live dashboard.</strong><br />The open-source alternative to Claude Dashboards.</p>

<p align="center">
  <a href="https://opendashboards.com">Website</a> ·
  <a href="https://opendashboards.com/apps">Sign up</a>
</p>

<p align="center">
  <a href="https://discord.com/invite/Pbv5PsqUSv"><img src="https://img.shields.io/badge/Discord-join-5865F2?logo=discord&logoColor=white" alt="Discord" /></a>
  <a href="https://x.com/openuidev"><img src="https://img.shields.io/badge/@openuidev-black?logo=x&logoColor=white" alt="X" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-black" alt="MIT license" /></a>
  <a href="https://github.com/thesysdev/opendashboards/stargazers"><img src="https://img.shields.io/github/stars/thesysdev/opendashboards?style=flat&color=black" alt="GitHub stars" /></a>
</p>

## Self-host with Portainer

This fork adds a single-owner deployment for Docker Standalone. OpenDashboards builds PostgreSQL dashboards through your CLIProxyAPI instance and stores dashboards, chats, and encrypted connection credentials in the stack’s PostgreSQL volume. Saved dashboards refresh directly from the reporting database and work when CLIProxyAPI is offline.

1. In Portainer, select your **Docker Standalone** environment and open **Stacks → Add stack → Git Repository**.
2. Use `https://github.com/giliheriawan/opendashboards.git`, reference `refs/heads/codex/portainer-self-host`, and Compose path `compose.portainer.yml`. Portainer builds the app from the fork and starts both services.
3. Set the environment variables below in Portainer. Deploy the stack, open `APP_ORIGIN`, and sign in with `OWNER_PASSWORD`.
4. Open **Data Connections**, add a PostgreSQL source with a dedicated read-only user, and select **Build**. Ask for a dashboard with a chart, a table, and a filter. Ask for changes in the Build panel. Use **Refresh** to query the current source data.

| Portainer variable | Value |
| --- | --- |
| `APP_ORIGIN` | The exact browser-facing origin with no trailing slash, for example `https://dashboards.example.net`. Local testing can use `http://localhost:3000`. Use HTTPS for remote access so browser chat works. |
| `OWNER_EMAIL` | The email shown for your local owner account. |
| `OWNER_PASSWORD` | A long, unique password of 16–512 characters. Only this owner can sign in. |
| `POSTGRES_PASSWORD` | A generated password for the stack database. Used when PostgreSQL first initializes its volume. |
| `SESSION_SECRET` | Generate with `openssl rand -hex 32`. |
| `DATA_ENCRYPTION_KEY` | Generate separately with `openssl rand -hex 32`. Keep it with your database backup. |
| `LLM_BASE_URL` | An OpenAI-compatible address the dashboard container can reach, for example `http://host.docker.internal:8317/v1` when CLIProxyAPI runs on the Docker host, or `http://192.168.1.50:8317/v1` for a proxy on your LAN. |
| `LLM_MODEL` | A name or alias exposed by CLIProxyAPI. Pick a route that supports streaming Chat Completions and function tool calls. |
| `LLM_API_KEY` | The optional CLIProxyAPI client key from its `api-keys` list. |
| `DASHBOARD_BIND_IP` | Defaults to `127.0.0.1` for access through a reverse proxy running on the Docker host. Set the bind address that your HTTPS reverse proxy can reach when it runs elsewhere. |
| `DASHBOARD_PORT` | Defaults to `3000`. Set a different host port if it is in use. |
| `POSTGRES_PRIVATE_SOURCES` | Comma-separated reporting endpoints allowed to resolve to private IP addresses, such as `192.168.1.40:5432`. Public PostgreSQL sources work with TLS. |
| `POSTGRES_PLAINTEXT_SOURCES` | Optional subset of those private endpoints for trusted databases that only accept plaintext connections. Leave empty for TLS. |

CLIProxyAPI runs separately. From Docker, `localhost` points at the dashboard container, so use a host or network address reachable from that container. Configure the HTTPS reverse proxy to preserve the public host and stream responses without buffering. Build sends prompts, recent chat context, and reporting schema metadata to CLIProxyAPI, which forwards requests to the configured model. Dashboard query results are served from PostgreSQL to your browser.

### Use the bundled reporting database

The stack creates a separate `reporting` database and a `reporting_reader` role in the same PostgreSQL service. On first setup, it creates a **Reporting** app with the reporting source attached. The reader has access to reporting tables in `public`. The app itself keeps its records in the separate `opendashboards` database.

Import your own data as the database owner. For the local OrbStack stack, use:

```bash
docker exec -i opendashboards-local-postgres-1 psql -U opendashboards -d reporting -v ON_ERROR_STOP=1 < reporting.sql
```

Then open **Reporting → Build** and describe your dashboard. Tables created in `public` by the database owner are readable automatically. Additional schemas and tables created by other roles need explicit grants. Set `MANAGED_REPORTING=0` before deployment if you only want to add reporting sources yourself.

### Browse tables and import files

Open **Tables** from a PostgreSQL row in **Data Connections**, or click the PostgreSQL source badge in an app. Browse table and view columns and rows. On writable tables you can add rows and edit or delete individual rows with a stable primary or unique key.

The bundled source has a separate `reporting_writer` role. It can edit reporting rows and create imported tables in the `imports` schema, which the reporting reader can query. On an external PostgreSQL connection, open **Write credential** to configure a separate role for the same database. Grant that role only the table privileges it needs, and grant schema `CREATE` if it should be able to create imported tables. Grant your dashboard's read role access to those new tables in PostgreSQL.

Choose a CSV or `.xlsx` workbook, select a sheet, and check the suggested column mappings and preview. Files support up to 4 MB, 5,000 data rows, and 48 columns. Use **Append** for new rows, **Insert or update** to match on a primary or eligible unique key, or **Create a table** to import into a new table. Paste Excel formulas as values before uploading. Each import commits in one transaction.

### Update and back up

- Keep the Portainer stack name and named volume during redeploys. The app applies pending PostgreSQL migrations at startup.
- Back up the PostgreSQL database and retain the same `DATA_ENCRYPTION_KEY`. For example, run `docker exec <postgres-container> pg_dump -U opendashboards -Fc opendashboards > opendashboards.dump` on the Docker host.
- If rotating the PostgreSQL password, update the role password inside PostgreSQL and the matching Portainer variable. Updating the variable by itself only affects initialization of a new volume.

The rest of this README describes the upstream hosted edition and development setup.

## What is OpenDashboards

Connect your databases and tools, ask a question in plain words, and get a live, interactive
dashboard that pulls from all of them. Filter it, drill down, and edit one chart without
touching the rest.

OpenDashboards is open source (MIT). It builds dashboards with the OpenUI Dashboards API, so you
can use any model and host it anywhere: at [opendashboards.com](https://opendashboards.com), or
on your own servers.

## Product tour

One question, one dashboard, from every tool that has part of the answer.

<table>
  <tr>
    <td width="50%" valign="top"><b>"How was revenue this month?"</b><br />MRR, net new revenue and churn, from Stripe and Postgres.<br /><br /><img src="public/landing/dashboards/revenue-light.png" alt="A revenue dashboard built from Stripe and PostgreSQL" /></td>
    <td width="50%" valign="top"><b>"How are my sales looking?"</b><br />Pipeline by stage and rep, from HubSpot and Postgres.<br /><br /><img src="public/landing/dashboards/pipeline-light.png" alt="A sales pipeline dashboard built from HubSpot and PostgreSQL" /></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><b>"Which ads are actually working?"</b><br />Cost per customer by channel, from Google Analytics, HubSpot and Stripe.<br /><br /><img src="public/landing/dashboards/marketing-light.png" alt="A marketing dashboard built from Google Analytics, HubSpot and Stripe" /></td>
    <td width="50%" valign="top"><b>"Are signups turning into customers?"</b><br />The signup-to-paid funnel by source, from PostHog, Stripe and Postgres.<br /><br /><img src="public/landing/dashboards/conversion-light.png" alt="A conversion dashboard built from PostHog, Stripe and PostgreSQL" /></td>
  </tr>
</table>

## Why OpenDashboards

- **Your data, your servers.** Connection credentials stay on your server, and queries run
  from it. For complete isolation, OpenUI Cloud can be privately hosted inside your network.
- **Any model.** Use any model the OpenUI Dashboards API supports, or bring your own OpenAI
  or Anthropic key.
- **Live and interactive.** Dashboards stay connected to your data. Filter them and drill
  down, and they update when the data does.
- **Edit one chart.** Ask for a change and only that chart is built again.
- **Open source.** MIT licensed. Read it, fork it, run it.

## Data sources

| Source | Status | What you need |
| --- | --- | --- |
| PostgreSQL (and Supabase, Neon) | ✅ Supported | Host, database and a read-only user, or a connection string |
| MySQL / MariaDB | ✅ Supported | Host, database and a read-only user, or a connection string |
| ClickHouse | ✅ Supported | HTTPS host, database and a read-only user |
| BigQuery | ✅ Supported | Project ID and a service account key |
| PostHog | ✅ Supported | Region, project ID and a personal API key |
| Google Analytics (GA4) | ✅ Supported | Property ID and a service account key |
| Search Console | ✅ Supported | Property and a service account key |
| Any MCP server | ⚠️ Limited | A remote (HTTPS) server URL. API key auth only, no OAuth |

Give OpenDashboards read-only credentials: a read-only database user, and API keys that can only
read. Anything without a built-in connector, like Stripe or HubSpot, connects
through its MCP server.

## Quick start

### Use the hosted version

Sign up at [opendashboards.com](https://opendashboards.com). Nothing to install.

### Run it yourself

You need Node 20.9 or later, pnpm and Docker, and a Thesys API key from
[console.thesys.dev](https://console.thesys.dev). OpenUI Cloud has a generous free tier.

```bash
git clone https://github.com/thesysdev/opendashboards.git
cd opendashboards
pnpm install
cp .env.example .env.local   # then add THESYS_API_KEY
pnpm db:up                   # Postgres on localhost:54329 (plus an opendashboards_test database)
pnpm db:reset                # create the tables from lib/db/schema.ts
pnpm dev                     # http://localhost:3000
```

Locally, every request acts as the dev user in `config/local.ts`, and connection keys are
stored unencrypted. Production refuses both.

### Deploy to production

Fork the repo, implement your auth, and deploy. Auth is one interface, `AuthProvider` in
[`lib/auth/provider.ts`](lib/auth/provider.ts): add yours to
[`lib/auth/providers/`](lib/auth/providers/) and pick it in
[`lib/auth/index.ts`](lib/auth/index.ts).

## How it works

1. **Connect** your databases and tools. Credentials are encrypted and stay on your server.
2. **Ask** a question. The Build agent explores your sources and plans the dashboard.
3. **Get a dashboard.** The OpenUI Dashboards API builds it, and it queries your sources live
   through your server every time it opens.
4. **Refine** it by chatting. Change one chart, add a filter, or start a new dashboard in the
   same app.

The data behind each answer goes to the OpenUI Dashboards API, which runs on OpenUI Cloud and
stores your dashboards and chats. Configure the API, models and BYOK at
[console.thesys.dev](https://console.thesys.dev).

## License

[MIT](LICENSE) © Thesys Inc.
