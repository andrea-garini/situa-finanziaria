"use strict";
// Dati inventati.
const test = require("node:test");
const assert = require("node:assert");
const B = require("../balances.js");

const row = (account_id, booked_on, amount, running_balance, source = "imagin") =>
  ({ account_id, booked_on, amount, running_balance, dedupe_key: `${source}:${booked_on}:${amount}` });
const accounts = [{ id: "i", name: "Imagin" }, { id: "n", name: "Intesa San Paolo" }, { id: "d", name: "Revolut investimenti" }];

test("riconosce il conto dall'estratto", () => {
  assert.strictEqual(B.accountFor({ bank: "CaixaBank" }, accounts).id, "d");
  assert.strictEqual(B.accountFor({ bank: "Intesa" }, accounts).id, "n");
  assert.strictEqual(B.accountFor({ bank: "Revolut conto" }, accounts), null);
});

test("saldo progressivo: saldo iniziale, mese senza movimenti, righe a mano ignorate", () => {
  const tx = [row("i", "2026-03-02", -5, 105), row("i", "2026-01-10", 10, 110), row("i", "2026-04-01", 1, 106),
    row("i", "2026-01-11", -99, null, "manual")];
  const s = B.series(accounts[0], tx, []);
  assert.deepStrictEqual([s.at("2026-01-31"), s.at("2026-02-28"), s.at("2026-03-31"), s.at("2026-04-30")], [11000, 11000, 10500, 10600]);
  assert.strictEqual(s.gap, null);
});

test("deposito più vecchio conto CaixaBank", () => {
  const tx = [row("d", "2026-02-26", 50, 150, "caixa"), row("d", "2026-09-25", -150, 0, "caixa"), row("d", "2026-09-25", 150, 150.3, "revolutdep")];
  const s = B.series(accounts[2], tx, []);
  assert.deepStrictEqual([s.at("2026-01-31"), s.at("2026-02-28"), s.at("2026-09-30")], [10030, 15030, 15030]);
});

test("Intesa: parte dal primo saldo salvato, avanti e indietro", () => {
  const tx = [row("n", "2026-01-05", -10, null, "intesa"), row("n", "2026-02-05", 3, null, "intesa"), row("n", "2026-03-05", -1, null, "intesa")];
  const s = B.series(accounts[1], tx, [{ account_id: "n", month: "2026-02-28", value: "50.00" }]);
  assert.deepStrictEqual([s.at("2026-01-31"), s.at("2026-02-28"), s.at("2026-03-31")], [4700, 5000, 4900]);
});

test("aggiorna solo mesi conclusi, conti caricati e saldi cambiati", () => {
  const tx = [row("i", "2026-01-10", 10, 110), row("i", "2026-02-10", 5, 115), row("i", "2026-03-02", -5, 110),
    row("n", "2026-01-05", -10, null, "intesa")];
  const balances = [{ account_id: "i", month: "2026-01-31", value: "110.00" }, { account_id: "n", month: "2026-01-31", value: "20.00" }];
  const r = B.updates({ accounts, transactions: tx, balances, accountIds: ["i"], through: "2026-03-02", today: "2026-03-05" });
  assert.deepStrictEqual(r, { rows: [{ account_id: "i", month: "2026-02-28", value: 115 }], warnings: [] });
  // Un conto caricato insieme agli altri, ma fermo da mesi, riporta il saldo.
  const idle = B.updates({ accounts, transactions: tx, balances, accountIds: ["n"], through: "2026-03-02", today: "2026-03-05" });
  assert.deepStrictEqual(idle.rows, [{ account_id: "n", month: "2026-02-28", value: 20 }]);
});

test("periodo mancante: avvisa e non salva da lì in poi", () => {
  const tx = [row("i", "2026-01-10", 10, 110), row("i", "2026-03-10", -5, 300)];
  const r = B.updates({ accounts, transactions: tx, balances: [], accountIds: ["i"], through: "2026-03-10", today: "2026-04-05" });
  assert.deepStrictEqual(r.rows.map((x) => x.month), ["2026-01-31", "2026-02-28"]);
  assert.match(r.warnings[0], /10\/03\/2026/);
});

test("storico: totale parziale se manca un conto", () => {
  const [r] = B.history(accounts, [{ account_id: "i", month: "2026-11-30", value: "0.10" }]);
  assert.deepStrictEqual([r.values, r.complete, r.total], [[0.1, null, null], false, 0.1]);
});

test("conto che torna al saldo iniziale: il punto di partenza viene dal saldo salvato", () => {
  const tx = [row("i", "2026-01-10", 10, 60), row("i", "2026-02-10", -10, 50)];
  const s = B.series(accounts[0], tx, [{ account_id: "i", month: "2026-01-31", value: "60.00" }]);
  assert.deepStrictEqual([s.at("2025-12-31"), s.at("2026-01-31"), s.at("2026-02-28"), s.gap], [5000, 6000, 5000, null]);
  const flat = B.series(accounts[0], [row("i", "2026-01-04", 7, 7), row("i", "2026-01-04", -7, 0), row("i", "2026-03-01", 2, 2), row("i", "2026-03-02", -2, 0)], []);
  assert.deepStrictEqual([flat.at("2026-01-31"), flat.at("2026-03-01"), flat.gap], [0, 200, null]);
});

test("date non in ordine di saldo: nessun falso periodo mancante", () => {
  // Il movimento datato 3 è stato registrato prima di quello datato 2.
  const s = B.series(accounts[0], [row("i", "2026-01-01", 5, 105), row("i", "2026-01-03", -1, 104), row("i", "2026-01-02", -2, 102)], []);
  assert.deepStrictEqual([s.at("2026-01-02"), s.at("2026-01-31"), s.gap], [10300, 10200, null]);
});
