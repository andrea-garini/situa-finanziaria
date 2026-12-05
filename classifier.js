"use strict";
// Classificatore dei movimenti. Restituisce la categoria oppure null (= resta "Da classificare").
// 1) regole fisse, confermate da Andrea (vedi documento "Decisioni pulizia Transactions");
// 2) memoria: descrizione identica già categorizzata in passato (tabella rules del database).

(function (root) {
  const CATEGORIES = [
    "Spese Casa / Bollette", "Spesa Alimentare", "Ristoranti / Bar", "Viaggi / Trasporti",
    "Shopping", "Salute / Palestra", "Abbonamenti", "Tabacchi", "Contanti",
    "Commissioni bancarie", "Investimenti / Trasferimento", "Trasferimento",
    "Famiglia", "Rimborso", "Stipendio", "Altro",
  ];

  // Normalizzazione usata anche per salvare e cercare le regole di memoria.
  const normalize = (text) => String(text).replace(/[\u0000-\u001f\s]+/g, " ").trim().toLowerCase();

  // Forma "base" di una descrizione: toglie i codici che cambiano a ogni pagamento
  // (es. "BOLT.EU/P/2611301" -> "bolt.eu/p/", "Amazon Prime*NK9D42FL4" -> "amazon prime*").
  function stem(text) {
    const n = normalize(text);
    const s = n
      .replace(/\d{4,}.*$/, "")
      .replace(/(?<=[*\/ ])(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,}/g, "")
      .replace(/(?<= )(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{5,}$/, "")
      .replace(/\s+/g, " ").trim();
    return s.length >= 4 ? s : n;
  }

  // Sempre da classificare a mano, finché non c'è una nota.
  const ALWAYS_QUEUE = [/^ricarica conto/];

  // Bizum e bonifici immediati senza nota: per scelta di Andrea (04/12) metà "Ristoranti / Bar" e
  // metà "Altro", alternando. Non entrano nella memoria.
  const SPLIT = /^(bizum (transfer|tfr charge)|immediate tfr)/;
  const SPLIT_CATEGORIES = ["Ristoranti / Bar", "Altro"];

  // Regole fisse, nell'ordine: vince la prima che corrisponde.
  const FIXED = [
    [/mettere da parte|investimenti|conto investiment|recharge investme/, "Investimenti / Trasferimento"],
    [/^(ricarica|recharge)\b/, "Trasferimento"],
    [/o\/s atm use cost|^costo (ricarica carta|bonifico)|^comm\.? ?prelievo/, "Commissioni bancarie"],
    [/^bonifico .*andrea garini/, "Trasferimento"],
    [/^(cash from dispenser|servired|caj\.? ?la caixa|prelievo)/, "Contanti"],
    [/^salary transfer\b/, "Stipendio"],
    [/^estanco 419\b/, "Altro"],
    // Intesa (decisioni di Andrea, 05/12): PayPal, Iliad, Amazon, rimborsi, famiglia.
    [/paypal.*paga in 3 rate/, "Viaggi / Trasporti"],
    [/^addebito diretto .*paypal.*mandato/, "Abbonamenti"],
    [/^addebito diretto .*iliad.*mandato|^iliad italia/, "Abbonamenti"],
    [/^bonifico istantaneo disposto da effepi sas/, "Famiglia"], // regalo dei zii
    [/^amazon prime\*/, "Abbonamenti"],
    [/^(www\.)?amazon\.?\*/, "Shopping"],
    [/^bonifico istantaneo disposto da paypal/, "Rimborso"],
    [/alfeogarini paolo/, "Famiglia"],
    [/sammelkartenmarkt/, "Altro"],
    [/^accredito bonifico instant/, "Trasferimento"], // soldi inviati da Imagin a Intesa (es. +205 € del 16/09)
    [/^tmb sl\b/, "Viaggi / Trasporti"],
  [/estanc|expendeduria|tabaccheria/, "Tabacchi"],
    [/kumato|vivari|mon pollo/, "Ristoranti / Bar"],
    [/cedipsa|tgtg|too good to go/, "Spesa Alimentare"],
  ];

  // `turn` è il numero d'ordine tra i Bizum/IMMEDIATE TFR dello stesso import (serve ad alternare).
  // Casi che dipendono dall'importo: la stessa descrizione ha categorie diverse (rate della bici, ecc.).
  const BY_AMOUNT = [
    [/^addebito diretto .*paypal.*mandato/, -213, "Viaggi / Trasporti"],
    [/^addebito diretto .*paypal.*mandato/, -53.23, "Altro"],
    [/^addebito diretto .*paypal.*mandato/, -93.99, "Viaggi / Trasporti"], // volo del 29-31/03, pagato da Intesa
    [/^addebito diretto .*paypal.*mandato/, -47.99, "Viaggi / Trasporti"],
  ];

  function classify(description, memory, turn = 0, amount = null) {
    const d = normalize(description);
    if (amount !== null) for (const [re, value, category] of BY_AMOUNT) if (re.test(d) && Math.abs(Number(amount) - value) < 0.005) return category;
    if (ALWAYS_QUEUE.some((re) => re.test(d))) return null;
    if (SPLIT.test(d)) return SPLIT_CATEGORIES[turn % 2];
    for (const [re, category] of FIXED) if (re.test(d)) return category;
    if (!memory) return null;
    const exact = memory.get(d) ?? memory.get(stem(d));
    if (exact) return exact;
    return byPrefix(d, memory);
  }

  // Le descrizioni dell'estratto conto sono tagliate (circa 17 caratteri): se il testo è l'inizio
  // di una o più voci già note, e tutte hanno la stessa categoria, si usa quella.
  const compact = (t) => t.replace(/[^a-z0-9]/g, "");
  function byPrefix(d, memory) {
    const c = compact(d);
    if (c.length < 10) return null;
    let found = null;
    for (const [key, category] of memory) {
      const k = compact(key);
      // Una delle due forme è l'inizio dell'altra (l'estratto taglia, o aggiunge un suffisso).
      const match = k.length > c.length ? k.startsWith(c) : k.length >= 12 && c.startsWith(k);
      if (!match) continue;
      if (found && found !== category) return null;
      found = category;
    }
    return found;
  }

  // Nomi vecchi usati nell'Excel, ricondotti alle categorie ufficiali.
  const LEGACY = { "salute": "Salute / Palestra", "salute/ palestra": "Salute / Palestra", "investimenti": "Investimenti / Trasferimento" };

  // Costruisce la memoria da movimenti già categorizzati [{description, category}].
  // Una descrizione entra solo se almeno l'80% delle volte ha avuto la stessa categoria.
  function buildMemory(history) {
    const counts = new Map();
    for (const { description, category } of history) {
      const c = LEGACY[normalize(category ?? "")] ?? category;
      if (!CATEGORIES.includes(c)) continue;
      const key = normalize(description);
      const byCategory = counts.get(key) ?? new Map();
      byCategory.set(c, (byCategory.get(c) ?? 0) + 1);
      counts.set(key, byCategory);
    }
    const memory = new Map();
    for (const [key, byCategory] of counts) {
      const total = [...byCategory.values()].reduce((a, b) => a + b, 0);
      const [best, n] = [...byCategory.entries()].sort((a, b) => b[1] - a[1])[0];
      if (n / total >= 0.8) memory.set(key, best);
    }
    return memory;
  }

  const isSplit = (description) => SPLIT.test(normalize(description));
  const alwaysQueue = (description) => isSplit(description) || ALWAYS_QUEUE.some((re) => re.test(normalize(description)));

  const api = { CATEGORIES, normalize, stem, classify, buildMemory, alwaysQueue, isSplit };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Classifier = api;
})(typeof window !== "undefined" ? window : globalThis);
