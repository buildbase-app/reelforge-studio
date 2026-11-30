# Proposed clause: 30-day evaluation for businesses (not decided)

> **Not decided. Not part of any licence.** The owner has not chosen whether
> businesses get a free trial (#706, #769). This file holds the proposed text
> so it can be dropped into `COMMERCIAL-LICENSE.md` if the owner chooses it and
> the lawyer approves it. Until then the licence files say what they say today:
> any use inside a company is commercial. Nothing here is legal advice.

## Why

PolyForm Noncommercial's personal-use permission covers individuals. A company
that wants to try RenderWeld on a staging server before buying has no licence
for that today, so an honest company either breaks the rules or walks away.

## Proposed text

To go into `COMMERCIAL-LICENSE.md` as a new section after section 3
("Not permitted"), numbered 3A or renumbered with the rest:

> **3A. Evaluation by a business.** A business that does not hold a Commercial
> licence may install and run RenderWeld on one deployment, only to decide
> whether to buy a Commercial licence, for 30 days from the day it first
> activates a free evaluation key from <https://renderweld.com/pricing>.
> During the evaluation the business must not publish, broadcast or
> distribute anything made with RenderWeld, use RenderWeld for client work or
> for anything it is paid for, or use it in production. The evaluation key
> stops working when the 30 days end. To keep using RenderWeld, or to use
> anything made during the evaluation commercially, the business must buy a
> Commercial licence. Sections 2.3, 2.4, 3, 9, 12 and 13 apply to the
> evaluation as if the business held a Commercial licence for one deployment.
> Nothing is paid for an evaluation, so no refund applies to it.

## If the owner chooses it, also change

- `COMMERCIAL-LICENSE.md` section 2.4: allow the evaluation key for section
  3A, beside the Personal key and development builds it excludes today.
- `LICENSING.md`: a row in "At a glance" ("Try RenderWeld at a business before
  buying: a free 30-day evaluation key, no publishing or client work") and the
  sentence in "What commercial means here" that calls any use inside a company
  commercial.
- `docs/public/install/licence.md`: the same row in its table.
- renderweld.com: /licence and the /pricing FAQ ("Businesses can test for 30
  days with a free key before buying.").
- The store: an evaluation item whose keys expire after 30 days and allow one
  activation (VERIFY that a BuildBase item can carry a fixed key lifetime, as
  D-142 says its only date on a key is the expiry).

## Points for the owner and the lawyer

- Whether a business may evaluate more than once (for example once per major
  version), and how a repeat is detected.
- Whether 30 days runs from the first activation (as above) or from claiming
  the key.
- Whether output made during the evaluation may be kept for internal review
  only, as above, or must be deleted when it ends.
