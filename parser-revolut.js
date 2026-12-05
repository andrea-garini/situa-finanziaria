"use strict";
// Parser dei due estratti Revolut (PDF in italiano), letti in base alla posizione delle colonne:
// - "Estratto conto in EUR" (Revolut conto)
// - "Estratto conto risparmi" (Revolut investimenti, il deposito)
//
// Privacy: dei bonifici ricevuti da altre persone non si conserva né il nome né la causale
// (che spesso contiene nomi): resta solo il tipo, "affitto" o "bollette", se riconoscibile.

(function (root) {
  const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
  const DATE = /^(\d{1,2}) (gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic) (\d{4})$/;
  const MONEY = /^-?\d{1,3}(\.\d{3})*,\d{2}€$/;

  const clean = (t) => t.replace(/[\u0000-\u001f\s]+/g, " ").trim();
  const toCents = (t) => Math.round(Number(t.replace(/[€\s.]/g, "").replace(",", ".")) * 100);
  const isoDate = (m) => `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const euros = (c) => (c / 100).toFixed(2).replace(".", ",") + " €";

  const positioned = (items) => items.filter((i) => i.str.trim()).map((i) => ({
    s: clean(i.str), x: i.transform[4], right: i.transform[4] + (i.width || 0), y: i.transform[5],
  }));
  const readingOrder = (a, b) => (Math.abs(a.y - b.y) < 2 ? a.x - b.x : b.y - a.y);

  // Importo di una colonna dentro un blocco: il numero e il simbolo € possono stare su due righe.
  function money(items) {
    const text = [...items].sort(readingOrder).map((i) => i.s).join("").replace(/\s/g, "");
    return MONEY.test(text) ? toCents(text) : null;
  }

  // Divide una pagina in blocchi, uno per movimento, a partire dalla prima riga di ciascuno.
  function blocks(items, isStart, bottom) {
    const starts = items.filter(isStart).sort((a, b) => b.y - a.y);
    return starts.map((s, k) => {
      const low = k + 1 < starts.length ? starts[k + 1].y + 3 : Math.max(bottom, s.y - 80);
      return { start: s, items: items.filter((i) => i.y <= s.y + 3 && i.y > low) };
    });
  }

  function addKeys(rows, prefix) {
    const seen = new Map();
    for (const r of rows) {
      const base = `${prefix}:${r.booked_on}:${Math.round(r.amount * 100)}:${Math.round(r.running_balance * 100)}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      r.dedupe_key = `${base}:${n}`;
    }
  }

  // Controlla che saldo iniziale + movimenti ricostruisca ogni saldo scritto nell'estratto.
  function checkChain(raw, opening, closing, warnings) {
    let balance = opening;
    let breaks = 0;
    for (const r of raw) {
      balance += r.cents;
      if (balance !== r.balance) {
        if (++breaks <= 3) warnings.push(`Saldo non coerente il ${r.booked_on}: atteso ${euros(balance)}, letto ${euros(r.balance)}`);
        balance = r.balance;
      }
    }
    if (breaks > 3) warnings.push(`… e altre ${breaks - 3} righe con saldo non coerente`);
    if (closing !== null && balance !== closing) warnings.push(`Il saldo finale dichiarato è ${euros(closing)}, i movimenti portano a ${euros(balance)}`);
  }

  /* ---------- conto corrente ---------- */

  const kindOf = (reference) =>
    /\b(alquiler|affitto|rent)\b/i.test(reference) ? "affitto"
      : /\b(gastos|facturas?|invoices?|bollette|bills?)\b/i.test(reference) ? "bollette" : null;

  // Da titolo e causale a descrizione e categoria (null = decide il classificatore, o resta in coda).
  function describe(title, reference, incoming, holder) {
    if (/^a eur conto deposito/i.test(title)) return { description: "Verso conto deposito", category: "Trasferimento" };
    if (/^da eur conto deposito/i.test(title)) return { description: "Dal conto deposito", category: "Trasferimento" };
    const m = /^(?:pagamento (?:da parte di|da|a favore di)|to) (.+)$/i.exec(title);
    const name = m ? m[1] : null;
    const kind = kindOf(reference);
    // La causale automatica di Revolut ("To …", "From …") ripete il nome: non serve.
    const useful = /^(to|from) /i.test(reference) ? "" : reference;
    const join = (a, b) => (b ? `${a}: ${b}` : a);
    if (name && holder && name.toLowerCase() === holder.toLowerCase()) {
      return { description: join(incoming ? "Da conto proprio" : "A conto proprio", kind ?? useful), category: "Trasferimento" };
    }
    if (name && incoming) {
      const shop = /\b(vinted|wallapop)\b/i.exec(reference);
      if (shop) {
        const label = shop[1][0].toUpperCase() + shop[1].slice(1).toLowerCase();
        return { description: `Vendita ${label}`, category: "Vendite" };
      }
      return { description: join("Entrata da terzi", kind), category: null };
    }
    if (name) return { description: join(`A ${name}`, kind ?? useful), category: kind ? "Spese Casa / Bollette" : null };
    return { description: clean(join(title, useful)), category: null };
  }

  function parseAccountPages(pages) {
    const all = pages.map(positioned);
    const warnings = [];
    const first = all[0] ?? [];
    const summary = first.find((i) => i.s === "Riepilogo del saldo");
    // L'intestatario è la riga più alta a sinistra sopra il riepilogo.
    const holder = summary ? first.filter((i) => i.x < 60 && i.y > summary.y).sort((a, b) => b.y - a.y)[0]?.s ?? null : null;
    const account = first.find((i) => /^Conto \(conto corrente\)/.test(i.s));
    const totals = account ? first.filter((i) => Math.abs(i.y - account.y) < 2 && MONEY.test(i.s.replace(/\s/g, ""))).sort((a, b) => a.x - b.x) : [];
    const opening = totals.length === 4 ? toCents(totals[0].s) : null;
    const closing = totals.length === 4 ? toCents(totals[3].s) : null;
    if (opening === null) warnings.push("Riepilogo del saldo non letto");

    const raw = [];
    for (const items of all) {
      const isStart = (i) => i.x < 60 && DATE.test(i.s);
      for (const block of blocks(items, isStart, 115)) {
        const text = block.items.filter((i) => i.x >= 160 && i.x < 330).sort(readingOrder);
        const title = [];
        let reference = "";
        let field = "title";
        for (const { s } of text) {
          if (/^Riferimento:/.test(s)) { field = "reference"; reference = s.replace(/^Riferimento:\s*/, ""); }
          else if (/^(Da|A):\s/.test(s)) field = "other";
          else if (field === "title") title.push(s);
          else if (field === "reference") reference += " " + s;
        }
        // Gli importi stanno sulla prima riga del blocco.
        const line = block.items.filter((i) => Math.abs(i.y - block.start.y) < 3);
        const out = money(line.filter((i) => i.x >= 320 && i.x < 400));
        const into = money(line.filter((i) => i.x >= 400 && i.x < 500));
        const balance = money(line.filter((i) => i.x >= 500));
        const booked_on = isoDate(DATE.exec(block.start.s));
        if (!title.length || balance === null || (out === null) === (into === null)) {
          warnings.push(`Riga del ${booked_on} non letta`);
          continue;
        }
        raw.push({ booked_on, cents: into ?? -out, balance, title: clean(title.join(" ")), reference: clean(reference) });
      }
    }
    checkChain(raw, opening ?? 0, closing, warnings);
    const rows = raw.map((r) => ({
      booked_on: r.booked_on, amount: r.cents / 100, running_balance: r.balance / 100,
      ...describe(r.title, r.reference, r.cents > 0, holder),
    }));
    addKeys(rows, "revolut");
    return { bank: "Revolut conto", rows, warnings, openingBalance: (opening ?? 0) / 100, closingBalance: closing === null ? null : closing / 100 };
  }

  /* ---------- deposito ---------- */

  function parseSavingsPages(pages) {
    const all = pages.map(positioned);
    const warnings = [];
    const summaryValue = (label) => {
      const head = (all[0] ?? []).find((i) => i.s === label);
      const value = head && all[0].find((i) => i !== head && Math.abs(i.y - head.y) < 2 && i.x > 200);
      return value ? toCents(value.s) : null;
    };
    const opening = summaryValue("Saldo iniziale");
    const closing = summaryValue("Saldo finale");
    if (opening === null || closing === null) warnings.push("Riepilogo del saldo non letto");

    const raw = [];
    for (const items of all) {
      const isStart = (i) => i.x >= 140 && i.x < 175 && /^(Deposito sul conto|Prelievo dal conto|Interessi netti pagati)/.test(i.s);
      for (const block of blocks(items, isStart, 80)) {
        const date = block.items.find((i) => i.x < 100 && DATE.test(i.s));
        // Le colonne degli importi sono allineate a destra.
        const column = (from, to) => money(block.items.filter((i) => i.x > 400 && i.right >= from && i.right < to));
        const into = column(440, 468);
        const out = column(480, 515);
        const balance = column(520, 560);
        if (!date || balance === null || (out === null) === (into === null)) {
          warnings.push(`Riga del deposito non letta${date ? " (" + date.s + ")" : ""}`);
          continue;
        }
        const interest = /^Interessi/.test(block.start.s);
        raw.push({
          booked_on: isoDate(DATE.exec(date.s)), cents: into ?? -out, balance,
          description: interest ? "Interessi deposito" : into !== null ? "Versamento sul deposito" : "Prelievo dal deposito",
          category: interest ? "Interessi" : "Trasferimento",
        });
      }
    }
    checkChain(raw, opening ?? 0, closing, warnings);
    // Gli accrediti di interessi da zero centesimi non sono movimenti.
    const rows = raw.filter((r) => r.cents !== 0).map((r) => ({
      booked_on: r.booked_on, description: r.description, category: r.category,
      amount: r.cents / 100, running_balance: r.balance / 100,
    }));
    addKeys(rows, "revolutdep");
    return { bank: "Revolut investimenti", rows, warnings, openingBalance: (opening ?? 0) / 100, closingBalance: closing === null ? null : closing / 100 };
  }

  // Restituisce null se il PDF non è un estratto Revolut.
  async function parsePdf(pdfjs, data) {
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      pages.push((await (await doc.getPage(p)).getTextContent()).items);
      if (p === 1) {
        const text = clean(pages[0].map((i) => i.str).join(" "));
        if (!/Revolut/.test(text) || !/Estratto conto (risparmi|in EUR)/.test(text)) return null;
      }
    }
    return parsePages(pages);
  }

  function parsePages(pages) {
    const savings = pages[0].some((i) => /Estratto conto risparmi/.test(i.str));
    return savings ? parseSavingsPages(pages) : parseAccountPages(pages);
  }

  const api = { parsePdf, parsePages };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.RevolutParser = api;
})(typeof window !== "undefined" ? window : globalThis);
