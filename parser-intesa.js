"use strict";
// Parser dell'elenco movimenti Intesa Sanpaolo (PDF "Lista movimenti").
// Le colonne si riconoscono dalla posizione: data a sinistra, descrizione su più righe centrata
// verticalmente sulla riga della data, importo a destra ("€ -6,00"). Non c'è il saldo progressivo.

(function (root) {
  const DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
  const AMOUNT = /^€\s*(-?[\d.]+,\d{2})$/;
  const clean = (t) => t.replace(/[\u0000-\u001f\s]+/g, " ").trim();
  const cents = (text) => Math.round(Number(text.replace(/\./g, "").replace(",", ".")) * 100);

  // Righe di una pagina: [{date, description, amount}] più eventuali avvisi.
  function parsePage(rawItems, warnings) {
    const items = rawItems.filter((i) => i.str.trim()).map((i) => ({ s: clean(i.str), x: i.transform[4], y: i.transform[5] }));
    const head = items.find((i) => i.s === "OPERAZIONE");
    // Le intestazioni delle colonne ci sono solo nelle prime pagine: dove mancano, vale tutta la pagina.
    const body = head ? items.filter((i) => i.y < head.y - 5) : items;
    const anchors = body.filter((i) => i.x < 100 && DATE.test(i.s)).sort((a, b) => b.y - a.y);
    const desc = body.filter((i) => i.x >= 115 && i.x < 330).sort((a, b) => b.y - a.y);
    const amounts = body.filter((i) => i.x >= 470 && AMOUNT.test(i.s));

    const rows = [];
    let next = 0;
    anchors.forEach((a, k) => {
      // La descrizione di una riga è centrata sulla data: scelgo quante righe di testo le appartengono.
      const room = desc.length - next - (anchors.length - k - 1);
      let best = { n: 1, diff: Infinity };
      for (let n = 1; n <= Math.min(8, room); n++) {
        const mean = desc.slice(next, next + n).reduce((s, i) => s + i.y, 0) / n;
        const diff = Math.abs(mean - a.y);
        if (diff < best.diff) best = { n, diff };
      }
      const lines = desc.slice(next, next + best.n);
      next += best.n;
      const amount = amounts.filter((m) => Math.abs(m.y - a.y) < 6).sort((p, q) => Math.abs(p.y - a.y) - Math.abs(q.y - a.y))[0];
      const [, dd, mm, yyyy] = DATE.exec(a.s);
      if (!amount || best.diff > 4) warnings.push(`Riga del ${dd}/${mm}/${yyyy} letta in modo incerto`);
      if (!amount || !lines.length) return;
      rows.push({
        booked_on: `${yyyy}-${mm}-${dd}`,
        description: lines.map((l) => l.s).join(" "),
        amount: cents(AMOUNT.exec(amount.s)[1]) / 100,
      });
    });
    return rows;
  }

  // Chiave anti-doppioni: data, importo, descrizione e numero d'ordine tra righe identiche.
  function addKeys(rows) {
    const seen = new Map();
    for (const r of rows) {
      const base = `intesa:${r.booked_on}:${Math.round(r.amount * 100)}:${r.description.toLowerCase()}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      r.running_balance = null;
      r.dedupe_key = `${base}:${n}`;
    }
  }

  async function parsePdf(pdfjs, data) {
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    const warnings = [];
    const rows = [];
    let expected = null;
    for (let p = 1; p <= doc.numPages; p++) {
      const items = (await (await doc.getPage(p)).getTextContent()).items;
      if (p === 1) {
        const at = items.findIndex((i) => /selezionati sono/.test(i.str));
        const num = at >= 0 && items.slice(at, at + 6).find((i) => /^\d+$/.test(i.str.trim()));
        if (num) expected = Number(num.str.trim());
      }
      rows.push(...parsePage(items, warnings));
    }
    if (expected !== null && expected !== rows.length) {
      warnings.push(`Il file dichiara ${expected} movimenti, ne ho letti ${rows.length}`);
    }
    addKeys(rows);
    return { bank: "Intesa", iban: null, rows, warnings, expected };
  }

  const api = { parsePdf, parsePage, addKeys };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.IntesaParser = api;
})(typeof window !== "undefined" ? window : globalThis);
