"use strict";
// Parser dell'estratto conto Imagin (PDF). Funziona nel browser (pdf.js) e in Node per i test.
// Formato di ogni riga: "CONCETTO  GG/MM/AAAA  -1.234,56€  1.234,56€" (importo e saldo DOPO il movimento).
// L'elenco è dal più recente al più vecchio, quindi saldo(riga) = saldo(riga sotto) + importo(riga).

(function (root) {
  const ROW = /^(.*?)\s+(\d{2})\/(\d{2})\/(\d{4})\s+(-?[\d.]+,\d{2})\s*€\s+(-?[\d.]+,\d{2})\s*€$/;

  const cents = (text) => Math.round(Number(text.replace(/\./g, "").replace(",", ".")) * 100);

  // Unisce gli elementi di una riga: uno spazio solo se tra due pezzi c'è davvero un vuoto.
  // (pdf.js spezza le parole alle legature, es. "a" + "ffi" + "tto": non vanno separate.)
  function joinItems(items) {
    let out = "";
    let end = null;
    for (const it of items) {
      const gap = end === null ? 0 : it.transform[4] - end;
      if (out && gap > 1.5 && !/\s$/.test(out) && !/^\s/.test(it.str)) out += " ";
      out += it.str;
      end = it.transform[4] + (it.width || 0);
    }
    return out.replace(/[\u0000-\u001f\s]+/g, " ").trim();
  }

  // Raggruppa gli elementi di testo di una pagina in righe, in base alla posizione verticale.
  function itemsToLines(items) {
    const rows = [];
    for (const it of items) {
      if (!it.str) continue;
      const y = it.transform[5];
      const row = rows.find((r) => Math.abs(r.y - y) < 2);
      if (row) row.items.push(it); else rows.push({ y, items: [it] });
    }
    return rows
      .sort((a, b) => b.y - a.y)
      .map((r) => joinItems(r.items.sort((a, b) => a.transform[4] - b.transform[4])));
  }

  // Da righe di testo a movimenti. Restituisce anche gli avvisi di controllo.
  function parseLines(lines) {
    const rows = [];
    const ignored = [];
    let iban = null;
    for (const rawLine of lines) {
      const line = rawLine.replace(/[\u0000-\u001f\s]+/g, " ").trim();
      const m = ROW.exec(line);
      if (m) {
        rows.push({
          description: m[1].trim(),
          booked_on: `${m[4]}-${m[3]}-${m[2]}`,
          amount: cents(m[5]) / 100,
          running_balance: cents(m[6]) / 100,
        });
        continue;
      }
      const i = /IBAN:\s*(ES\d{22})/.exec(line);
      if (i) iban = i[1];
      else if (!/^(Periodo:|Concepto Fecha|IBAN:|\d+\/\d+$)/.test(line) && line) ignored.push(line);
    }
    const warnings = [];
    if (ignored.length) warnings.push(`${ignored.length} righe non riconosciute: ${ignored.slice(0, 3).join(" | ")}`);

    // Controllo di continuità del saldo: ogni riga deve tornare con quella sotto.
    let chainBreaks = 0;
    for (let k = 0; k < rows.length - 1; k++) {
      const expected = cents(String(rows[k + 1].running_balance).replace(".", ",")) + cents(String(rows[k].amount).replace(".", ","));
      if (expected !== cents(String(rows[k].running_balance).replace(".", ","))) {
        chainBreaks++;
        if (chainBreaks <= 3) warnings.push(`Saldo non coerente alla riga ${k + 1}: ${rows[k].description} ${rows[k].booked_on}`);
      }
    }
    if (chainBreaks > 3) warnings.push(`… e altre ${chainBreaks - 3} righe con saldo non coerente`);

    // Chiave anti-doppioni: stessa riga con stesso saldo = stesso movimento. Due righe identiche
    // ma con saldo diverso (es. due caffè uguali nello stesso giorno) restano distinte.
    for (const r of rows) {
      r.dedupe_key = `imagin:${r.booked_on}:${Math.round(r.amount * 100)}:${Math.round(r.running_balance * 100)}:${r.description}`;
    }
    const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.dedupe_key)) warnings.push(`Riga ripetuta identica: ${r.description} ${r.booked_on}`);
      seen.add(r.dedupe_key);
    }
    return { bank: "Imagin", iban, rows, warnings, chainBreaks };
  }

  async function parsePdf(pdfjs, data) {
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    const lines = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      lines.push(...itemsToLines((await page.getTextContent()).items));
    }
    return parseLines(lines);
  }

  const api = { parseLines, itemsToLines, parsePdf };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ImaginParser = api;
})(typeof window !== "undefined" ? window : globalThis);
