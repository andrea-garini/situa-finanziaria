"use strict";
// Dati inventati.
const test = require("node:test");
const assert = require("node:assert");
const C = require("../charts.js");

const tx = (booked_on, amount, category, extra = {}) =>
  ({ booked_on, amount, category, description: "x", status: "auto", account_id: "a", ...extra });

test("trasferimenti esclusi, rimborsi sottratti, Famiglia a parte, risparmio", () => {
  const s = C.summary(C.entries([
    tx("2026-01-02", 1000, "Stipendio"), tx("2026-01-03", -300, "Spesa Alimentare"),
    tx("2026-01-04", 50, "Rimborso", { refund_category: "Spesa Alimentare" }),
    tx("2026-01-05", -200, "Trasferimento"), tx("2026-01-05", -100, "Investimenti / Trasferimento"),
    tx("2026-01-06", -80, "Famiglia"), tx("2026-01-07", 30, "Famiglia"),
    tx("2026-01-08", -9, null, { status: "da_classificare" }),
  ]));
  assert.deepStrictEqual([s.income, s.spend, s.familyOut, s.familyIn, s.saving, s.queued], [100000, 25000, 8000, 3000, 70000, 1]);
});

test("quote divise nelle loro categorie; ignorate se la riga non è più una spesa", () => {
  const splits = [{ amount: -7, category: "Ristoranti / Bar" }, { amount: -3, category: "Altro" }];
  const by = C.byCategory(C.entries([tx("2026-01-02", -10, "Ristoranti / Bar", { splits })]));
  assert.deepStrictEqual(by, [{ category: "Ristoranti / Bar", cents: 700 }, { category: "Altro", cents: 300 }]);
  assert.strictEqual(C.entries([tx("2026-01-02", -10, "Trasferimento", { splits })]).length, 0);
});

test("categoria del rimborso: scelta salvata, casa dal testo, altrimenti non assegnato", () => {
  assert.strictEqual(C.refundCategory({ description: "x", note: "Quota, bollette" }), C.HOUSE);
  assert.strictEqual(C.refundCategory({ description: "Entrata da terzi: affitto", refund_category: "Altro" }), "Altro");
  assert.strictEqual(C.refundCategory({ description: "BIZUM" }), C.UNASSIGNED);
});

test("dettaglio di Casa: affitto e bollette, con quote anticipate", () => {
  const d = C.detail(C.entries([
    tx("2026-11-03", -1000, C.HOUSE, { description: "A proprietario: affitto" }),
    tx("2026-11-05", -100, C.HOUSE, { description: "A proprietario: bollette" }),
    tx("2026-11-29", 400, "Rimborso", { note: "Quota, affitto dicembre" }),
    tx("2026-11-09", 60, "Rimborso", { note: "Quota, bollette" }),
  ]), C.HOUSE);
  assert.deepStrictEqual([d.paid, d.refunded, d.net, d.advance], [110000, 46000, 64000, 40000]);
  assert.deepStrictEqual(d.parts.map((p) => [p.label, p.cents]), [["Affitto", 60000], ["Bollette", 4000]]);
});

test("dettaglio di una categoria per esercente, rimborsi in una voce", () => {
  const d = C.detail(C.entries([
    tx("2026-01-02", -10, "Spesa Alimentare", { description: "Market" }),
    tx("2026-02-02", -20, "Spesa Alimentare", { description: "market" }),
    tx("2026-02-03", 5, "Rimborso", { refund_category: "Spesa Alimentare" }),
    tx("2026-02-04", -7, "Altro"),
  ]), "Spesa Alimentare");
  assert.deepStrictEqual(d.parts.map((p) => [p.cents, p.count]), [[3000, 2], [-500, 1]]);
  assert.strictEqual(d.net, 2500);
});

test("periodo e patrimonio", () => {
  const list = [tx("2026-01-02", 1, "Altro"), tx("2026-03-02", 1, "Altro")];
  assert.deepStrictEqual(C.periodMonths("last:2", list), ["2026-02", "2026-03"]);
  const w = C.wealth([{ id: "a" }, { id: "b" }], [{ account_id: "a", month: "2026-01-31", value: 1 }, { account_id: "b", month: "2026-01-31", value: 2 }, { account_id: "a", month: "2026-02-28", value: 3 }], ["2026-01", "2026-02", "2026-03"]);
  assert.deepStrictEqual(w.map((r) => r.total), [300, null]);
});
