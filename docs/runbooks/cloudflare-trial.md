# Cloudflare trial, beside Fly

Puts Desk on a `workers.dev` address while Fly keeps serving everyone. It uses the `trial`
environment in `infra/cloudflare/wrangler.toml`: its own Worker (`desk-api-trial`), database,
sessions and secrets. DNS is not touched. The real move is `cutover.md`.

**Never point the trial at the production database or a copy of it.** The trial runs background
jobs every five minutes, so real people's Notion accounts could be synced from two places.

## 1. Create the resources (once)

1. In Neon, create an **empty** database for the trial and copy its direct (not pooled) connection string.
2. Create its tables. The Worker does not run migrations, so repeat this whenever one is added:
   ```
   DATABASE_URL="<trial url>" pnpm --filter @desk/db migrate
   ```
3. Create the Cloudflare side (`pnpm exec wrangler login` first):
   ```
   pnpm exec wrangler hyperdrive create desk-trial --caching-disabled --connection-string="<trial url>"
   pnpm exec wrangler kv namespace create desk-trial-sessions
   ```
   Caching must be off: Hyperdrive otherwise answers repeated reads from its cache, so an expense
   could be missing from the list just after it was saved.
4. Put both ids and your `workers.dev` address in the `[env.trial]` section. The ids are not secrets.

## 2. Deploy

```
pnpm --filter @desk/web build
pnpm exec wrangler deploy --config infra/cloudflare/wrangler.toml --env trial
pnpm exec wrangler secret put SECRET_BOX_KEY --config infra/cloudflare/wrangler.toml --env trial
pnpm exec wrangler secret put RESEND_API_KEY --config infra/cloudflare/wrangler.toml --env trial
pnpm exec wrangler secret put MAIL_FROM --config infra/cloudflare/wrangler.toml --env trial
```

`SECRET_BOX_KEY` is a new 32-byte base64 value (`openssl rand -base64 32`), not production's.
Without `RESEND_API_KEY` no confirmation mail is sent, so new accounts can't be confirmed.

From Cloudflare's Git integration instead: name the project `desk-api-trial`, leave the root
directory empty, use `pnpm --filter @desk/web build` as the build command and
`npx wrangler deploy --config infra/cloudflare/wrangler.toml --env trial` as the deploy command.

## 3. Check

- `/healthz` says `"db":"ok"` several times in a row.
- Sign up, confirm, sign in, add an expense, reload.
- Watch CPU time in the dashboard. One password hash took about 56 ms on a laptop and the free plan
  allows 10 ms per request, so error 1102 on sign-in means the paid plan is needed.

Not available yet: Google sign-in, and the Google and Microsoft mail and calendar panels.

## 4. Remove

```
pnpm exec wrangler delete --config infra/cloudflare/wrangler.toml --env trial
```

Then delete the Hyperdrive config, the KV namespace and the Neon database.
