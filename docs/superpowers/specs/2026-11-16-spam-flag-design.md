# Spam flag on customers who keep cancelling — design

**Date:** 2026-11-16 · **Size:** small change (backend + back-office)

## Why

The shop owner wants customers who repeatedly cancel orders flagged, so staff notice them before spending more
calls and deliveries on them. Nearly every order is cash on delivery, so a non-serious order costs staff time and,
when it is refused at the door, the courier fee.

## Goals

- Staff see a **"Spam ?"** badge on every order (list and order page) and customer page whose phone number has
  **2 or more** counted cancellations.
- Only cancellations that point at the customer count. On the order page staff can see which orders were counted and why.

## Non-goals

- Blocking or changing anything for the customer (checkout, payment methods). The customer never sees the flag.
- Filtering or sorting the order list by "flagged" (approach B, possible follow-up).
- Staff clearing or setting the flag by hand (possible follow-up).

## Anti-goals

- Good customers flagged for the shop's own problems: out-of-stock cancellations (~400 in the last 30 days),
  duplicate orders, merged orders.
- A noticeably slower order list.

## Constraints (verified in code)

- People are identified by **phone number**, not account: guests get a placeholder email derived from their phone
  (`placeholderEmailForPhone`), and one phone can map to several Customer records. The duplicate badge already
  matches by phone (`normalizePhone` in `order/related-orders.ts`; customer phone or `shippingAddress.phoneNumber`).
- The cancellation reason lives in the order's newest `ORDER_CANCELLATION` history entry (`data.reason`); the
  `cancellationReason` custom field wins when set (`apps/backoffice/src/lib/cancellation-reason.ts`).
- Reasons are stored as `"<preset label>"` or `"<preset label> — <details>"` (`buildCancellationReason`).
  Merges store `"Fusionnée dans la commande …"`. Returns store `"Retour — <label>[ — <details>]"` (`order/returns.ts`).
- Cancellations made before the preset list existed hold free text; they count only if they happen to match a
  label exactly.

## Approaches

1. **Count on the fly**, like `relatedOrderCount`: a field resolver counts the phone's matching cancellations each
   time the back-office asks. Always correct, nothing stored, history counts from day one. **Chosen.**
2. Store a flag on the Customer, updated on cancellation plus a one-time backfill. Enables filter/sort and manual
   override, but more moving parts and drifts when one phone has several Customer records.
3. Manual flag by staff only. Not what was asked (automatic).

## Design

**What counts.** An order counts once when its cancellation reason (or any of its return reasons) starts with one of:

- `Client injoignable`
- `Faux numéro / commande non sérieuse`
- `Annulée à la demande du client`
- `Retour — Refus à la livraison` *(Claude's call: a refusal at the door is the costliest kind of spam on COD;
  drop it if the owner disagrees)*

"Starts with" means the label exactly, or the label followed by ` — ` and details. Everything else is ignored
(stock, duplicate, merged, "Autre", other return reasons). The threshold is a constant `SPAM_FLAG_THRESHOLD = 2`.
These rules live in a pure module `apps/backend/src/plugins/oscar-plugin/order/spam-flag.ts` with
`node --test` unit tests, like `related-orders.ts`.

**Backend (admin API only).**

- `Order.spamCancellationCount: Int!` — counted orders for this order's phone (this order included if it counts),
  or 0 below the threshold.
- `Customer.spamCancellationCount: Int!` — the same for the customer's own phone number.
- `spamCancellations(orderId: ID!): [SpamCancellation!]!` — the counted orders (id, code, date, reason) for the
  order page, empty below the threshold.
- An order or customer without a usable phone number counts 0. It must never match other phoneless orders.
- One service reads all `ORDER_CANCELLATION` entries of the channel in **one query per request** and indexes the
  counted orders by phone key in JS (`buildSpamIndex`), shared by every row of the order list through Vendure's
  `RequestContextCacheService`. *(Changed after review: the first version ran one full scan per list row, since no
  index covers `history_entry.type` or the phone columns.)* If that query fails, the badges are hidden for that
  request and the error is logged; the order list itself never fails because of the flag.

**Back-office.**

- Order list (`OrderTable.tsx`): red badge **« Spam ? N »** next to the order code, beside "Doublon ?". Tooltip:
  « N commandes de ce numéro annulées ou refusées (injoignable, faux numéro, annulée par le client, refus à la
  livraison) ».
- Order page: a red banner under the duplicate banner listing the counted orders (code as link, date, reason).
- Customer page: the same badge next to the existing customer badges.

*(Claude's calls: the field and query names, red for the badge so it reads differently from the amber "Doublon ?",
French wording.)*

**Labels kept in step.** *(Claude's call)* The backend is compiled with plain `tsc` (`rootDir: src`) and run as
JavaScript, and it imports nothing from `@oscar/shared`, whose package is raw TypeScript. So the backend keeps its own
copy of the three cancellation labels in `spam-flag.ts`, and the refusal label comes from `order/returns.ts`. A
back-office unit test next to `CANCELLATION_REASONS` fails if one of the three labels is renamed or removed.

**Threshold in one place.** *(Claude's call)* The count fields return 0 below the threshold, so the back-office just
shows the badge when the count is above 0 and never needs its own copy of the threshold.

## Left to the builder

- The exact SQL and whether to cache counts per phone within one request (the list asks once per row).
- Placement and styling details of the badge and banner, following the existing duplicate badge and banner.
