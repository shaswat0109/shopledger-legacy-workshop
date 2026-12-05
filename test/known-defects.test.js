var test = require('node:test');
var assert = require('node:assert/strict');

var inventory = require('../lib/inventory');
var orders = require('../lib/orders');
var dates = require('../lib/dates');
var ledger = require('../lib/ledger');
var config = require('../config');
var escapeHtml = require('../public/js/safe-html');

test('inventory permits selling the last sellable unit', function () {
  var result = inventory.check([{ id: 1, name: 'Rice', stock: 1, reserved: 0 }], [
    { id: 1, qty: 1 }
  ]);

  assert.deepEqual(result, { ok: true });
});

test('inventory aggregates duplicate order lines before checking sellable stock', function () {
  var result = inventory.check([{ id: 1, name: 'Rice', stock: 1, reserved: 0 }], [
    { id: 1, qty: 1 },
    { id: 1, qty: 1 }
  ]);

  assert.equal(result.ok, false);
});

test('inventory honors the configured backorder setting', function () {
  var previous = config.inventory.allowBackorder;
  config.inventory.allowBackorder = true;
  try {
    assert.deepEqual(inventory.check([{ id: 1, name: 'Rice', stock: 0 }], [
      { id: 1, qty: 1 }
    ]), { ok: true });
  } finally {
    config.inventory.allowBackorder = previous;
  }
});

test('cancelling an order restores physical stock once and preserves wholesale reservations', function () {
  var db = {
    products: [{ id: 1, stock: 3, reserved: 1 }],
    orders: [{
      id: 41,
      status: 'completed',
      paymentMode: 'cash',
      items: [{ id: 1, qty: 2 }]
    }]
  };

  var first = orders.cancel(db, 41, 'test cancellation');
  var second = orders.cancel(db, 41, 'repeat cancellation');

  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(db.products[0].stock, 5);
  assert.equal(db.products[0].reserved, 1);
});

test('order date filters and newest-first sorting use chronological dates', function () {
  var db = { orders: [
    { id: 1, date: '31/01/2025' },
    { id: 2, date: '01/02/2025' },
    { id: 3, date: '02/12/2024' }
  ] };

  assert.deepEqual(orders.list(db, {}).map(function (order) { return order.id; }), [2, 1, 3]);
  assert.deepEqual(orders.list(db, { from: '2025-02-01' }).map(function (order) {
    return order.id;
  }), [2]);
  assert.deepEqual(orders.list(db, { to: '2025-01-31' }).map(function (order) {
    return order.id;
  }), [1, 3]);
});

test('settlement amount strings are converted before updating ledger totals', function () {
  var db = {
    customers: [{
      id: 7,
      name: 'In-memory customer',
      openingBalance: 0,
      totalBilled: 100,
      totalSettled: 10
    }],
    nextSettlementId: 501
  };

  var result = ledger.recordSettlement(db, 7, '25.50', 'upi', 'test payment');

  assert.equal(result.ok, true);
  assert.equal(result.settlement.amount, 25.5);
  assert.equal(result.customer.totalSettled, 35.5);
  assert.equal(result.customer.balance, 64.5);
});

test('settlement rejects non-finite and non-positive amounts without changing the ledger', function () {
  var db = {
    customers: [{ id: 7, name: 'In-memory customer', totalBilled: 100, totalSettled: 10 }],
    nextSettlementId: 501
  };

  ['not-a-number', 'Infinity', 0, -1].forEach(function (amount) {
    var result = ledger.recordSettlement(db, 7, amount, 'upi', 'invalid');
    assert.equal(result.ok, false);
  });

  assert.equal(db.customers[0].totalSettled, 10);
  assert.equal(db.settlements, undefined);
  assert.equal(db.nextSettlementId, 501);
});

test('settlement rejects unsupported payment modes', function () {
  var db = {
    customers: [{ id: 7, name: 'In-memory customer', totalBilled: 100, totalSettled: 10 }],
    nextSettlementId: 501
  };

  var result = ledger.recordSettlement(db, 7, 20, 'crypto', 'unsupported');

  assert.equal(result.ok, false);
  assert.equal(db.customers[0].totalSettled, 10);
  assert.equal(db.nextSettlementId, 501);
});

test('admin export has no built-in key', function () {
  assert.equal(config.adminKey, process.env.ADMIN_KEY || '');
});

test('HTML escaping encodes markup and quote characters from customer and product data', function () {
  assert.equal(
    escapeHtml('<img src="x" onerror="alert(1)">'),
    '&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;'
  );
});
