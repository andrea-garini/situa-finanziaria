"use strict";
// Saldi dei conti, calcolati dai movimenti importati dagli estratti: nessun dato da scrivere a mano.
// - Imagin, Revolut, deposito e CaixaBank hanno il saldo progressivo: si parte dal saldo iniziale.
// - Intesa non lo scrive: si parte dal primo saldo di fine mese già salvato.
// I movimenti inseriti a mano non entrano nel calcolo. Qui solo calcoli, in centesimi.

(function (root) {
  const cents = (v) => Math.round(Number(v) * 100);
  const sum = (rows) => rows.reduce((s, r) => s + cents(r.amount), 0);
  const fromStatement = (r) => !r.dedupe_key.startsWith("manual:");

  // "2026-11" -> "2026-11-30"
  function monthEnd(month) {
    const [y, m] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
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

  // Ruolo di un conto, dal nome.
  function roleOf(name) {
    const n = name.toLowerCase();
    if (n.includes("imagin")) return "imagin";
    if (n.includes("intesa")) return "intesa";
    if (n.includes("revolut inv")) return "deposito";
    if (n.includes("revolut conto")) return "revolut";
    return null;
  }

  // Il conto "Revolut investimenti" riceve anche il vecchio estratto CaixaBank.
  const ROLE_BY_BANK = {
    Imagin: "imagin", Intesa: "intesa", "Revolut conto": "revolut",
    "Revolut investimenti": "deposito", CaixaBank: "deposito",
  };
  const accountFor = (result, accounts) => accounts.find((a) => roleOf(a.name) === ROLE_BY_BANK[result.bank]) ?? null;

  // Saldo iniziale di una serie con saldo progressivo: è un "saldo prima di un movimento" che non è
  // il saldo dopo nessun altro. Se ce n'è più di uno, manca un periodo: dal secondo non ci si può fidare.
  // Il controllo è sull'intera serie: Imagin non sempre elenca in ordine di data.
  // opening è null se il saldo finale coincide con quello iniziale (es. il conto di passaggio a zero).
  function chain(rows) {
    const after = new Map();
    for (const r of rows) after.set(cents(r.running_balance), (after.get(cents(r.running_balance)) ?? 0) + 1);
    const loose = [];
    for (const r of [...rows].sort((a, b) => a.booked_on.localeCompare(b.booked_on))) {
      const before = cents(r.running_balance) - cents(r.amount);
      if (after.get(before) > 0) after.set(before, after.get(before) - 1);
      else loose.push({ date: r.booked_on, before });
    }
    return { opening: loose[0]?.before ?? null, gap: loose[1]?.date ?? null };
  }

  // Quando la catena non basta: il primo saldo salvato fissa il punto di partenza; senza, si assume
  // il saldo più basso del primo giorno.
  function fallbackOpening(rows, anchor) {
    if (anchor) return cents(anchor.value) - sum(rows.filter((r) => r.booked_on <= anchor.month));
    const first = rows.reduce((d, r) => (r.booked_on < d ? r.booked_on : d), rows[0].booked_on);
    return Math.min(...rows.filter((r) => r.booked_on === first).map((r) => cents(r.running_balance) - cents(r.amount)));
  }

  // {at(data) -> centesimi, lastDate, gap} per un conto, o null se non si può calcolare.
  function series(account, transactions, balances) {
    const rows = transactions.filter((t) => t.account_id === account.id && fromStatement(t));
    const anchor = balances.filter((b) => b.account_id === account.id).sort((a, b) => a.month.localeCompare(b.month))[0];
    const lastDate = rows.reduce((d, r) => (r.booked_on > d ? r.booked_on : d), "");
    if (roleOf(account.name) === "intesa") {
      if (!anchor) return null;
      const at = (date) => cents(anchor.value) +
        sum(rows.filter((r) => r.booked_on > anchor.month && r.booked_on <= date)) -
        sum(rows.filter((r) => r.booked_on > date && r.booked_on <= anchor.month));
      return { at, lastDate: lastDate || anchor.month, gap: null };
    }
    const sources = new Map();
    for (const r of rows) {
      if (r.running_balance === null || r.running_balance === undefined) continue;
      const source = r.dedupe_key.split(":")[0];
      if (!sources.has(source)) sources.set(source, []);
      sources.get(source).push(r);
    }
    if (!sources.size) return null;
    // Il saldo salvato riguarda tutto il conto: serve come appiglio solo se la serie è una sola.
    const parts = [...sources.values()].map((list) => {
      const { opening, gap } = chain(list);
      return { list, gap, opening: opening ?? fallbackOpening(list, sources.size === 1 ? anchor : null) };
    });
    const at = (date) => parts.reduce((s, p) => s + p.opening + sum(p.list.filter((r) => r.booked_on <= date)), 0);
    return { at, lastDate, gap: parts.map((p) => p.gap).filter(Boolean).sort()[0] ?? null };
  }

  // Saldi di fine mese da salvare dopo un import: solo per i conti degli estratti caricati, solo per mesi
  // conclusi e fino al mese del movimento più recente tra quegli estratti. Restituisce le righe cambiate.
  function updates({ accounts, transactions, balances, accountIds, through, today }) {
    const rows = [];
    const warnings = [];
    const dates = [...transactions.filter(fromStatement).map((t) => t.booked_on), ...balances.map((b) => b.month)].sort();
    if (!dates.length || !through) return { rows, warnings };
    const months = monthsBetween(dates[0].slice(0, 7), through.slice(0, 7)).filter((m) => monthEnd(m) < today);
    for (const account of accounts.filter((a) => accountIds.includes(a.id) && roleOf(a.name))) {
      const s = series(account, transactions, balances);
      if (!s) {
        warnings.push(`${account.name}: non ho un saldo di partenza, saldo non calcolato.`);
        continue;
      }
      if (s.gap) warnings.push(`${account.name}: sembra mancare un periodo prima del ${s.gap.split("-").reverse().join("/")}. Carica l'estratto che lo copre: da lì in poi non aggiorno i saldi.`);
      for (const m of months) {
        const month = monthEnd(m);
        if (s.gap && month >= s.gap) continue;
        const value = s.at(month);
        const saved = balances.find((b) => b.account_id === account.id && b.month === month);
        if (!saved || cents(saved.value) !== value) rows.push({ account_id: account.id, month, value: value / 100 });
      }
    }
    return { rows, warnings };
  }

  // Saldo di ogni conto all'ultimo movimento importato.
  function current(accounts, transactions, balances) {
    return accounts.filter((a) => roleOf(a.name)).map((account) => {
      const s = series(account, transactions, balances);
      return { account, value: s ? s.at("9999-12-31") / 100 : null, date: s?.lastDate ?? null, gap: s?.gap ?? null };
    });
  }

  // Saldi salvati, un mese per riga, dal più recente. complete è false se manca un conto.
  function history(accounts, balances) {
    const tracked = accounts.filter((a) => roleOf(a.name));
    const months = [...new Set(balances.map((b) => b.month))].sort().reverse();
    return months.map((month) => {
      const values = tracked.map((a) => {
        const b = balances.find((x) => x.account_id === a.id && x.month === month);
        return b ? Number(b.value) : null;
      });
      return { month, values, complete: values.every((v) => v !== null), total: values.reduce((s, v) => s + cents(v ?? 0), 0) / 100 };
    });
  }

  const api = { monthEnd, roleOf, accountFor, series, updates, current, history };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Balances = api;
})(typeof window !== "undefined" ? window : globalThis);
