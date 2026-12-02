# Licensing

> **Status: in effect from 1 December 2026.** The licence text in `LICENSE.md`
> is the unmodified PolyForm Noncommercial License 1.0.0. The commercial terms,
> trademark policy and contributor agreement below are written in plain
> language; a lawyer's review may bring a new version. Nothing here is legal
> advice.

RenderWeld is **source-available**, not open source. You can read every line of
it. It is developed, maintained and licensed by **Jagodana LLC**. What you may
do with it depends on how you use it. The summary at
<https://renderweld.com/licence> says the same as this page.

## At a glance

| You want to... | You need |
| --- | --- |
| Read the code, learn from it, run it for yourself as a hobby, or for study, research or testing with no commercial use planned | Nothing to pay. Use it under the **PolyForm Noncommercial License 1.0.0** (`LICENSE.md`). The released image also asks for a free **Personal licence key**, claimed with a free RenderWeld account at <https://renderweld.com/pricing> |
| Make videos for anything that earns money: a monetised channel, client work, ads, a business, an agency, a product | A paid **RenderWeld Commercial License** (one-time, per deployment, sold at <https://renderweld.com/pricing>) |
| Use by a charity, school or university, public research body, public safety or health body, environmental protection body or government institution, however it is funded | Free under PolyForm Noncommercial (its "Noncommercial Organizations" section) |
| Share copies or forks, changed or not, for noncommercial use | **Allowed** under PolyForm Noncommercial, as long as each copy carries `LICENSE.md` and the Required Notice lines in `NOTICE` |
| Sell RenderWeld (or a modified copy), or host it as a service for others | **Not permitted** under either licence. Talk to us about a partner agreement |
| Use the name "RenderWeld" or its logo for your own fork or product | **Not permitted** (see `TRADEMARK.md`) |

## The Commercial licence in short

- **Unit.** A Commercial licence key covers a number of deployments. A
  deployment, as section 2.1 of `COMMERCIAL-LICENSE.md` defines it, is one
  RenderWeld database and every server, machine or container that uses it,
  however many API and worker containers it runs. A second database (for example another region or a staging
  copy) is a second deployment. The tiers differ only by how many deployments
  the key allows, and every tier runs the same code
  (<https://renderweld.com/pricing>).
- **Updates.** Every release of the major version you bought (every 1.x
  release for RenderWeld 1). A new major version is a new purchase, discounted
  for existing buyers.
- **Expiry.** The key does not expire. It keeps working on every release of
  the major version you bought, and the releases you have keep working.
- **Upgrades.** To cover more deployments, buy the higher tier within 12 months
  of buying the lower tier and email us your order number. We refund the lower
  tier in full, and its key stops working.
- **Your account.** Deleting your RenderWeld account does not end a licence you
  paid for. Your keys keep working where they are activated, but you can no
  longer see them or free an activation. Save your key and order number first.
- **Refunds.** You can ask for a full refund within 14 days of purchase
  (<https://renderweld.com/refund>). A refunded key stops working.

## The pieces

1. **`LICENSE.md`: PolyForm Noncommercial License 1.0.0.** The public licence
   for everyone. Noncommercial use only. Patent licence, 32-day cure period
   for violations, no warranty. Its text is unmodified, so anyone can rely on
   the standard wording.
2. **RenderWeld Commercial License 1.0 (`COMMERCIAL-LICENSE.md`).** Between
   Jagodana LLC and the buyer, sold at <https://renderweld.com/pricing>. It
   grants commercial use on the number of deployments your licence key allows,
   and forbids redistribution, resale, offering a competing product or hosted
   service, and disabling, removing or circumventing the licence-key check.
3. **Licence keys.** Every released image activates with a RenderWeld licence
   key: a free Personal key for noncommercial use, or a paid Commercial key.
   Each deployment takes one activation, however many API and worker containers
   it runs. The store and the licence check run on BuildBase, the platform
   renderweld.com is built on. The check sends only the key and a random
   instance id, and the licence server sees the IP address the check comes
   from (see `docs/PRIVACY.md`). Building from source with the check turned off is a
   developer convenience for noncommercial development only; commercial use
   always needs a Commercial key.
4. **Trademark (`TRADEMARK.md`).** "RenderWeld" and its logo are trademarks of
   Jagodana LLC and are not licensed. Forks must use a different name.
5. **Contributions (`CONTRIBUTING.md`).** Outside contributions need a signed
   contributor licence agreement so that RenderWeld can be offered under both
   licences. Until that agreement is live, we do not merge code from outside
   contributors.
6. **Third-party components** keep their own licences (`LICENSES/`).
   **Remotion is not covered by either RenderWeld licence,** and the official
   image does not include it. You need your own Remotion licence where
   Remotion's terms require one if you turn the optional Remotion engine on.
   When we last checked (30 November 2026), Remotion's licence page said it is
   free for individuals and companies of up to 3 people, and that larger
   companies need a Remotion company licence. Remotion's terms can change:
   read them at <https://www.remotion.dev/license>. RenderWeld is not
   affiliated with or endorsed by Remotion.

## What "commercial" means here

Commercial use is any use by or for a business, or any use intended to earn
money, directly or indirectly. Examples: videos for a monetised social
account, client or agency work, marketing for a business, use inside a
company, or as part of a paid product or service. When in doubt, it is
commercial, or ask us.

## What a licence can and cannot do

A licence protects the code and the brand as far as the law gives Jagodana LLC
rights in them. It does not stop someone from writing their own video tool from
scratch. Copying, rebranding or reselling RenderWeld's code without a licence
infringes those rights, and gives Jagodana LLC grounds to act (takedown
notices, enforcement). The licence key ties every legitimate
deployment to a licence that was claimed or bought.

## Contact

Commercial, partner or licensing questions: <terms@renderweld.com>, or see
<https://renderweld.com/contact>.
