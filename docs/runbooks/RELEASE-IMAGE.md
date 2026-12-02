# Runbook: publishing the RenderWeld Docker image

**Goal.** Publish a RenderWeld release image that buyers can pull without signing in, that has
passed every release check on the exact bytes they get, and that they can verify with cosign. The
workflows do the work; this page is the one-time setup and the steps a maintainer follows for each
release. Milestone "Docker image release v1.0.0" (#852 to #861, setup in #864).

## What gets published

| Registry | Image | Who uses it |
| --- | --- | --- |
| Docker Hub | `docker.io/renderweld/renderweld` | The name every doc and `renderweld init` lead with |
| GitHub Container Registry | `ghcr.io/buildbase-app/renderweld` | The same image, for buyers who prefer it or hit Docker Hub's anonymous pull limit (100 pulls per 6 hours per IP address) |

Both registries hold the **same digest**, each with its own cosign signature by the same identity
(`release-image.yml` on `main`) and the same signed SBOMs. Tags: `X.Y.Z`, and `X.Y`, `X` (from
1.0.0) and `latest` when the release is the newest in that line. A newer tag counts only once its
image is published, so a 0.x release can move `latest` while a `v1.0.0` tag waits for its release. A
published `X.Y.Z` is never overwritten. Linux amd64 and arm64.

Edge images built from every push to `main` (`ghcr.io/buildbase-app/reelforge-studio:edge`) are not
releases, are signed by `ci.yml` and fail the buyer's verify check on purpose.

## The workflows

| Workflow | Runs | Does |
| --- | --- | --- |
| `image-gate.yml` | On pull requests that touch the image, and inside `release-image.yml` | Builds amd64 and arm64 and runs every release check: contents, each layer, secrets, Trivy (fixable HIGH or CRITICAL fail), SBOM, runtime hardening, 46 licence and entitlement abuse tests, the hardened Docker end-to-end that renders a video |
| `release-image.yml` | By hand, from `main` | check, gate (pushes each architecture to Docker Hub by digest only, then checks those bytes), publish (candidate tag, copy to GitHub, sign, attest, verify, then tag), bundle (`renderweld.zip` on a draft GitHub release) |
| `verify-published.yml` | By hand, after a release | Pulls from both registries without signing in, checks both serve the same digest, verifies signatures and SBOM attestations in both, checks the runtime hardening, and renders a video with a real licence key |

## One-time setup

### 1. Docker Hub repository

1. Sign in to [Docker Hub](https://hub.docker.com) as the account that owns the `renderweld`
   namespace.
2. **Repositories > Create a repository.** Namespace `renderweld`, name `renderweld`, visibility
   **Public**. A short description and a link to the install docs help buyers who find it there.

If the first push creates the repository instead, check afterwards that its visibility is Public:
Docker Hub may use the account's default visibility.

### 2. Docker Hub access token

1. Docker Hub: **Account settings > Personal access tokens > Generate new token.**
2. Description `reelforge-studio release-image`, an expiry date you will remember to renew, access
   **Read & Write** (pushing images and signatures needs write; it never needs Delete).
3. Copy the token once, straight into the GitHub secret below. Don't keep it anywhere else.

### 3. GitHub repository settings

**Settings > Secrets and variables > Actions.**

| Kind | Name | Value | Needed |
| --- | --- | --- | --- |
| Secret | `DOCKERHUB_TOKEN` | The token from step 2 | Always |
| Variable | `DOCKERHUB_USERNAME` | The Docker Hub account the token belongs to | Always |
| Variable | `LICENCE_ITEM_IDS` | The BuildBase item ids sold for this major version, comma-separated | From 1.0.0 (the workflow refuses a 1.x release without them) |
| Secret | `RENDERWELD_TEST_LICENCE_KEY` | A licence key with one free activation | Only for the test render in `verify-published.yml` |
| Variable | `RELEASE_IMAGE` | Another Docker Hub repository, as `docker.io/<namespace>/<name>` | Optional |
| Variable | `GHCR_IMAGE` | Another GitHub repository, as `ghcr.io/<owner>/<name>` | Optional |

The GitHub copy uses the workflow's own `GITHUB_TOKEN`, so it needs no secret.

### 4. Who can publish

The signature identity is `release-image.yml` as it is on `main`, so the check buyers run is only
as strong as the rule on who may change `main` and run workflows: keep branch protection on `main`
and limit who can run Actions workflows by hand.

## Each release

1. **Merge everything for the release into `main`**, with the changelog and version updated. The
   pull request's `image-gate` checks must be green.
2. **Tag the release on `main`** and push the tag:

   ```bash
   git checkout main && git pull
   git tag -a v1.0.0 -m "RenderWeld 1.0.0"
   git push origin v1.0.0
   ```

3. **Run Release image**: Actions > **Release image** > Run workflow, **Use workflow from: main**,
   version `v1.0.0`, latest ticked. Every install command in the docs and on the store site pulls
   `latest`, so leave it ticked for a release buyers should get; untick it only for a test release.
   Or: `gh workflow run release-image.yml --ref main -f version=v1.0.0 -f latest=true`.
   A version published with it unticked can be made `latest` later without rebuilding: Actions >
   **Move latest** > Run workflow from main with the version, or
   `gh workflow run move-latest.yml --ref main -f version=0.9.0`. It refuses a pre-release or a
   version older than the newest published release (a newer tag that is not published yet does
   not count), and checks the signature first.
4. **Watch the four jobs.**
   - `check` fails: the message says which setting or rule is missing (not from `main`, tag not on
     `main`, version already published, `LICENCE_ITEM_IDS` or the Docker Hub settings missing).
   - `gate (amd64)` or `gate (arm64)` fails: a release check failed. Nothing has a tag, buyers can
     pull nothing. The reports are in the run's artifacts `gate-reports-<arch>`. Fix it in a pull
     request, tag a new version and run again.
   - `publish` fails: only `candidate-*` tags exist. Read the error, fix it and run the workflow
     again for the same version.
   - `bundle` fails: the image is published; run the bundle step again or attach
     `renderweld.zip` by hand.
5. **First release only:** make the GitHub package public: GitHub > the organisation's
   **Packages > renderweld > Package settings > Change visibility > Public**.
6. **Run Verify published image**: Actions > **Verify published image** > Run workflow, version
   `1.0.0`, render ticked. It fails if either registry needs a sign-in, if their digests differ, or
   if any signature or attestation does not verify. The rendered video is kept as the run artifact
   `published-render-1.0.0`, and the licence key is deactivated again.
7. **Publish the GitHub release:** check the draft release `v1.0.0` and its `renderweld.zip`, then
   publish it. The `bundle` job writes the digest in both registries and the `cosign verify`
   command into the notes, between two `<!-- ... release-image.yml ... -->` lines, also when the
   release already existed; a re-run replaces only that part. Write your own text above or below it.
8. **Optional clean-up:** delete the `candidate-1.0.0-<run id>` tag on Docker Hub and in the GitHub
   package. Don't delete tags named `sha256-....sig` or `.att`: those hold the signatures and SBOMs.
9. **Tick the per-release issues** of the milestone for this version.

## Verify by hand

What buyers run ([Verify the image](../public/install/docker.md#verify-the-image)), for either
registry:

```bash
cosign verify docker.io/renderweld/renderweld:1.0.0 \
  --certificate-identity 'https://github.com/buildbase-app/reelforge-studio/.github/workflows/release-image.yml@refs/heads/main' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify ghcr.io/buildbase-app/renderweld:1.0.0 \
  --certificate-identity 'https://github.com/buildbase-app/reelforge-studio/.github/workflows/release-image.yml@refs/heads/main' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Both print the same digest. Run the image by that digest.

## When something goes wrong

- **`latest` was not moved** (the release ran with the box unticked): run **Move latest** with
  that version.
- **A published version has a problem:** never overwrite it. Fix it, tag `X.Y.Z+1` and publish
  that. `X.Y`, `X` and `latest` move to the new version.
- **The Docker Hub token expired or leaked:** revoke it in Docker Hub, generate a new one (step 2)
  and replace the `DOCKERHUB_TOKEN` secret. Published images and signatures stay valid: cosign
  signing is keyless and does not use this token.
- **Docker Hub is down during a release:** the run fails before any tag moves. Run it again later.
