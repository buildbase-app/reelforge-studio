# Offline licences: the seller's side

Offline licences (`RWL1.…`) let a deployment render with no network: RenderWeld
checks the licence's Ed25519 signature on the machine against the public keys
built into the image (`packages/core/src/licence-offline.ts`). These two scripts
are the seller's tools. They are not part of the image.

1. **Once: make the key pair** on a machine you trust, outside this repository:

   ```bash
   node scripts/licence/keygen.mjs --kid rw1 --out ~/secure/renderweld-licence-rw1.pem
   # prints rw1:<public key>
   ```

   Keep the `.pem` file offline and backed up. Anyone who has it can issue
   licences. Never commit it, put it in an image, a CI secret log or a chat.

2. **Put the public key in the release build** (the printed line), comma-separated
   when you rotate keys. In GitHub, set the repository variable
   `LICENCE_PUBLIC_KEYS` (Settings > Secrets and variables > Actions > Variables).
   It is a variable, not a secret: the public key may be seen. `ci.yml`,
   `image-gate.yml` and `release-image.yml` pass it to every release build. By hand:

   ```bash
   docker build --build-arg LICENCE_PUBLIC_KEYS=rw1:<public key> …
   ```

   A release image without it refuses every offline licence, and the build
   fails if an entry is not a `<kid>:<public key>` line.

3. **Issue a licence** per order:

   ```bash
   node scripts/licence/sign.mjs --key ~/secure/renderweld-licence-rw1.pem --kid rw1 \
     --id <order or key id> --item-id <BuildBase item id> --item-title "RenderWeld 1 Commercial" \
     --tier commercial --licensee "<buyer>" [--expires 2027-12-31] [--instance rf-…]
   ```

   The item id must be one of the image's `licence.itemIds`, so a licence covers
   one major version like an online key (D-142). Omit `--expires` for a licence
   that never expires (D-144). `--instance` binds it to deployments; without it,
   it runs anywhere, so there is no activation limit.

Issuing from BuildBase's order flow instead of by hand needs BuildBase to run
the same signing step (the payload in `OfflineLicenceSchema`) with the private
key held in its secret store; see the pull request that added this.
