"use strict";
// Parser dell'estratto CaixaBank in inglese (vecchio conto investimenti, oggi chiuso).
// Righe "VOCE  GG/MM/AAAA  +1.234,56€  1.234,56€", dalla più recente alla più vecchia, con il saldo dopo.
// Il conto riceveva e restituiva solo soldi propri: ogni riga è un trasferimento.
// Nell'app i suoi movimenti vanno nel conto "Revolut investimenti".

(function (root) {
  const ROW = /^(.*?)\s+(\d{2})\/(\d{2})\/(\d{4})\s+([+-]?[\d.]+,\d{2})\s*€\s+(-?[\d.]+,\d{2})\s*€$/;
  const clean = (t) => t.replace(/[\u0000-\u001f\s]+/g, " ").trim();
  const cents = (text) => Math.round(Number(text.replace(/\./g, "").replace(",", ".")) * 100);

  const isCaixa = (lines) => lines.some((l) => /^Item Date Amount Balance$/.test(clean(l)));

  function parseLines(lines) {
    const raw = [];
    const warnings = [];
    for (const line of lines.map(clean)) {
      const m = ROW.exec(line);
      if (m) raw.push({ description: m[1], booked_on: `${m[4]}-${m[3]}-${m[2]}`, amount: cents(m[5]), balance: cents(m[6]) });
      else if (/\d{2}\/\d{2}\/\d{4}.*€/.test(line)) warnings.push(`Riga non letta: ${line}`);
    }
    for (let k = 0; k < raw.length - 1; k++) {
      if (raw[k + 1].balance + raw[k].amount !== raw[k].balance) warnings.push(`Saldo non coerente: ${raw[k].description} ${raw[k].booked_on}`);
    }
    const seen = new Map();
    const rows = raw.map((r) => {
      const base = `caixa:${r.booked_on}:${r.amount}:${r.balance}:${r.description.toLowerCase()}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return {
        booked_on: r.booked_on, description: r.description, amount: r.amount / 100,
        running_balance: r.balance / 100, category: "Trasferimento", dedupe_key: `${base}:${n}`,
      };
    });
    const oldest = raw.at(-1);
    return {
      bank: "CaixaBank", account: "Revolut investimenti", rows, warnings,
      openingBalance: oldest ? (oldest.balance - oldest.amount) / 100 : null,
      closingBalance: raw.length ? raw[0].balance / 100 : null,
    };
  }

  // Restituisce null se il PDF non è un estratto CaixaBank. itemsToLines è quello del parser Imagin.
  async function parsePdf(pdfjs, data, itemsToLines) {
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    const lines = [];
    for (let p = 1; p <= doc.numPages; p++) {
      lines.push(...itemsToLines((await (await doc.getPage(p)).getTextContent()).items));
      if (p === 1 && !isCaixa(lines)) return null;
    }
    return parseLines(lines);
  }

  const api = { parseLines, parsePdf, isCaixa };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CaixaParser = api;
})(typeof window !== "undefined" ? window : globalThis);
