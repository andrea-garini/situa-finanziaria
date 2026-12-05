"use strict";
// Dati inventati. Si esegue con: node --test
const test = require("node:test");
const assert = require("node:assert");
const { propose } = require("../transfers.js");

let n = 0;
const tx = (account_id, booked_on, amount, extra = {}) =>
  ({ id: "t" + ++n, account_id, booked_on, amount, description: "giro", category: null, status: "da_classificare", ...extra });
const ids = (list) => list.map((p) => `${p.out.id}>${p.into.id}`).sort();

test("coppia semplice, senza avvisi", () => {
  const a = tx("A", "2026-03-01", -50), b = tx("B", "2026-03-02", "50.00");
  const [p] = propose([a, b]);
  assert.deepStrictEqual([p.out, p.into, p.days, p.warnings], [a, b, 1, []]);
});

test("stesso conto, importo diverso, oltre 3 giorni: niente", () => {
  assert.strictEqual(propose([tx("A", "2026-03-01", -50), tx("A", "2026-03-01", 50)]).length, 0);
  assert.strictEqual(propose([tx("A", "2026-03-01", -50), tx("B", "2026-03-01", 50.01)]).length, 0);
  assert.strictEqual(propose([tx("A", "2026-03-01", -50), tx("B", "2026-03-05", 50)]).length, 0);
  assert.strictEqual(propose([tx("A", "2026-02-27", -50), tx("B", "2026-03-02", 50)]).length, 1);
});

test("catena A → B → C: due coppie", () => {
  const rows = [tx("A", "2026-03-29", -142), tx("B", "2026-03-29", 142), tx("B", "2026-03-29", -142), tx("C", "2026-03-30", 142)];
  assert.deepStrictEqual(ids(propose(rows)), ids([{ out: rows[0], into: rows[1] }, { out: rows[2], into: rows[3] }]));
});

test("non perde coppie scegliendo prima la più vicina", () => {
  const o1 = tx("A", "2026-03-01", -100), o2 = tx("A", "2026-03-04", -100);
  const i1 = tx("B", "2026-03-04", 100), i2 = tx("B", "2026-03-07", 100);
  const result = propose([o1, o2, i1, i2]);
  assert.deepStrictEqual(ids(result), ids([{ out: o1, into: i1 }, { out: o2, into: i2 }]));
  assert.ok(result.every((p) => p.warnings.length));
});

test("tra due entrate sceglie la più vicina e avvisa", () => {
  const o = tx("A", "2026-03-01", -20), near = tx("B", "2026-03-01", 20), far = tx("C", "2026-03-03", 20);
  const result = propose([o, far, near]);
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].into, near);
  assert.strictEqual(result[0].warnings.length, 1);
});

test("IMMEDIATE TFR si abbina solo a un'uscita verso un conto proprio", () => {
  const own = tx("B", "2026-03-01", -5, { description: "A conto proprio: ricarica" });
  const into = tx("A", "2026-03-01", 5, { description: "IMMEDIATE TFR" });
  assert.strictEqual(propose([own, into]).length, 1);
});

test("i giri conto-deposito si abbinano solo tra loro", () => {
  const dep = tx("D", "2026-03-01", -5, { description: "Prelievo dal deposito" });
  const bank = tx("A", "2026-03-01", 5);
  assert.strictEqual(propose([dep, bank]).length, 0);
  const conto = tx("B", "2026-03-01", 5, { description: "Dal conto deposito" });
  assert.strictEqual(propose([dep, bank, conto])[0].into, conto);
});

test("Bizum e IMMEDIATE TFR da altri non si abbinano", () => {
  for (const description of ["BIZUM TRANSFER", "BIZUM TFR CHARGE", "IMMEDIATE TFR"]) {
    assert.strictEqual(propose([tx("A", "2026-03-01", -5, { description }), tx("B", "2026-03-01", 5)]).length, 0);
  }
});

test("righe già collegate o coppie rifiutate non tornano", () => {
  assert.strictEqual(propose([tx("A", "2026-03-01", -5, { transfer_id: "x" }), tx("B", "2026-03-01", 5)]).length, 0);
  const a = tx("A", "2026-03-01", -5), b = tx("B", "2026-03-01", 5);
  a.transfer_rejected = [b.id];
  assert.strictEqual(propose([a, b]).length, 0);
});

test("avviso se una categoria di spesa verrebbe sostituita; le neutre no", () => {
  const neutral = [tx("A", "2026-03-01", -5, { category: "Investimenti / Trasferimento", status: "auto" }), tx("B", "2026-03-01", 5)];
  assert.deepStrictEqual(propose(neutral)[0].warnings, []);
  const spend = [tx("A", "2026-03-01", -5, { category: "Famiglia", status: "manuale" }), tx("B", "2026-03-01", 5)];
  assert.match(propose(spend)[0].warnings[0], /Famiglia/);
});

test("contanti e commissioni non si abbinano", () => {
  for (const category of ["Contanti", "Commissioni bancarie"]) {
    assert.strictEqual(propose([tx("A", "2026-03-01", -20, { category, status: "auto" }), tx("B", "2026-03-01", 20)]).length, 0);
  }
});

test("un versamento sugli investimenti preferisce il conto investimenti", () => {
  const invest = tx("A", "2026-04-29", -100, { category: "Investimenti / Trasferimento", status: "auto" });
  const giro = tx("A", "2026-04-29", -100, { category: "Trasferimento", status: "auto" });
  const bank = tx("B", "2026-04-29", 100);
  const accounts = [{ id: "B", kind: "corrente" }, { id: "C", kind: "investimenti" }];
  assert.strictEqual(propose([invest, giro, bank], accounts)[0].out, giro);
  const fund = tx("C", "2026-04-29", 100);
  assert.deepStrictEqual(ids(propose([invest, giro, bank, fund], accounts)), ids([{ out: invest, into: fund }, { out: giro, into: bank }]));
});

test("i soldi ricevuti da altri sul Revolut conto non si abbinano", () => {
  assert.strictEqual(propose([tx("A", "2026-03-01", -42, {}), tx("B", "2026-03-01", 42, { description: "Entrata da terzi: bollette" })]).length, 0);
});
