---
title: "API versioning and deprecation"
description: "How the RenderWeld REST API under /v1 is versioned, what counts as a breaking change, and how a route is deprecated: notice period, Deprecation and Sunset headers, and the OpenAPI document."
folder: api
slug: versioning
order: 3
tags: [api, reference]
---

# API versioning and deprecation

This page is the contract for integrators (n8n, Zapier, custom backends and
agents): what can change in the REST API, how you hear about it, and how long
you have. It covers the REST routes under `/v1`, the MCP tool names that do the
same things, and the OpenAPI document that describes them. The project manifest
keeps its own rule: a breaking manifest change gets a new `schemaVersion` with an
automatic migration.

## The OpenAPI document

`GET /v1/openapi.json` answers the OpenAPI 3.1 document of every `/v1` route. It
is generated from the server's route table and the same schemas the MCP tools
validate with, so it cannot drift from the code. Every operation lists its
parameters, request body, success answer, the error envelope
`{ "error": { "code", "message", "details" } }` for its error statuses, and the
scope its key needs, as the role list of the `apiKey` bearer scheme and as
`x-renderweld-scope`. `x-renderweld-mcp-tool` names the MCP tool with the same
capability.

It needs no key, like the MCP server card at `/.well-known/mcp.json`: it
describes the API, not your data, and a client should be able to read the
contract before it holds a key. It names the server version and, when
`server.publicUrl` is set, that URL.

The same document is generated into the source tree at
`docs/public/api/openapi.json` for documentation sites, next to the generated
[endpoint reference](/docs/api/endpoints). That copy describes the current
source; a server always answers the document of the version it runs.

## Versions

- The version is in the path: `/v1`. There is no version header or query
  parameter.
- `/v1` is **stable through RenderWeld 1.x**: in a 1.x release, no route,
  parameter, answer field or MCP tool name is removed or renamed, and none
  changes meaning.
- A breaking change comes only with a new major version, under a new path
  (`/v2`). The new major version keeps serving `/v1`, deprecated, for at least
  the notice period below, so you can move one call at a time.
- Before 1.0.0 the routes and tool names were marked experimental and could
  change in any release. Since 1.0.0 they are stable as above.

## What is not a breaking change

These can come in any release, and a client must cope with them:

- New routes, MCP tools and scopes.
- New optional query parameters, body fields and headers.
- New fields in answers, and new keys inside `details` of an error. Ignore what
  you do not know.
- New values in an answer field that lists states or kinds (for example a new
  job stage or asset kind). Treat an unknown value as "something else".
- New error codes. Decide on the HTTP status first, then on the codes you know.
- Longer or reworded `message` and `description` texts. Match on `code`, never
  on the message.
- New rate-limit, request id or caching headers.
- A deprecation (below): the route keeps working.

## What is a breaking change

Any of these needs a new major version:

- Removing or renaming a route, a parameter, an answer field or an MCP tool.
- Making an optional parameter required, or refusing input that was accepted.
- Changing the type, unit or meaning of a parameter or field.
- Changing the success status of a route, or the error code a condition answers.
- Requiring a stronger scope, or a different way to authenticate.
- Removing a value that an input enum accepted.

Operator settings (limits, quotas, retention, which providers are configured)
are not part of the contract: they are this server's configuration, and
`GET /v1/capabilities` says what they are now.

## Deprecation

A route that will go away in the next major version is deprecated first. A
deprecated route keeps working exactly as before until its sunset, and says so on
every answer, errors included:

```http
HTTP/1.1 200 OK
Deprecation: @1796083200
Sunset: Wed, 30 Jun 2027 00:00:00 GMT
Link: <https://renderweld.com/docs/api/versioning>; rel="deprecation"; type="text/html", <https://renderweld.com/docs/api/versioning>; rel="sunset"; type="text/html"
```

- `Deprecation` (RFC 9745) is the time the route was deprecated, as `@` and Unix
  seconds.
- `Sunset` (RFC 8594) is the earliest time it may stop working, as an HTTP date.
  It is only sent once a date is set.
- `Link` with `rel="deprecation"` points to the notice, and `rel="sunset"` to the
  same notice once there is a sunset.
- In the OpenAPI document the operation has `deprecated: true` and
  `x-renderweld-sunset` (the date, or null), and its success answer lists the
  three headers.

The rules:

1. **Notice period: at least 180 days.** A sunset is never sooner than 180 days
   after the deprecation; the server refuses to start with a shorter one.
2. A deprecation comes in a minor release, never in a patch, and the release
   notes name the route, its replacement and the sunset.
3. A deprecated route stops working only in a new major version, and only after
   its sunset.
4. An MCP tool that will go away says so at the start of its description, with
   the replacement, for the same notice period.

To watch for deprecations, log any answer that has a `Deprecation` header, or
compare `deprecated` operations in `GET /v1/openapi.json` between upgrades.

## For contributors

- A route is deprecated by setting `deprecated: { since, sunset?, link? }` (ISO
  dates) on its entry in `apps/server/src/routes.ts`; the headers and the OpenAPI
  marking follow from it.
- The OpenAPI document is built by `apps/server/src/openapi.ts`. Where a REST
  route takes its input differently from its MCP tool (a multipart upload, a
  query parameter with another name, a body that is the patch itself), the route
  has an entry in its `OVERRIDES` table.
- `pnpm docs:reference` rewrites the committed `docs/public/api/openapi.json`, and
  `pnpm docs:reference --check` (in CI) fails when it is out of date.
- `apps/server/test/openapi.test.ts` validates the document with an OpenAPI 3.1
  validator, sends requests built from it, and checks the deprecation headers.
