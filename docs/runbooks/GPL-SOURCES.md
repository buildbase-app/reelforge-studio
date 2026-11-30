# Runbook: GPL and LGPL sources for a release image

**For:** maintainers cutting a release. Issue #786. The lawyer still has to
confirm the approach (a sources bundle per release, a written offer, or both);
until then this is the tool, not a promise to buyers.

The release image carries Debian packages (FFmpeg, glibc and others) and npm
packages under the GPL, LGPL or AGPL. Distributing the image means offering
the matching source of each one. `scripts/release/gpl-sources.mjs` collects it
from the image's CycloneDX SBOM, the one CI already makes with Trivy.

## Run it

```bash
# the SBOM of the image you release (CI uploads it as the sbom-<arch> artifact)
docker run --rm -v /var/run/docker.sock:/var/run/docker.sock -v "$PWD:/out" aquasec/trivy:<pinned> \
  image --format cyclonedx --output /out/sbom-amd64.cdx.json <image>

node scripts/release/gpl-sources.mjs --sbom sbom-amd64.cdx.json --sbom sbom-arm64.cdx.json \
  --out dist/gpl-sources
tar -C dist -czf renderweld-<version>-gpl-sources.tar.gz gpl-sources
```

Use the same Trivy image CI uses. Pass both architectures' SBOMs: the script
fetches each source package once. `--dry-run` writes only the lists, with no
network, to see what a release needs. Behind a proxy set `HTTPS_PROXY` and
`NODE_USE_ENV_PROXY=1`.

## What it writes

| Path | What |
| --- | --- |
| `debian/<source>_<version>/` | The Debian source package (`.dsc`, orig and debian tarballs) of the exact version in the image, from snapshot.debian.org, each file checked against its SHA-1. The image installs from one dated snapshot (`DEBIAN_SNAPSHOT` in the Dockerfile), so these versions stay downloadable. |
| `npm/<name>-<version>.tgz` | The published npm tarball of the exact version, checked against the registry's sha512 integrity. |
| `MANIFEST.tsv` | Every component with its version, licences and the path of its source. |
| `MANUAL-REVIEW.txt` | What the bundle does not cover. Read it every release. |
| `README.txt` | For the person who downloads the bundle. |

A component counts when any licence Trivy reports for it names the GPL, LGPL or
AGPL, so packages with several licences (common in Debian) are included. The
script exits non-zero if any download or hash check fails.

## What needs a person

- **Chrome Headless Shell** (`/opt/chrome-headless-shell`) is not in Trivy's
  SBOM. Chromium contains LGPL parts; its source is far too large to bundle,
  so it needs a written offer or a pointer to the exact Chromium version.
- **Prebuilt binaries from npm** (packages named like `*-linux-x64`, such as
  `@img/sharp-libvips-*`): their tarball is a compiled library, not its
  source. Add the upstream source at the version the package names, or offer
  it.
- **Components without a package** (a `pkg:generic` entry or none): find
  where they come from.
- **The SBOM licence review** for #786: check `MANIFEST.tsv` against
  `LICENSES/THIRD_PARTY.md` and record anything new there.

## Wiring it into CI (maintainers)

Not wired yet, because `.github/` is maintainer-only. The suggested shape: in
the `customer-bundle` job (v* tags only), download both `sbom-<arch>`
artifacts, run the script and the `tar` above, and attach
`renderweld-<version>-gpl-sources.tar.gz` to the same draft release as
`renderweld.zip`, so a maintainer checks it before publishing. Give the job a
longer timeout than its current 5 minutes: the Debian sources of glibc, GCC
and FFmpeg run to hundreds of megabytes. Then add a line to `NOTICE` and
`LICENSES/THIRD_PARTY.md` saying where each release's sources are, in the
lawyer's words.
