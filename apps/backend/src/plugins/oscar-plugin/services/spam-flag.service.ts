import { Injectable } from '@nestjs/common';
import { Customer, ID, Order, RequestContext, TransactionalConnection } from '@vendure/core';
import { HistoryEntryType } from '@vendure/common/lib/generated-types';
import { OrderHistoryEntry } from '@vendure/core/dist/entity/history-entry/order-history-entry.entity';
import { SPAM_FLAG_THRESHOLD, countedReason, flaggedCount, phoneKey } from '../order/spam-flag';
import { digitsOf } from './phone-search.service';

export interface SpamCancellation {
  id: ID;
  code: string;
  cancelledAt: Date;
  reason: string;
}

/** SQL: last 9 digits of a phone column, matching `phoneKey` on the JS side. */
const keyOf = (expr: string) => `right(${digitsOf(expr)}, 9)`;

/**
 * The back-office "Spam ?" flag (see order/spam-flag.ts for the rules): orders
 * from one phone number that were cancelled or refused for a customer-side
 * reason. Counted on demand, like relatedOrderCount, so nothing is stored.
 */
@Injectable()
export class SpamFlagService {
  constructor(private connection: TransactionalConnection) {}

  /** Every counted order for this phone number, newest first, whatever the threshold. */
  async listForPhone(ctx: RequestContext, phone: string | null | undefined): Promise<SpamCancellation[]> {
    const key = phoneKey(phone);
    // An empty key would match every order without a phone number.
    if (!key) return [];

    const entries = await this.connection
      .getRepository(ctx, OrderHistoryEntry)
      .createQueryBuilder('entry')
      .innerJoinAndSelect('entry.order', 'o')
      .innerJoin('o.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
      .leftJoin('o.customer', 'cust')
      .where('entry.type = :type', { type: HistoryEntryType.ORDER_CANCELLATION })
      .andWhere(
        `(${keyOf('cust."phoneNumber"')} = :key OR ${keyOf(`(o."shippingAddress"::jsonb ->> 'phoneNumber')`)} = :key)`,
        { key },
      )
      .orderBy('entry.createdAt', 'DESC')
      .getMany();

    // Entries arrive newest first, so each order's first entry is its latest cancellation.
    const byOrder = new Map<string, { order: Order; entries: OrderHistoryEntry[] }>();
    for (const entry of entries) {
      const id = String(entry.order.id);
      const group = byOrder.get(id) ?? { order: entry.order, entries: [] };
      group.entries.push(entry);
      byOrder.set(id, group);
    }

    const result: SpamCancellation[] = [];
    for (const { order, entries: orderEntries } of byOrder.values()) {
      const field = (order.customFields as { cancellationReason?: string | null } | undefined)?.cancellationReason;
      const reason = countedReason(field, orderEntries.map(e => e.data?.reason));
      if (reason) {
        result.push({ id: order.id, code: order.code, cancelledAt: orderEntries[0].createdAt, reason });
      }
    }
    return result;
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

  /** Same phone as the duplicate badge: the customer's, else the delivery address's. */
  private async phoneOfOrder(ctx: RequestContext, orderId: ID): Promise<string | undefined> {
    const order = await this.connection
      .getRepository(ctx, Order)
      .findOne({ where: { id: orderId }, relations: ['customer'] });
    return order?.customer?.phoneNumber || order?.shippingAddress?.phoneNumber;
  }
}
