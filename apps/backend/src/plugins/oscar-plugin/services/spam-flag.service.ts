import { Injectable } from '@nestjs/common';
import {
  Customer,
  ID,
  Logger,
  Order,
  RequestContext,
  RequestContextCacheService,
  TransactionalConnection,
} from '@vendure/core';
import { HistoryEntryType } from '@vendure/common/lib/generated-types';
import { OrderHistoryEntry } from '@vendure/core/dist/entity/history-entry/order-history-entry.entity';
import {
  SPAM_FLAG_THRESHOLD,
  type CancellationRow,
  type SpamCancellationEntry,
  type SpamIndex,
  buildSpamIndex,
  flaggedCount,
  orEmptyIndex,
  phoneKey,
} from '../order/spam-flag';

export type SpamCancellation = SpamCancellationEntry;

const loggerCtx = 'SpamFlagService';
const INDEX_CACHE_KEY = Symbol('spamFlagIndex');

interface RawRow {
  orderId: number | string;
  code: string;
  customField: string | null;
  createdAt: Date;
  data: string | null;
  customerPhone: string | null;
  shippingPhone: string | null;
}

/** `data` is a simple-json text column; a malformed value just has no reason. */
function reasonOf(data: string | null): unknown {
  try {
    return data ? (JSON.parse(data) as { reason?: unknown })?.reason : null;
  } catch {
    return null;
  }
}

/**
 * The back-office "Spam ?" flag (see order/spam-flag.ts for the rules): orders
 * from one phone number that were cancelled or refused for a customer-side
 * reason. Counted on demand, like relatedOrderCount, so nothing is stored.
 *
 * The order list asks for a count on every row, so all cancellation entries are
 * read in ONE query per request and indexed by phone key (the cache shares the
 * pending promise between the rows' resolvers).
 */
@Injectable()
export class SpamFlagService {
  constructor(
    private connection: TransactionalConnection,
    private requestCache: RequestContextCacheService,
  ) {}

  /** Every counted order for this phone number, newest first, whatever the threshold. */
  async listForPhone(ctx: RequestContext, phone: string | null | undefined): Promise<SpamCancellation[]> {
    const key = phoneKey(phone);
    if (!key) return [];
    return (await this.index(ctx)).get(key) ?? [];
  }

  /** The counted orders behind this order's flag; empty below the threshold. */
  async listForOrder(ctx: RequestContext, orderId: ID): Promise<SpamCancellation[]> {
    const list = await this.listForPhone(ctx, await this.phoneOfOrder(ctx, orderId));
    return list.length >= SPAM_FLAG_THRESHOLD ? list : [];
  }

  async countForOrder(ctx: RequestContext, orderId: ID): Promise<number> {
    return flaggedCount((await this.listForPhone(ctx, await this.phoneOfOrder(ctx, orderId))).length);
  }

  async countForCustomer(ctx: RequestContext, customer: Customer): Promise<number> {
    return flaggedCount((await this.listForPhone(ctx, customer.phoneNumber)).length);
  }

  private index(ctx: RequestContext): Promise<SpamIndex> {
    return this.requestCache.get(ctx, INDEX_CACHE_KEY, () =>
      orEmptyIndex(
        () => this.loadIndex(ctx),
        err => Logger.error(`Spam flag index failed, badges hidden for this request: ${String(err)}`, loggerCtx),
      ),
    );
  }

  private async loadIndex(ctx: RequestContext): Promise<SpamIndex> {
    const raw = await this.connection
      .getRepository(ctx, OrderHistoryEntry)
      .createQueryBuilder('entry')
      .innerJoin('entry.order', 'o')
      .innerJoin('o.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
      .leftJoin('o.customer', 'cust')
      .select('o.id', 'orderId')
      .addSelect('o.code', 'code')
      .addSelect('o."customFieldsCancellationreason"', 'customField')
      .addSelect('entry."createdAt"', 'createdAt')
      .addSelect('entry.data', 'data')
      .addSelect('cust."phoneNumber"', 'customerPhone')
      .addSelect(`(o."shippingAddress"::jsonb ->> 'phoneNumber')`, 'shippingPhone')
      .where('entry.type = :type', { type: HistoryEntryType.ORDER_CANCELLATION })
      .orderBy('entry.createdAt', 'DESC')
      .getRawMany<RawRow>();

    const rows: CancellationRow[] = raw.map(r => ({
      orderId: String(r.orderId),
      code: r.code,
      customField: r.customField,
      createdAt: r.createdAt,
      reason: reasonOf(r.data),
      customerPhone: r.customerPhone,
      shippingPhone: r.shippingPhone,
    }));
    return buildSpamIndex(rows);
  }

  /** Same phone as the duplicate badge: the customer's, else the delivery address's. */
  private async phoneOfOrder(ctx: RequestContext, orderId: ID): Promise<string | undefined> {
    const order = await this.connection
      .getRepository(ctx, Order)
      .findOne({ where: { id: orderId }, relations: ['customer'] });
    return order?.customer?.phoneNumber || order?.shippingAddress?.phoneNumber;
  }
}
