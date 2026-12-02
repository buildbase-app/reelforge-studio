# Security policy

## Reporting a vulnerability

**Do not open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub: **Security → Report a vulnerability**
(<https://github.com/buildbase-app/reelforge-studio/security/advisories/new>). Include:

- what is affected and the impact;
- steps to reproduce or a proof of concept;
- the version, commit or image tag;
- whether you used AI tools to find or write it (allowed, but say so, and verify
  the finding yourself first; fabricated reports get the reporter blocked).

You can also email **security@renderweld.com**. We don't publish an encryption
key, so these two private routes are the only ones; keep secrets, licence keys
and personal data out of the report.

We aim to acknowledge reports within **3 working days** and to agree a fix and
disclosure timeline with you. We credit reporters who want credit.

## Good-faith research

If you research in good faith and follow this policy, we will not take legal
action against you or ask anyone else to, and we will treat your work as
authorised. In return: test only against your own install and your own
accounts, never read, change or delete other people's data, stop and tell us
as soon as you reach data that isn't yours, don't degrade renderweld.com or
other people's installs (no denial-of-service or heavy automated scanning),
no social engineering or physical attacks, and give us a reasonable time to
fix a problem before you disclose it.

## Supported versions

Security fixes go into the latest release on `main`. Older releases are not
patched unless stated in the release notes.

## Scope

The RenderWeld server and Docker image in this repository: the REST API, the MCP endpoint, authentication and API keys, rendering sandboxes (HTML, HyperFrames, Motion Canvas, Remotion), storage, configuration and secrets handling, and the licence check.

Out of scope: findings that need a compromised machine or stolen credentials,
missing security headers on pages without sensitive actions, rate limits on
public pages, and reports from automated scanners without a demonstrated impact.

The licence check is in scope against outside attackers, for example a
forged licence server answer reaching an unmodified install. It is not a
protection against the operator of the machine: someone who controls the
host, its clock, its network, the image or `RENDERWELD_SECRET_KEY` can run
the software outside the licence terms, and reports that only show this are
out of scope. The licence terms, not the code, are what bind them.

## Hardening defaults

What the server does by default to isolate agent-supplied scenes, protect its
secrets and limit what anonymous callers see, and how to configure it:
[docs/security/HARDENING.md](docs/security/HARDENING.md).

## Handling secrets

Never paste secrets, licence keys or API keys into issues, pull requests or
reports. If you find a leaked secret belonging to RenderWeld or BuildBase,
report it privately as above.
