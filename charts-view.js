"use strict";
// Disegno della scheda "Grafici": SVG fatti a mano, nessuna libreria. Usa le funzioni di app.js.
// La CSP vieta gli attributi style: i colori passano dalle classi in styles.css.

const chartView = { month: null, category: null, wealthMonth: null };

// Colore fisso per categoria: le cinque più pesanti in assoluto; le altre in grigio.
let categorySlots = new Map();
const slotOf = (category) => categorySlots.get(category) ?? "other";

const money = (c) => euro.format(c / 100);
const shortMonth = (m) => new Intl.DateTimeFormat("it-IT", { month: "short", timeZone: "UTC" }).format(new Date(m + "-01")).replace(".", "");
const longMonth = (m) => monthFmt.format(new Date(m + "-01"));

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

// Passo "tondo" per la griglia, in centesimi.
function ticks(min, max) {
  const raw = (max - min) / 4 || 10000;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = power * [1, 2, 2.5, 5, 10].find((f) => f * power >= raw);
  const list = [];
  for (let v = Math.floor(min / step) * step; v < max + step - 1e-6; v += step) list.push(v);
  return list;
}

const axisLabel = (c) => (Math.abs(c) >= 100000 ? `${(c / 100000).toLocaleString("it-IT")}k` : String(c / 100));

// Cornice comune: griglia, mesi sull'asse e una fascia toccabile per ogni mese.
function frame(months, min, max, label, selected, onPick) {
  const W = 360, H = 210, L = 34, R = 6, T = 8, B = 20;
  const marks = ticks(min, max);
  const low = marks[0], high = marks.at(-1);
  const y = (v) => T + (H - T - B) * (high - v) / (high - low || 1);
  const band = (W - L - R) / months.length;
  const x = (i) => L + band * (i + 0.5);
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "group", "aria-label": label });
  for (const v of marks) {
    root.append(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? "axis" : "grid" }));
    const t = svg("text", { x: L - 4, y: y(v) + 3, "text-anchor": "end" });
    t.textContent = axisLabel(v);
    root.append(t);
  }
  const every = Math.ceil(months.length / 12);
  months.forEach((m, i) => {
    if (i % every) return;
    const t = svg("text", { x: x(i), y: H - 6, "text-anchor": "middle" });
    t.textContent = shortMonth(m);
    root.append(t);
  });
  const data = svg("g");
  root.append(data);
  months.forEach((m, i) => {
    const hit = svg("rect", { x: L + band * i, y: 0, width: band, height: H, class: m === selected ? "hit selected" : "hit", tabindex: 0, role: "button", "aria-label": longMonth(m), "aria-pressed": m === selected });
    hit.addEventListener("click", () => onPick(m));
    hit.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(m); } });
    root.append(hit);
  });
  return { root, data, x, y, band };
}

function bar(f, left, width, from, to, cls) {
  const top = Math.min(f.y(from), f.y(to));
  const height = Math.abs(f.y(from) - f.y(to));
  if (height > 0) f.data.append(svg("rect", { x: left, y: top, width, height: Math.max(height - 1, 0.8), rx: 1.5, class: cls }));
}

const swatch = (cls) => el("span", { className: "swatch " + cls, ariaHidden: "true" });

function legend(items) {
  return el("ul", { className: "legend" }, ...items.map(([cls, label]) => el("li", {}, swatch(cls), label)));
}

function line(label, value, cls) {
  return el("li", {}, el("span", { className: "label" }, cls ? swatch(cls) : null, label), el("span", { className: "amount", textContent: value }));
}

function table(head, rows) {
  return el("div", { className: "table-scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { textContent: h })))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, el("th", { textContent: r[0] }), ...r.slice(1).map((v) => el("td", { textContent: v })))))));
}

function renderWealth(months, accountId) {
  const tracked = state.accounts.filter((a) => Balances.roleOf(a.name));
  const shown = tracked.filter((a) => !accountId || a.id === accountId);
  // Per vedere un andamento servono almeno alcuni punti: con un mese solo si mostrano i sei fino a quello.
  let range = months;
  if (months.length === 1) range = Charts.periodMonths("all", state.transactions).filter((m) => m <= months[0]).slice(-6);
  const rows = Charts.wealth(shown, state.balances, range);
  const box = $("g-wealth");
  if (!rows.length) return box.replaceChildren(el("p", { className: "muted", textContent: "Nessun saldo di fine mese in questo periodo." }));

  const names = rows.map((r) => r.month);
  const selected = names.includes(chartView.wealthMonth) ? chartView.wealthMonth : names.at(-1);
  const slot = (a) => "c" + (tracked.indexOf(a) + 1);
  const series = shown.map((a, i) => ({ label: a.name, cls: slot(a), values: rows.map((r) => r.values[i]) }));
  if (shown.length > 1) series.unshift({ label: "Totale", cls: "total", values: rows.map((r) => r.total) });
  const all = series.flatMap((s) => s.values).filter((v) => v !== null);
  const f = frame(names, Math.min(0, ...all), Math.max(0, ...all), "Patrimonio a fine mese", selected,
    (m) => { chartView.wealthMonth = m; renderCharts(); });
  f.data.append(svg("line", { x1: f.x(names.indexOf(selected)), x2: f.x(names.indexOf(selected)), y1: f.y(Math.max(0, ...all)), y2: f.y(Math.min(0, ...all)), class: "cursor" }));
  for (const s of [...series].reverse()) {
    let path = "", pen = "M";
    s.values.forEach((v, i) => {
      if (v === null) { pen = "M"; return; }
      path += `${pen}${f.x(i)} ${f.y(v)} `;
      pen = "L";
    });
    f.data.append(svg("path", { d: path || "M0 0", class: "line " + s.cls }));
    const i = names.indexOf(selected);
    if (s.values[i] !== null) f.data.append(svg("circle", { cx: f.x(i), cy: f.y(s.values[i]), r: 3.5, class: "dot " + s.cls }));
  }
  const at = names.indexOf(selected);
  box.replaceChildren(f.root,
    el("p", { className: "readout", textContent: `Fine ${longMonth(selected)}` }),
    el("ul", { className: "values" }, ...series.map((s) => line(s.label, s.values[at] === null ? "—" : money(s.values[at]), s.cls))),
    el("details", {}, el("summary", { textContent: "Tabella" }),
      table(["Mese", ...series.map((s) => s.label)], rows.map((r, i) => [longMonth(r.month), ...series.map((s) => (s.values[i] === null ? "—" : money(s.values[i])))]))));
}

function movementList(list) {
  const rows = [...list].sort((a, b) => b.tx.booked_on.localeCompare(a.tx.booked_on));
  return el("ul", { className: "list drill" }, ...rows.map((e) => {
    const t = e.tx;
    const button = el("button", { type: "button", className: "tx" }, txHead(t),
      Math.abs(e.cents) !== Math.abs(Math.round(Number(t.amount) * 100))
        ? el("span", { className: "tag", textContent: `Quota in questa categoria: ${money(Math.abs(e.cents))}` }) : null,
      t.category === "Rimborso" ? el("span", { className: "tag", textContent: "Rimborso, si sottrae" }) : null);
    button.addEventListener("click", () => openEdit(t));
    return el("li", {}, button);
  }));
}

// Riga toccabile di una categoria, con i suoi movimenti quando è aperta.
function categoryRow(key, label, value, list, cls) {
  const open = chartView.category === key;
  const button = el("button", { type: "button", className: "cat", ariaExpanded: String(open) },
    el("span", { className: "label" }, cls ? swatch(cls) : null, label, el("small", { className: "muted", textContent: ` · ${list.length}` })),
    el("span", { className: "amount", textContent: money(value) }));
  button.addEventListener("click", () => { chartView.category = open ? null : key; renderCharts(); });
  return el("li", {}, button, open ? movementList(list) : null);
}

function renderSpending(months, list, category) {
  const spending = list.filter((e) => e.kind === "spesa" && (!category || e.category === category));
  const names = [...categorySlots.keys()];
  const groups = category ? [{ label: category, cls: slotOf(category), has: () => true }] : [
    ...names.map((c) => ({ label: c, cls: slotOf(c), has: (e) => e.category === c })),
    { label: "Altre categorie", cls: "other", has: (e) => e.category !== Charts.UNASSIGNED && !names.includes(e.category) },
    { label: "Rimborsi non assegnati", cls: "unassigned", has: (e) => e.category === Charts.UNASSIGNED },
  ];
  const stacks = months.map((m) => {
    const own = spending.filter((e) => e.month === m);
    return { month: m, parts: groups.map((g) => ({ cls: g.cls, value: Charts.total(own.filter(g.has)) })), net: Charts.total(own) };
  });
  const up = Math.max(0, ...stacks.map((s) => s.parts.reduce((a, p) => a + Math.max(p.value, 0), 0)));
  const down = Math.min(0, ...stacks.map((s) => s.parts.reduce((a, p) => a + Math.min(p.value, 0), 0)));
  const selected = months.includes(chartView.month) ? chartView.month : null;
  const f = frame(months, down, up, "Spese per mese", selected,
    (m) => { chartView.month = chartView.month === m ? null : m; renderCharts(); });
  stacks.forEach((s, i) => {
    const width = Math.min(f.band * 0.65, 30), left = f.x(i) - width / 2;
    let above = 0, below = 0;
    for (const p of s.parts) {
      if (p.value > 0) { bar(f, left, width, above, above + p.value, p.cls); above += p.value; }
      if (p.value < 0) { bar(f, left, width, below, below + p.value, p.cls); below += p.value; }
    }
    // Il trattino è il netto del mese, quando i rimborsi lo spostano.
    if (below < 0) f.data.append(svg("line", { x1: left - 2, x2: left + width + 2, y1: f.y(s.net), y2: f.y(s.net), class: "net" }));
  });

  const scope = selected ? spending.filter((e) => e.month === selected) : spending;
  const totals = Charts.byCategory(scope);
  const nodes = [f.root,
    category ? null : legend(groups.map((g) => [g.cls, g.label])),
    down < 0 ? el("p", { className: "muted small", textContent: "Sotto lo zero: rimborsi e storni oltre la spesa. Il trattino è il netto del mese." }) : null,
    el("p", { className: "readout" },
      `${selected ? longMonth(selected) : "Tutto il periodo"}: ${money(Charts.total(scope))}`)];
  if (selected) {
    const clear = el("button", { type: "button", textContent: "Mostra tutto il periodo" });
    clear.addEventListener("click", () => { chartView.month = null; renderCharts(); });
    nodes.push(clear);
  } else if (months.length > 1) nodes.push(el("p", { className: "muted small", textContent: "Tocca un mese nel grafico per vederne il dettaglio, una categoria per i movimenti." }));
  nodes.push(el("ul", { className: "cats" }, ...totals.map((c) => categoryRow(c.category,
    c.category === Charts.UNASSIGNED ? "Rimborsi non assegnati" : c.category, c.cents,
    scope.filter((e) => e.category === c.category),
    c.category === Charts.UNASSIGNED ? "unassigned" : slotOf(c.category)))));
  if (!totals.length) nodes.push(el("p", { className: "muted", textContent: "Nessuna spesa con questi filtri." }));

  // Famiglia resta separata dalle spese quotidiane.
  if (!category || category === "Famiglia") {
    const family = list.filter((e) => e.kind === "famiglia" && (!selected || e.month === selected));
    const s = Charts.summary(family);
    nodes.push(el("h3", { textContent: "Famiglia (a parte)" }));
    nodes.push(family.length
      ? el("ul", { className: "cats" }, categoryRow("Famiglia", `Uscite ${money(s.familyOut)}, entrate ${money(s.familyIn)}`, s.familyNet, family, null))
      : el("p", { className: "muted", textContent: "Nessun movimento." }));
  }
  $("g-spending").replaceChildren(...nodes.filter(Boolean));
}

function renderSavings(months, list) {
  const rows = months.map((m) => ({ month: m, ...Charts.summary(list.filter((e) => e.month === m)) }));
  const values = rows.flatMap((r) => [r.income, r.saving]);
  const selected = months.includes(chartView.month) ? chartView.month : null;
  const f = frame(months, Math.min(0, ...values), Math.max(0, ...values), "Entrate e risparmio per mese", selected,
    (m) => { chartView.month = chartView.month === m ? null : m; renderCharts(); });
  rows.forEach((r, i) => {
    const width = Math.min(f.band * 0.35, 14);
    bar(f, f.x(i) - width - 0.5, width, 0, r.income, "c1");
    bar(f, f.x(i) + 0.5, width, 0, r.saving, "c3");
  });
  const scope = selected ? list.filter((e) => e.month === selected) : list;
  const s = Charts.summary(scope);
  const incomes = scope.filter((e) => e.kind === "entrata");
  $("g-savings").replaceChildren(f.root, legend([["c1", "Entrate"], ["c3", "Risparmio"]]),
    el("p", { className: "readout", textContent: selected ? longMonth(selected) : "Tutto il periodo" }),
    el("ul", { className: "cats" }, categoryRow("Entrate", "Entrate", s.income, incomes, "c1")),
    el("ul", { className: "values" },
      line("Spese al netto dei rimborsi", money(-s.spend)),
      line("Famiglia, netto", money(-s.familyNet)),
      line("Risparmio", money(s.saving), "c3")),
    el("details", {}, el("summary", { textContent: "Tabella" }),
      table(["Mese", "Entrate", "Spese", "Famiglia", "Risparmio"],
        rows.map((r) => [longMonth(r.month), money(r.income), money(r.spend), money(r.familyNet), money(r.saving)]))));
}

function renderHouse(months) {
  const year = (months.at(-1) ?? today()).slice(0, 4);
  const h = Charts.house(state.transactions, year);
  const names = { affitto: "Affitto", bollette: "Bollette", altro: "Altro in questa categoria" };
  $("g-house-title").textContent = `Affitto e bollette ${year}`;
  $("g-house").replaceChildren(...[
    el("p", { className: "hero", textContent: money(h.net) }),
    el("p", { className: "muted small", textContent: `Pagati ${money(h.paid)}, rimborsati ${money(h.refunded)}. Anno intero, tutti i conti.` }),
    el("ul", { className: "values" }, ...h.kinds.filter((k) => k.paid || k.net).map((k) => line(names[k.kind], money(k.net)))),
    h.advance ? el("p", { className: "warning small", textContent: `Include ${money(h.advance)} di quote ricevute in anticipo per mesi successivi: senza, il netto sarebbe ${money(h.net + h.advance)}.` }) : null,
    el("ul", { className: "cats" }, categoryRow("casa-anno", "Movimenti dell'anno", h.net, h.rows, null)),
  ].filter(Boolean));
}

function renderCharts() {
  if ($("tab-grafici").hidden) return;
  const found = [...new Set(state.transactions.map((t) => t.booked_on.slice(0, 7)))].sort().reverse();
  const years = [...new Set(found.map((m) => m.slice(0, 4)))];
  fillSelect($("g-period"), [
    ...years.map((y) => ["y:" + y, "Anno " + y]), ["last:6", "Ultimi 6 mesi"], ["last:3", "Ultimi 3 mesi"], ["all", "Tutto"],
    ...found.map((m) => ["m:" + m, longMonth(m)]),
  ]);
  fillSelect($("g-account"), [["", "Tutti"], ...state.accounts.map((a) => [a.id, a.name])]);
  const categories = CATEGORIES.filter((c) => c === "Famiglia" || !Charts.NOT_SPENDING.includes(c));
  fillSelect($("g-category"), [["", "Tutte"], ...categories.map((c) => [c, c])]);

  const months = Charts.periodMonths($("g-period").value || "all", state.transactions);
  $("g-empty").hidden = months.length > 0;
  $("g-body").hidden = months.length === 0;
  if (!months.length) return;
  const account = $("g-account").value;
  const category = $("g-category").value;
  categorySlots = new Map(Charts.byCategory(Charts.entries(state.transactions))
    .filter((c) => c.category !== Charts.UNASSIGNED).slice(0, 5).map((c, i) => [c.category, "c" + (i + 1)]));
  const list = Charts.entries(state.transactions)
    .filter((e) => months.includes(e.month) && (!account || e.account === account));

  const queued = list.filter((e) => e.kind === "coda").length;
  $("g-queued").hidden = !queued;
  $("g-queued").textContent = `${queued} movimenti da classificare in questo periodo non sono nei grafici.`;
  $("g-account-note").hidden = !account;
  renderWealth(months, account);
  renderSpending(months, list, category === "Famiglia" ? "Famiglia" : category);
  renderSavings(months, list);
  renderHouse(months);
}

function bindCharts() {
  for (const id of ["g-period", "g-account", "g-category"]) {
    $(id).addEventListener("input", () => {
      chartView.month = chartView.wealthMonth = null;
      const category = $("g-category").value;
      chartView.category = category || null;
      renderCharts();
    });
  }
}
