"use strict";
// Abbinamento dei trasferimenti tra conti propri: stesso importo con segno opposto, conti diversi,
// al massimo 3 giorni di distanza. Qui si propongono solo le coppie: la conferma è sempre dell'utente.
// Le catene (conto A → conto B → conto C) sono due coppie distinte: ogni riga sta in una coppia sola.

(function (root) {
  const MAX_DAYS = 3;
  const NEUTRAL = ["Trasferimento", "Investimenti / Trasferimento"];
  // I Bizum si classificano sempre a mano, e i soldi ricevuti da altri non vengono da un conto proprio.
  const NEVER = /^\s*(bizum|entrata da terzi)\b/i;
  // Un IMMEDIATE TFR può venire da chiunque: si abbina solo se l'altro estratto dice
  // che il bonifico è andato a un conto proprio.
  const IMMEDIATE = /^\s*immediate tfr/i;
  const TO_OWN = /^a conto proprio\b/i;
  // I giri tra Revolut conto e deposito si abbinano solo tra loro.
  const INTERNAL = /^(verso conto deposito|dal conto deposito|versamento sul deposito|prelievo dal deposito)$/i;

  function compatible(out, into) {
    if (IMMEDIATE.test(out.description) || (IMMEDIATE.test(into.description) && !TO_OWN.test(out.description))) return false;
    return INTERNAL.test(out.description) === INTERNAL.test(into.description);
  }
  // Prelievi, versamenti di contante e commissioni non sono mai un passaggio tra conti.
  const NOT_TRANSFER = ["Contanti", "Commissioni bancarie"];

  const cents = (t) => Math.round(Number(t.amount) * 100);
  const day = (t) => Date.parse(t.booked_on + "T00:00:00Z") / 86400000;
  const isRejected = (a, b) => !!(a.transfer_rejected?.includes(b.id) || b.transfer_rejected?.includes(a.id));
  const isSpending = (t) => t.status !== "da_classificare" && !!t.category && !NEUTRAL.includes(t.category);

  function candidates(transactions, maxDays, investments) {
    const free = transactions.filter((t) => !t.transfer_id && cents(t) !== 0 && !NEVER.test(t.description) &&
      !NOT_TRANSFER.includes(t.category));
    const incoming = new Map();
    for (const t of free) {
      if (cents(t) < 0) continue;
      if (!incoming.has(cents(t))) incoming.set(cents(t), []);
      incoming.get(cents(t)).push(t);
    }
    const edges = [];
    for (const out of free) {
      if (cents(out) > 0) continue;
      for (const into of incoming.get(-cents(out)) ?? []) {
        const days = day(into) - day(out);
        if (into.account_id === out.account_id || Math.abs(days) > maxDays || isRejected(out, into) || !compatible(out, into)) continue;
        // Costo più basso = coppia più plausibile: pochi giorni, uscita prima dell'entrata, categorie neutre.
        const wrongTarget = out.category === "Investimenti / Trasferimento" && !investments.has(into.account_id);
        const cost = Math.abs(days) * 10 + (days < 0 ? 5 : 0) + (isSpending(out) ? 3 : 0) + (isSpending(into) ? 3 : 0) +
          (wrongTarget ? 1 : 0);
        edges.push({ out, into, days, cost });
      }
    }
    return edges.sort((a, b) => a.cost - b.cost || a.out.booked_on.localeCompare(b.out.booked_on) ||
      String(a.out.id).localeCompare(String(b.out.id)) || String(a.into.id).localeCompare(String(b.into.id)));
  }

  // Il maggior numero possibile di coppie e, a parità, il costo totale minimo
  // (cammini aumentanti di costo minimo: la scelta "prima la più vicina" da sola può perdere coppie).
  function bestMatching(edges) {
    const chosen = new Set();
    for (;;) {
      const busy = new Map(); // id riga -> coppia scelta
      for (const e of chosen) { busy.set(e.out.id, e); busy.set(e.into.id, e); }
      const dist = new Map();
      const via = new Map();
      for (const e of edges) if (!busy.has(e.out.id)) dist.set(e.out.id, 0);
      for (let changed = true; changed;) {
        changed = false;
        for (const e of edges) {
          const [from, to, cost] = chosen.has(e) ? [e.into.id, e.out.id, -e.cost] : [e.out.id, e.into.id, e.cost];
          if (dist.has(from) && dist.get(from) + cost < (dist.get(to) ?? Infinity)) {
            dist.set(to, dist.get(from) + cost);
            via.set(to, e);
            changed = true;
          }
        }
      }
      let end = null;
      for (const e of edges) {
        const id = e.into.id;
        if (!busy.has(id) && dist.has(id) && (end === null || dist.get(id) < dist.get(end))) end = id;
      }
      if (end === null) return [...chosen];
      for (let id = end; via.has(id);) {
        const e = via.get(id);
        if (chosen.has(e)) { chosen.delete(e); id = e.into.id; } else { chosen.add(e); id = e.out.id; }
      }
    }
  }

  // [{out, into, days, warnings}], dalla più recente. Senza avvisi = coppia senza dubbi.
  function propose(transactions, accounts = [], maxDays = MAX_DAYS) {
    const investments = new Set(accounts.filter((a) => a.kind === "investimenti").map((a) => a.id));
    const edges = candidates(transactions, maxDays, investments);
    const options = new Map();
    for (const e of edges) for (const id of [e.out.id, e.into.id]) options.set(id, (options.get(id) ?? 0) + 1);
    return bestMatching(edges).map((e) => {
      const warnings = [];
      if (options.get(e.out.id) > 1 || options.get(e.into.id) > 1) warnings.push("Ci sono altri abbinamenti possibili con lo stesso importo.");
      if (e.days < 0) warnings.push("L'entrata ha una data precedente all'uscita.");
      for (const t of [e.out, e.into]) {
        if (!isSpending(t)) continue;
        const amount = cents(t) < 0 ? "L'uscita" : "L'entrata";
        warnings.push(t.splits
          ? `${amount} è divisa tra più categorie: la divisione resta com'è.`
          : `${amount} è in “${t.category}”: diventerà “Trasferimento”.`);
      }
      return { out: e.out, into: e.into, days: e.days, warnings };
    }).sort((a, b) => b.out.booked_on.localeCompare(a.out.booked_on));
  }

  const api = { propose, MAX_DAYS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Transfers = api;
})(typeof window !== "undefined" ? window : globalThis);
