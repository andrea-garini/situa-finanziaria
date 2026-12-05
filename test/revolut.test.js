"use strict";
// Estratti inventati, con la stessa disposizione in colonne di quelli veri.
const test = require("node:test");
const assert = require("node:assert");
const { parsePages } = require("../parser-revolut.js");

const it = (str, x, y, width = 20) => ({ str, transform: [1, 0, 0, 1, x, y], width });
const row = (y, date, title, column, amount, balance, ...details) => [
  it(date, 43, y), it(date, 104, y), it(title, 166, y), it(amount, column === "out" ? 335 : 417, y), it(balance, 530, y),
  ...details.map((d, k) => it(d, 166, y - 8 - k * 6)),
];

test("Revolut conto: categorie, saldo e nessun nome nelle entrate da altri", () => {
  const page = [
    it("Estratto conto in EUR", 360, 757), it("MARIO ROSSI", 40, 689), it("Riepilogo del saldo", 40, 587),
    it("Conto (conto corrente)", 43, 529), it("0,00€", 253, 529), it("700,00€", 335, 529), it("750,00€", 417, 529), it("50,00€", 535, 529),
    ...row(370, "4 gen 2026", "Pagamento da ANNA BIANCHI", "in", "300,00€", "300,00€", "Riferimento: Alquiler Anna", "Da: ANNA BIANCHI, XX00"),
    ...row(340, "4 gen 2026", "Pagamento da MARIO ROSSI", "in", "400,00€", "700,00€", "Riferimento: bollette che mi ha dato", "anna"),
    ...row(310, "5 gen 2026", "To Proprietario Prova", "out", "700,00€", "0,00€", "Riferimento: Rent January Anna e Mario", "A: Proprietario Prova, XX00"),
    ...row(280, "6 gen 2026", "Pagamento da parte di LUCA", "in", "50,00€", "50,00€", "VERDI", "Riferimento: From Luca V"),
  ];
  const r = parsePages([page]);
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(r.rows.map((x) => [x.description, x.amount, x.category]), [
    ["Entrata da terzi: affitto", 300, null],
    ["Da conto proprio: bollette", 400, "Trasferimento"],
    ["A Proprietario Prova: affitto", -700, "Spese Casa / Bollette"],
    ["Entrata da terzi", 50, null],
  ]);
  assert.doesNotMatch(JSON.stringify(r), /anna|bianchi|luca|verdi/i);
  assert.strictEqual(r.closingBalance, 50);
});

test("Revolut risparmi: colonne, importi spezzati su due righe, interessi", () => {
  const start = (y, str) => it(str, 152, y, 160);
  const page = [
    it("Estratto conto risparmi", 326, 759), it("Saldo iniziale", 45, 559), it("1,00€", 288, 559), it("Saldo finale", 45, 472), it("2.001,02€", 288, 472),
    start(400, "Deposito sul conto"), it("25 set 2026", 45, 394), it("2.000,00", 424, 400, 30), it("2.001,00", 516, 400, 34), it("€", 454, 388, 5), it("€", 545, 388, 5),
    start(360, "Interessi netti pagati nel conto"), it("26 set 2026", 45, 354), it("0,02€", 437, 354, 22), it("2.001,02€", 515, 354, 35),
    start(320, "Interessi netti pagati nel conto"), it("27 set 2026", 45, 314), it("0,00€", 437, 314, 22), it("2.001,02€", 515, 314, 35),
  ];
  const r = parsePages([page]);
  assert.deepStrictEqual(r.warnings, []);
  assert.deepStrictEqual(r.rows.map((x) => [x.booked_on, x.amount, x.category]), [["2026-09-25", 2000, "Trasferimento"], ["2026-09-26", 0.02, "Interessi"]]);
});

test("avvisa se il saldo non torna", () => {
  const page = [it("Estratto conto in EUR", 360, 757), ...row(370, "4 gen 2026", "Qualcosa", "in", "10,00€", "99,00€")];
  assert.ok(parsePages([page]).warnings.length > 0);
});
