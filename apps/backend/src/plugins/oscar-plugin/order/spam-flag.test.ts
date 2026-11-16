import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SPAM_FLAG_THRESHOLD,
  SPAM_REFUSAL_REASON,
  type CancellationRow,
  buildSpamIndex,
  countedReason,
  flaggedCount,
  orEmptyIndex,
  phoneKey,
  spamReasonLabel,
} from './spam-flag';

test('counts the three customer-side cancellation labels, alone or with details', () => {
  assert.equal(spamReasonLabel('Client injoignable'), 'Client injoignable');
  assert.equal(spamReasonLabel('Client injoignable — 3 appels sans réponse'), 'Client injoignable');
  assert.equal(spamReasonLabel('  Faux numéro / commande non sérieuse  '), 'Faux numéro / commande non sérieuse');
  assert.equal(spamReasonLabel('Annulée à la demande du client — a trouvé moins cher'), 'Annulée à la demande du client');
});

test('counts a refusal at the door', () => {
  assert.equal(SPAM_REFUSAL_REASON, 'Retour — Refus à la livraison');
  assert.equal(spamReasonLabel('Retour — Refus à la livraison'), SPAM_REFUSAL_REASON);
  assert.equal(spamReasonLabel('Retour — Refus à la livraison — colis non récupéré'), SPAM_REFUSAL_REASON);
});

test('ignores shop-side and other reasons', () => {
  for (const r of [
    'Article ou taille non disponible',
    'Commande en double',
    'Fusionnée dans la commande ABC123',
    'Autre — Client injoignable',
    'Client injoignable?',
    'Retour — Taille ne convient pas',
    "Retour — Le client a changé d'avis",
    '',
    null,
    undefined,
  ]) {
    assert.equal(spamReasonLabel(r), null, String(r));
  }
});

test('an order counts once, from the field or any history reason', () => {
  assert.equal(
    countedReason(null, ['Article ou taille non disponible', 'Retour — Refus à la livraison']),
    'Retour — Refus à la livraison',
  );
  assert.equal(countedReason('Client injoignable', ['Retour — Refus à la livraison']), 'Client injoignable');
  assert.equal(countedReason(null, [undefined, 42, 'Commande en double']), null);
});

test('phoneKey matches any formatting of the same number and never matches an empty number', () => {
  for (const p of ['0555 12 34 56', '+213 555 12 34 56', '00213555123456', '555123456']) {
    assert.equal(phoneKey(p), '555123456', p);
  }
  assert.equal(phoneKey(''), '');
  assert.equal(phoneKey(null), '');
  assert.equal(phoneKey('12'), '');
});

test('flaggedCount hides counts below the threshold', () => {
  assert.equal(SPAM_FLAG_THRESHOLD, 2);
  assert.deepEqual([0, 1, 2, 5].map(flaggedCount), [0, 0, 2, 5]);
});

const row = (o: Omit<Partial<CancellationRow>, 'createdAt'> & { orderId: string; createdAt: string }): CancellationRow => ({
  code: `C${o.orderId}`,
  customField: null,
  reason: null,
  customerPhone: null,
  shippingPhone: null,
  ...o,
  createdAt: new Date(o.createdAt),
});

test('buildSpamIndex groups orders by phone across formats and counts each order once', () => {
  // Rows arrive newest first, as the service queries them.
  const index = buildSpamIndex([
    row({ orderId: '1', createdAt: '2026-11-05', reason: 'Annulée à la demande du client', customerPhone: '0555 12 34 56' }),
    row({ orderId: '1', createdAt: '2026-11-03', reason: 'Retour — Refus à la livraison', customerPhone: '0555 12 34 56' }),
    row({ orderId: '2', createdAt: '2026-11-02', reason: 'Client injoignable', shippingPhone: '+213 555 12 34 56' }),
    row({ orderId: '3', createdAt: '2026-11-01', reason: 'Article ou taille non disponible', customerPhone: '0555123456' }),
  ]);
  assert.deepEqual(index.get('555123456')?.map(c => c.id), ['1', '2']);
});

test('buildSpamIndex never indexes an order without a usable phone', () => {
  const index = buildSpamIndex([
    row({ orderId: '1', createdAt: '2026-11-02', reason: 'Client injoignable' }),
    row({ orderId: '2', createdAt: '2026-11-01', reason: 'Client injoignable', customerPhone: '12' }),
  ]);
  assert.equal(index.size, 0);
});

test('buildSpamIndex dates each order by the entry that counted', () => {
  const index = buildSpamIndex([
    row({ orderId: '1', createdAt: '2026-12-05', reason: 'Retour — Taille ne convient pas', customerPhone: '0555123456' }),
    row({ orderId: '1', createdAt: '2026-12-01', reason: 'Retour — Refus à la livraison', customerPhone: '0555123456' }),
  ]);
  const [only] = index.get('555123456') ?? [];
  assert.equal(only.reason, 'Retour — Refus à la livraison');
  assert.equal(only.cancelledAt.toISOString(), new Date('2026-12-01').toISOString());
});

test('buildSpamIndex lists an order under each of its phones, once per phone', () => {
  const index = buildSpamIndex([
    row({ orderId: '1', createdAt: '2026-11-02', reason: 'Client injoignable', customerPhone: '0555000001', shippingPhone: '0555000002' }),
    row({ orderId: '2', createdAt: '2026-11-01', reason: 'Client injoignable', customerPhone: '0555000001', shippingPhone: '+213555000001' }),
  ]);
  assert.deepEqual(index.get('555000001')?.map(c => c.id), ['1', '2']);
  assert.deepEqual(index.get('555000002')?.map(c => c.id), ['1']);
});

test('orEmptyIndex returns an empty index and reports the error when loading fails', async () => {
  const errors: unknown[] = [];
  const index = await orEmptyIndex(async () => {
    throw new Error('pool timeout');
  }, err => errors.push(err));
  assert.equal(index.size, 0);
  assert.equal(errors.length, 1);
});
