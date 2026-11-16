import { Args, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Customer, ID, Order, Permission, RequestContext } from '@vendure/core';
import { SpamFlagService } from '../services/spam-flag.service';

/** Admin API: the orders behind an order's "Spam ?" flag. */
@Resolver()
export class SpamFlagAdminResolver {
  constructor(private spamFlagService: SpamFlagService) {}

  @Query()
  @Allow(Permission.ReadOrder)
  spamCancellations(@Ctx() ctx: RequestContext, @Args() args: { orderId: ID }) {
    return this.spamFlagService.listForOrder(ctx, args.orderId);
  }
}

@Resolver('Order')
export class SpamFlagOrderFieldResolver {
  constructor(private spamFlagService: SpamFlagService) {}

  @ResolveField()
  @Allow(Permission.ReadOrder)
  spamCancellationCount(@Ctx() ctx: RequestContext, @Parent() order: Order) {
    return this.spamFlagService.countForOrder(ctx, order.id);
  }
}

@Resolver('Customer')
export class SpamFlagCustomerFieldResolver {
  constructor(private spamFlagService: SpamFlagService) {}

  @ResolveField()
  @Allow(Permission.ReadCustomer)
  spamCancellationCount(@Ctx() ctx: RequestContext, @Parent() customer: Customer) {
    return this.spamFlagService.countForCustomer(ctx, customer);
  }
}
