/**
 * Copy for the "Spam ?" badge (order list and customer page). The count comes
 * from the backend, which applies the rules and the threshold
 * (apps/backend/src/plugins/oscar-plugin/order/spam-flag.ts) and returns 0
 * below it.
 */
export const spamFlagTooltip = (count: number) =>
  `${count} commandes de ce numéro annulées ou refusées (injoignable, faux numéro, annulée par le client, refus à la livraison)`;
