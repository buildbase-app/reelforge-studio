# Runbook: when a security report arrives

**For:** the owner and whoever covers for them. This is an operator page, not
customer documentation, and it is not published on the docs site. Issue #551.

`SECURITY.md` promises to acknowledge a report within **3 working days**. With
one person running RenderWeld, that promise needs a plan for holidays and sick
days. This page is the plan. It holds the steps only: names, phone numbers,
account ids and tokens never go here, because this repository is public. Keep
them in the private copy of this page in the internal repository, next to the
filled-in table below.

## Who reads reports

| What | Where it is kept |
| --- | --- |
| Who reads GitHub's private vulnerability reports for this repository and the security mailbox on renderweld.com | Private copy (owner, plus one named backup) |
| Who covers when the owner is away more than 2 working days | Private copy |
| BuildBase contact for the store, licence keys and the licence server | Private copy |
| Cloudflare account and the token the store deploys with | Private copy |

Before a holiday: tell the backup, check that they can open GitHub's
**Security → Advisories** for this repository and the mailbox, and set an
auto-reply on the mailbox that says when a full answer will come.

## The first 3 working days

1. **Acknowledge.** Reply to the reporter, thank them and say when they will
   hear more. Never ask for or accept secrets in the reply.
2. **Triage.** Reproduce it on a pre-production deployment, never on a
   customer's. Decide: not a problem, out of scope (`SECURITY.md`, "Scope"),
   or real, with a severity.
3. **Record it privately.** Keep the report and notes in the GitHub draft
   advisory or the private repository, never in a public issue, pull request
   or commit message, until the fix is released.

## Fixing it

- **Studio (this repository).** Fix it on a private fork from the draft
  advisory, release a patch version, let the release job publish and sign the
  image, then publish the advisory with a CVE if one is needed and credit the
  reporter if they want credit. Tell buyers to update.
- **Store (renderweld.com).** Fix it in the store repository and deploy it
  the usual way.

## A licence key has leaked

1. Find the order the key belongs to in the BuildBase console.
2. Revoke the leaked key there and issue a replacement on the same order
   (VERIFY the exact console steps the first time and add them to the private
   copy).
3. Email the buyer the new key and how to activate it
   (`renderweld licence activate <key>`, or `activate_licence`).
4. A revoked key stops working at each deployment's next licence check
   (about once a day). A deployment that cannot reach the licence server keeps
   rendering for up to 14 days, as it would for any key.

## Roll back a store deploy

The store runs as a Cloudflare Worker. From the store repository:

```bash
npx wrangler deployments list            # pick the last good version id
npx wrangler rollback <version-id> --message "rollback: <reason>"
```

Then fix forward in the store repository; the next deploy replaces the
rollback.

## Rotate the Cloudflare token

When the deploy token may have leaked, or when someone who had it leaves:

1. In the Cloudflare dashboard, create a new API token with the same
   permissions as the old one (the private copy lists them).
2. Replace the token in the store repository's CI secrets.
3. Run a deploy and check that it succeeds.
4. Delete the old token in Cloudflare, and check its last-used time for use
   you can't explain.

## Afterwards

Write a short private note: what happened, when it was reported, fixed and
disclosed, and what changes so it does not happen again. Update this page if a
step was wrong or missing.
