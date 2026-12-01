---
title: "Licence key"
description: "How RenderWeld activates with your licence key: what a deployment is, what is sent, the daily check, 14 days offline, moving servers, and what happens without a key."
folder: install
slug: licence
order: 2
tags: [install, licence]
---

# Licence key

RenderWeld is **source-available**: the code is public to read, and the licence
decides how you may use it.

| You want to... | You need |
| --- | --- |
| Run it for yourself as a hobby, or for study, research or testing with no commercial use planned | A free **Personal** key (PolyForm Noncommercial 1.0.0) |
| Make videos for anything that earns money: a monetised channel, client work, ads, a business | A **Commercial** licence (one-time, per deployment) |
| Share copies or forks, changed or not, for noncommercial use | Allowed under PolyForm Noncommercial, with `LICENSE.md` and `NOTICE` in each copy |
| Sell it, host it as a service for others, or use the RenderWeld name for a fork | Not permitted |

Both keys come from <https://renderweld.com/pricing> and are delivered
through BuildBase, the platform renderweld.com runs on. The licences are
summarised at <https://renderweld.com/licence>. Remotion is not included in RenderWeld and is not covered by
either RenderWeld licence: the optional Remotion engine needs your own Remotion
licence, which you get from Remotion ([Add the Remotion engine](/docs/install/remotion)).

## What a Commercial licence covers

- **Per deployment.** A deployment is one RenderWeld database and every
  server, machine or container that uses it, however many API and worker
  containers it runs; a second database (another region, a staging copy) is a
  second deployment. This is the definition in section 2.1 of the RenderWeld
  Commercial License, and the licence check counts the same way: one
  activation per database. The tiers differ only by how many deployments the
  key allows.
- **Updates.** Every release of the major version you bought (every 1.x
  release for RenderWeld 1). A new major version is a new purchase, discounted
  for existing buyers.
- **No expiry.** The key does not expire. It keeps working on every release of
  the major version you bought, and the releases you have keep working.
- **Upgrades.** To cover more deployments, buy the higher tier within 12 months
  of buying the lower tier and email us your order number. We refund the lower
  tier in full, and its key stops working.
- **Deleting your account** does not end a licence you paid for. Your keys keep
  working where they are activated, but you can no longer see them or free an
  activation. Save your key and order number first.
- **Refunds.** You can ask for a full refund within 14 days of purchase
  (<https://renderweld.com/refund>). A refunded key stops working.

## What the key unlocks

Without a valid licence everything works except **new renders and previews**:
`render_project`, `preview_scene` and `retry_job` answer `403 licence_required`
or `licence_invalid` with what is wrong and how to fix it. Projects, past renders
and downloads stay available.

## Activate it

Any one of these (each needs `RENDERWELD_SECRET_KEY` set, because the key is
stored encrypted):

```bash
# an agent with an owner key, over MCP:
#   activate_licence { "key": "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2" }

# REST, with an owner key (an admin key gets 403 forbidden):
curl -X POST -H "Authorization: Bearer $OWNER_KEY" -H 'content-type: application/json' \
  -d '{"key":"ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2"}' http://127.0.0.1:4321/v1/licence

# the CLI in the container (a running server reads it after a restart):
docker compose exec renderweld renderweld licence activate ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2

# or before the start: RENDERWELD_LICENCE_KEY / RENDERWELD_LICENCE_KEY_FILE
```

`GET /v1/licence`, `get_licence` and `renderweld licence status` show the status
(`valid`, `grace`, `invalid`, `unlicensed`, or `checking` while the first check
runs), the reason, the last check, how long
the server keeps working offline and the activations used. The key itself is only
ever shown as its first group.

## What is sent, and when

- The server calls `api.console.buildbase.app` to activate, then **once a day**.
  It never waits for that call at start.
- With several instances on one database (api + workers), that is still **one
  activation and about one call a day** for the whole deployment: only api
  instances call, one at a time; workers never do. A second database (another
  region, staging) is a second activation.
- The request body is `{ "key": "<licence key>", "instance": "<instance id>" }`
  and **nothing else**: no hostname, no project, asset or usage data. The
  instance id is random (`rf-<UUID>`), created once and stored in the database.
- Behind an HTTPS proxy set `HTTPS_PROXY=http://proxy:3128` **and**
  `NODE_USE_ENV_PROXY=1`. The licence check trusts only the root certificates
  built into Node.js, so a proxy that inspects or re-signs TLS must let
  `api.console.buildbase.app` through untouched (a CONNECT tunnel without
  re-signing). `NODE_EXTRA_CA_CERTS` does not help the licence check; it still
  applies to the server's other connections, such as storage and providers.

The complete list of connections the server can make is on
[Privacy and network egress](/docs/privacy/network-egress).

## Offline

If the licence server cannot be reached, renders keep working for **14 days
after the last successful check** (`grace`, with a warning in `get_capabilities`,
`/v1/licence` and the log). After that they are refused until a check succeeds;
`POST /v1/licence` with an empty body (or `activate_licence {}`) checks at once.
Setting the system clock back does not extend the period.

## Moving to another server

The activation belongs to the database, so moving the data volume or database
moves it. For a new installation, free the old one first with
`deactivate_licence`, `DELETE /v1/licence` or `renderweld licence deactivate`,
then activate on the new server. A key over its activation limit answers
`limit_reached`. If the old server is gone and you can't deactivate it there,
free the activation from your order page on renderweld.com, or email support
with your order number.
