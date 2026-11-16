import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SPAM_FLAG_THRESHOLD,
  SPAM_REFUSAL_REASON,
  countedReason,
  flaggedCount,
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
