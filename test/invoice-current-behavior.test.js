var test = require('node:test');
var assert = require('node:assert/strict');

var pricing = require('../lib/pricing');
var invoice = require('../lib/invoice');
var reports = require('../lib/reports');

function riceOrder(overrides) {
  var items = [{
    id: 1,
    sku: 'RICE-1',
    name: 'Rice',
    hsn: '1006',
    price: 1000,
    qty: 1
  }];
  var coupon = (overrides && overrides.coupon) || '';
  var totals = pricing.computeTotals(items, coupon);

  return Object.assign({
    id: 1001,
    date: '05/12/2026',
    customer: 'In-memory customer',
    status: 'completed',
    items: items,
    coupon: coupon,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  }, overrides || {});
}

test('invoice matches the amount and GST breakdown recorded when an HSN-priced order uses a coupon', function () {
  var order = riceOrder({ coupon: 'WELCOME' });
  var printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    discount: printed.discount,
    tax: printed.tax,
    cgst: printed.cgst,
    sgst: printed.sgst,
    total: printed.total,
    gstPercent: printed.rows[0].gstPercent,
    lineTax: printed.rows[0].lineTax
  }, {
    discount: order.discount,
    tax: order.tax,
    cgst: 23.75,
    sgst: 23.75,
    total: order.total,
    gstPercent: 5,
    lineTax: 47.5
  });
});

test('invoice figures use the same HSN GST slab as order pricing', function () {
  var order = riceOrder();
  var ledger = pricing.computeTotals(order.items, order.coupon);
  var printed = invoice.computeInvoiceFigures(order);

  assert.equal(ledger.tax, 50);
  assert.equal(ledger.cgst, 25);
  assert.equal(ledger.sgst, 25);
  assert.equal(ledger.total, 1050);

  assert.equal(printed.rows[0].gstPercent, 5);
  assert.equal(printed.tax, ledger.tax);
  assert.equal(printed.cgst, ledger.cgst);
  assert.equal(printed.sgst, ledger.sgst);
  assert.equal(printed.total, ledger.total);
});

test('invoice and order pricing apply coupon discount before calculating GST', function () {
  var items = [{ id: 1, name: 'Rice', hsn: '1006', price: 1000, qty: 1 }];
  var ledger = pricing.computeTotals(items, 'WELCOME');
  var printed = invoice.computeInvoiceFigures(Object.assign(riceOrder(), {
    coupon: 'WELCOME',
    items: items,
    subtotal: ledger.subtotal,
    discount: ledger.discount,
    tax: ledger.tax,
    total: ledger.total
  }));

  assert.deepEqual(
    { discount: ledger.discount, tax: ledger.tax, total: ledger.total },
    { discount: 50, tax: 47.5, total: 997.5 }
  );
  assert.deepEqual(
    { discount: printed.discount, tax: printed.tax, total: printed.total },
    { discount: 50, tax: 47.5, total: 997.5 }
  );
  assert.equal(printed.rows[0].lineTax, 47.5);
});

test('invoice applies percentage coupon caps and matches the order GST and total', function () {
  var items = [{ id: 1, name: 'Rice', hsn: '1006', price: 5000, qty: 1 }];
  var ledger = pricing.computeTotals(items, 'WELCOME');
  var order = {
    id: 1002,
    status: 'completed',
    items: items,
    coupon: 'WELCOME',
    subtotal: ledger.subtotal,
    discount: ledger.discount,
    tax: ledger.tax,
    total: ledger.total
  };
  var printed = invoice.computeInvoiceFigures(order);

  assert.equal(ledger.discount, 100);
  assert.equal(ledger.tax, 245);
  assert.equal(ledger.total, 5145);
  assert.equal(printed.discount, 100);
  assert.equal(printed.tax, 245);
  assert.equal(printed.cgst, 122.5);
  assert.equal(printed.sgst, 122.5);
  assert.equal(printed.total, 5145);
});

test('reconciliation matches order totals and omits cancelled orders', function () {
  var active = riceOrder();
  var cancelled = Object.assign({}, riceOrder(), { id: 1003, status: 'cancelled' });
  var result = reports.getGstReconciliation({ orders: [active, cancelled] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.totalDelta, 0);
  assert.deepEqual(result.rows.map(function (row) {
    return {
      orderId: row.orderId,
      ledgerTax: row.ledgerTax,
      invoiceTax: row.invoiceTax,
      ledgerTotal: row.ledgerTotal,
      invoiceTotal: row.invoiceTotal,
      delta: row.delta,
      matched: row.matched
    };
  }), [{
    orderId: 1001,
    ledgerTax: 50,
    invoiceTax: 50,
    ledgerTotal: 1050,
    invoiceTotal: 1050,
    delta: 0,
    matched: true
  }]);
});
