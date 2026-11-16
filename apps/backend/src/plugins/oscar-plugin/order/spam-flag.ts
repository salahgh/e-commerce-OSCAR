import { normalizePhone } from './related-orders';
import { RETURN_PREFIX, reasonLabel } from './returns';

/**
 * Rules behind the back-office "Spam ?" flag, free of Vendure imports so they
 * can be unit-tested without a database.
 *
 * A phone number is flagged once enough of its orders were cancelled or refused
 * for a reason that points at the customer: unreachable, fake number, cancelled
 * at their request, or refused at the door. Shop-side reasons (out of stock,
 * duplicates, merges) never count: about 400 orders a month are cancelled for
 * stock alone, and those customers did nothing wrong.
 *
 * The three cancellation labels mirror CANCELLATION_REASONS in
 * apps/backoffice/src/lib/cancellation-reason.ts (the back-office cannot share
 * code with this tsc-built backend); a back-office test fails if one is renamed.
 */

/** Counted orders from one phone number needed before the flag shows. */
export const SPAM_FLAG_THRESHOLD = 2;

export const SPAM_CANCELLATION_LABELS = [
  'Client injoignable',
  'Faux numéro / commande non sérieuse',
  'Annulée à la demande du client',
] as const;

/** A return recorded as "refused at delivery" (see returns.ts). */
export const SPAM_REFUSAL_REASON = `${RETURN_PREFIX}${reasonLabel('REFUSED')}`;

const COUNTED_LABELS: readonly string[] = [...SPAM_CANCELLATION_LABELS, SPAM_REFUSAL_REASON];

/**
 * The counted label a stored reason starts with, or null. Reasons are stored as
 * "<label>" or "<label> — <details>"; anything else (including a label quoted
 * inside other text) does not count.
 */
export function spamReasonLabel(stored: string | null | undefined): string | null {
  const text = (stored ?? '').trim();
  if (!text) return null;
  return COUNTED_LABELS.find(label => text === label || text.startsWith(`${label} — `)) ?? null;
}

/**
 * The reason an order counts for, or null. The order's custom field is checked
 * first, then its cancellation history reasons in the order given; an order
 * counts once however many of its reasons match.
 */
export function countedReason(
  customField: string | null | undefined,
  entryReasons: ReadonlyArray<unknown>,
): string | null {
  for (const reason of [customField, ...entryReasons]) {
    if (typeof reason === 'string' && spamReasonLabel(reason)) return reason.trim();
  }
  return null;
}

/** Last 9 digits of the normalized number ("555123456"), or '' when there is no usable number. */
export function phoneKey(raw: string | null | undefined): string {
  return normalizePhone(raw).slice(-9);
}

/** The count to show: itself once it reaches the threshold, 0 below it. */
export function flaggedCount(count: number): number {
  return count >= SPAM_FLAG_THRESHOLD ? count : 0;
}

/** One ORDER_CANCELLATION history entry with what is needed to judge and key it. */
export interface CancellationRow {
  orderId: string;
  code: string;
  /** The order's `cancellationReason` custom field. */
  customField: string | null;
  createdAt: Date;
  /** `data.reason` of the history entry (unchecked JSON). */
  reason: unknown;
  customerPhone: string | null;
  shippingPhone: string | null;
}

export interface SpamCancellationEntry {
  id: string;
  code: string;
  cancelledAt: Date;
  reason: string;
}

/** Counted orders per phone key, each order once per key. */
export type SpamIndex = Map<string, SpamCancellationEntry[]>;

/**
 * Groups cancellation entries (newest first) by order, keeps the orders that
 * count, and lists each under the key of its customer phone and of its delivery
 * phone, as the duplicate badge matches orders. Built once per request so the
 * order list costs one query, not one per row.
 */
export function buildSpamIndex(rows: ReadonlyArray<CancellationRow>): SpamIndex {
  const byOrder = new Map<string, CancellationRow[]>();
  for (const row of rows) {
    const entries = byOrder.get(row.orderId);
    if (entries) entries.push(row);
    else byOrder.set(row.orderId, [row]);
  }

  const index: SpamIndex = new Map();
  for (const [orderId, entries] of byOrder) {
    const [newest] = entries;
    // The custom field has no date of its own; otherwise date the order by the entry that counted.
    const fromField = countedReason(newest.customField, []);
    const match = fromField
      ? { reason: fromField, at: newest.createdAt }
      : entries
          .map(e => ({ reason: countedReason(null, [e.reason]), at: e.createdAt }))
          .find((m): m is { reason: string; at: Date } => m.reason !== null);
    if (!match) continue;

    const item: SpamCancellationEntry = { id: orderId, code: newest.code, cancelledAt: match.at, reason: match.reason };
    const keys = new Set([phoneKey(newest.customerPhone), phoneKey(newest.shippingPhone)]);
    keys.delete('');
    for (const key of keys) {
      const list = index.get(key);
      if (list) list.push(item);
      else index.set(key, [item]);
    }
  }
  return index;
}

/** The index, or an empty one when loading fails: a broken badge must never take the order list down. */
export async function orEmptyIndex(
  load: () => Promise<SpamIndex>,
  onError: (err: unknown) => void,
): Promise<SpamIndex> {
  try {
    return await load();
  } catch (err) {
    onError(err);
    return new Map();
  }
}
