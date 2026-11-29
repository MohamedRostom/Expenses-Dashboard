# Data Model: Fix Found Bugs — BUG-001 (Notion connection)

Only what BUG-001 changes. Existing columns are listed for context; see migration `0006_notion.sql` for the full table.

## notion_connections (changed)

| Column | Type | Change | Notes |
|---|---|---|---|
| `id`, `user_id` (unique), `workspace_id`, `workspace_name`, `bot_id` | — | unchanged | one row per user |
| `access_token_enc` | bytea NOT NULL | unchanged | secret-box sealed; emptied on disconnect |
| `refresh_token_enc` | bytea NULL | **new** | secret-box sealed; NULL for connections made before this fix and after disconnect |
| `database_id`, `data_source_id`, `direction`, `cursor` | — | unchanged | cleared (`database_id`, `data_source_id`, `cursor`) when a reconnect lands on a different `workspace_id` |
| `status` | text NOT NULL | **new value** | `connected` \| `error` \| `reconnect_needed` \| `disconnected` |
| `last_sync_at`, `last_error` | — | unchanged | `last_error` holds a short outcome message, never a token |

Migration `0009_*` (Drizzle-generated): `ALTER TABLE notion_connections ADD COLUMN refresh_token_enc bytea;`. `status` is free text today, so the new value needs no DDL; the contract enum (`packages/contracts/src/notion.ts`) is the enforcement point.

### Status transitions

```
(none) ──connect──▶ connected
connected ──transient sync failure──▶ error ──next successful sync──▶ connected
connected|error ──401, renewal refused or no refresh token──▶ reconnect_needed
reconnect_needed ──successful reconnect──▶ connected        (sync skipped while here)
any ──disconnect──▶ disconnected  (tokens cleared, revoke attempted at Notion)
disconnected ──connect──▶ connected
```

Validation rules:
- A renewal writes `access_token_enc` and `refresh_token_enc` together, conditional on the previous `refresh_token_enc` (no lost update).
- `reconnect_needed` and `disconnected` rows are never picked up by `syncNow`/`triggerSyncSoon`.
- Reconnecting to a different `workspace_id` resets `database_id`, `data_source_id` and `cursor` so the user picks a database again (spec edge case).

## Connect attempt (not persisted)

A cookie, not a table.

| Field | Value |
|---|---|
| Name | `__Host-desk_notion_oauth` |
| Value | `<state>.<userId>` — `state` is `crypto.randomUUID()` |
| Attributes | HTTP-only, Secure, SameSite=Lax, Path=/, Max-Age=600 |
| Lifecycle | set by `/notion/start`; deleted by every `/notion/callback` response (single use) |

Valid when: cookie present, `state` equals the returned `state` query parameter, and `userId` equals the signed-in user's id. Anything else → outcome `expired`, nothing stored.

## Callback outcome (not persisted)

`connected | no_pages | denied | expired | failed | unavailable` — carried in the redirect's `notion` query parameter and read once by Connectors; defined as a zod enum in `packages/contracts/src/notion.ts` so API and web share it.

---

# BUG-002 changes

No storage changes. `notion_connections` keeps its columns, and linking a created or chosen table goes through `setConnection`'s existing rules: the same table resumes its links, while a different one clears the cursor and every `notion_page_id`.

## Layout match (derived, not persisted)

`classifyLayout(properties)` in `packages/connectors/src/notion/known-layout.ts` reads a data source's property map, keyed by column name, each value carrying Notion's `type`. It returns:

| Field | Type | Meaning |
|---|---|---|
| `match` | `'ready' \| 'fixable' \| 'none'` | how the table compares with `KNOWN_LAYOUT` |
| `missing` | `string[]` | `KNOWN_LAYOUT` names absent from the table, in `KNOWN_LAYOUT` order; empty unless `fixable` |

Rules, first that applies:

1. Any `KNOWN_LAYOUT` name present with a different `type` gives `none`.
2. If `Expense` isn't the `title` column, or `Amount` isn't present as `number`, or `Date` isn't present as `date`, the result is `none`.
3. Every `KNOWN_LAYOUT` name present gives `ready`.
4. Anything else is `fixable`, with `missing` listing the absent names.

Column names match exactly and are case-sensitive, as Notion's are. Extra columns are ignored, as FR-014 already says. The same function runs when listing (`listDatabases`) and when linking (`ensureLayout`, which refuses `none` with `NotionLayoutError` and adds `missing` otherwise).

## Wire shapes (`packages/contracts/src/notion.ts`)

`NotionDatabaseOption`, one per shared table in `GET /notion/databases`, ordered ready, fixable, none, then by title:

| Field | Type | Change |
|---|---|---|
| `databaseId`, `dataSourceId`, `title` | string | unchanged |
| `compatible` | boolean | **removed** |
| `match` | `'ready' \| 'fixable' \| 'none'` | **new** |
| `missing` | string[] | **new** |

`CreateNotionDatabaseRequest` becomes `{ direction: NotionDirection }`; `parentPageId` and `title` are removed. `POST /notion/databases` answers `201 { connection: NotionConnectionResponse }`. Errors on the list, link and create routes follow research R16: `409 conflict`, `403 scope_denied`, `404 not_found`, `422 validation_failed`, `503 source_unreachable`. A 422 carries `details.reason`, `layout` or `notion_rejected`. The `GET /notion/databases` response also carries `truncated: boolean`, true when Notion still had more results after 1,000 tables.

## Sync panel states (web, not persisted)

`loading` shows a skeleton. `pick` is one or more ready or fixable tables: a picker, a line naming the columns to add when the choice is fixable, Link, and a secondary Create. `create` means no match: an explanation with the skipped count and Create as the main action. `busy` disables Link and Create while either call runs. An error stays in the current state with copy for its code; a `409` switches to the existing reconnect state.
