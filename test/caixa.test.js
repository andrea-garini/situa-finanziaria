"use strict";
// Righe inventate.
const test = require("node:test");
const assert = require("node:assert");
const { parseLines, isCaixa } = require("../parser-caixa.js");

const lines = ["Account holder Mario Rossi IBAN XX00", "Item Date Amount Balance",
  "Giro uno 25/09/2026 -180,00€ 0,00€", "OWN TRANSFER 01/09/2026 +100,00€ 180,00€", "1/1"];

test("CaixaBank: movimenti, saldi e categoria", () => {
  assert.ok(isCaixa(lines));
  const r = parseLines(lines);
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(r.rows.map((x) => [x.booked_on, x.description, x.amount, x.category]),
    [["2026-09-25", "Giro uno", -180, "Trasferimento"], ["2026-09-01", "OWN TRANSFER", 100, "Trasferimento"]]);
  assert.deepStrictEqual([r.openingBalance, r.closingBalance, r.account], [80, 0, "Revolut investimenti"]);
});

test("un estratto Imagin non è CaixaBank; un saldo che non torna viene segnalato", () => {
  assert.ok(!isCaixa(["Concepto Fecha Importe Saldo"]));
  assert.ok(parseLines(["a 02/01/2026 +1,00€ 9,00€", "b 01/01/2026 +1,00€ 2,00€"]).warnings.length);
});
