"use strict";
// Calcoli della scheda "Grafici", in centesimi. Nessun accesso alla pagina o al database.
// - Trasferimento e Investimenti / Trasferimento non contano; la coda resta fuori.
// - Entrate: Stipendio, Vendite, Interessi.
// - Famiglia è un blocco separato, ma riduce il risparmio.
// - I Rimborsi si sottraggono dalla categoria rimborsata (nel mese in cui arrivano).
// - Le righe divise (splits) contano nelle categorie delle quote.
// - Gli storni (importi positivi in una categoria di spesa) la riducono.

(function (root) {
  const HOUSE = "Spese Casa / Bollette";
  const UNASSIGNED = "Non assegnato";
  const NEUTRAL = ["Trasferimento", "Investimenti / Trasferimento"];
  const INCOME = ["Stipendio", "Vendite", "Interessi"];
  const NOT_SPENDING = [...NEUTRAL, ...INCOME, "Famiglia", "Rimborso"];

  const cents = (v) => Math.round(Number(v) * 100);
  const text = (t) => `${t.description} ${t.note ?? ""}`.toLowerCase();

  // Categoria da cui si sottrae un rimborso: la scelta salvata, altrimenti Casa se il testo parla
  // di affitto o bollette, altrimenti non assegnato.
  function refundCategory(t) {
    if (t.refund_category) return t.refund_category;
    return /affitto|bollett/.test(text(t)) ? HOUSE : UNASSIGNED;
  }

  const validSplits = (t) => Array.isArray(t.splits) && t.splits.length > 0 &&
    !NOT_SPENDING.includes(t.category) &&
    t.splits.reduce((s, p) => s + cents(p.amount), 0) === cents(t.amount);

  // Una voce per movimento (o per quota). Per le spese e per Famiglia il segno positivo è un'uscita.
  function entries(transactions) {
    const out = [];
    for (const t of transactions) {
      const add = (kind, category, value) => out.push({ month: t.booked_on.slice(0, 7), account: t.account_id, kind, category, cents: value, tx: t });
      if (t.status === "da_classificare" || !t.category) add("coda", null, cents(t.amount));
      else if (NEUTRAL.includes(t.category)) continue;
      else if (INCOME.includes(t.category)) add("entrata", t.category, cents(t.amount));
      else if (t.category === "Famiglia") add("famiglia", t.category, -cents(t.amount));
      else if (t.category === "Rimborso") add("spesa", refundCategory(t), -cents(t.amount));
      else if (validSplits(t)) for (const p of t.splits) add("spesa", p.category, -cents(p.amount));
      else add("spesa", t.category, -cents(t.amount));
    }
    return out;
  }

  const total = (list) => list.reduce((s, e) => s + e.cents, 0);

  // Categorie di spesa dalla più alta; "Non assegnato" sempre in fondo.
  function byCategory(list) {
    const map = new Map();
    for (const e of list) if (e.kind === "spesa") map.set(e.category, (map.get(e.category) ?? 0) + e.cents);
    return [...map].map(([category, value]) => ({ category, cents: value }))
      .sort((a, b) => (a.category === UNASSIGNED) - (b.category === UNASSIGNED) || b.cents - a.cents);
  }

  function summary(list) {
    const of = (kind) => list.filter((e) => e.kind === kind);
    const family = of("famiglia");
    const spend = total(of("spesa"));
    const income = total(of("entrata"));
    const familyNet = total(family);
    return {
      spend, income, familyNet,
      familyOut: total(family.filter((e) => e.cents > 0)),
      familyIn: Math.abs(total(family.filter((e) => e.cents < 0))),
      saving: income - spend - familyNet,
      queued: of("coda").length,
    };
  }

  function monthsBetween(first, last) {
    const months = [];
    for (let m = first; m <= last;) {
      months.push(m);
      const [y, n] = m.split("-").map(Number);
      m = new Date(Date.UTC(y, n, 1)).toISOString().slice(0, 7);
    }
    return months;
  }

  // Mesi del periodo scelto: "y:2026", "last:3", "m:2026-11" oppure "all".
  function periodMonths(period, transactions) {
    const found = transactions.map((t) => t.booked_on.slice(0, 7)).sort();
    if (!found.length) return [];
    const all = monthsBetween(found[0], found.at(-1));
    const [type, value] = period.split(":");
    if (type === "y") return all.filter((m) => m.startsWith(value));
    if (type === "m") return all.filter((m) => m === value);
    if (type === "last") return all.slice(-Number(value));
    return all;
  }

  // Patrimonio a fine mese dai saldi salvati. total è null se manca il saldo di un conto richiesto.
  function wealth(accounts, balances, months) {
    return months.map((month) => {
      const values = accounts.map((a) => {
        const b = balances.find((x) => x.account_id === a.id && x.month.startsWith(month));
        return b ? cents(b.value) : null;
      });
      return { month, values, total: values.some((v) => v === null) ? null : values.reduce((s, v) => s + v, 0) };
    }).filter((r) => r.values.some((v) => v !== null));
  }

  const MONTH_NAMES = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

  // Quota che nomina un mese successivo a quello in cui è arrivata (es. affitto di dicembre pagato a novembre).
  function isAdvance(t) {
    const month = Number(t.booked_on.slice(5, 7));
    const named = MONTH_NAMES.findIndex((n) => new RegExp(`\\b${n}\\b`).test((t.note ?? "").toLowerCase())) + 1;
    const ahead = (named - month + 12) % 12;
    return named > 0 && ahead > 0 && ahead <= 6;
  }

  const houseKind = (t) => (/bollett/.test(text(t)) ? "bollette" : /affitto|\brenta?\b|months? anticip/.test(text(t)) ? "affitto" : "altro");

  // Dettaglio di una categoria: pagato, rimborsato (o stornato), netto e le voci che lo compongono.
  // Casa si divide in affitto, bollette e altro; le altre categorie per descrizione (esercente).
  function detail(list, category, keyOf = (d) => d.toLowerCase()) {
    const rows = list.filter((e) => (category === "Famiglia" ? e.kind === "famiglia" : e.kind === "spesa" && e.category === category));
    const groups = new Map();
    for (const e of rows) {
      let key, label;
      if (category === HOUSE) key = label = { affitto: "Affitto", bollette: "Bollette", altro: "Altro in questa categoria" }[houseKind(e.tx)];
      else if (e.tx.category === "Rimborso") key = label = "Rimborsi";
      else { key = keyOf(e.tx.description); label = e.tx.description; }
      const g = groups.get(key) ?? { label, cents: 0, count: 0 };
      g.cents += e.cents;
      g.count += 1;
      groups.set(key, g);
    }
    const paid = total(rows.filter((e) => e.cents > 0));
    const net = total(rows);
    const parts = [...groups.values()].sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
    const advance = category === HOUSE ? -total(rows.filter((e) => e.tx.category === "Rimborso" && isAdvance(e.tx))) : 0;
    return { rows, paid, refunded: paid - net, net, parts, advance };
  }

  const api = { detail, HOUSE, UNASSIGNED, INCOME, NOT_SPENDING, refundCategory, entries, total, byCategory, summary, periodMonths, wealth };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Charts = api;
})(typeof window !== "undefined" ? window : globalThis);
