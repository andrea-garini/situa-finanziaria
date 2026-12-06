"use strict";
// Disegno della scheda "Grafici": SVG fatti a mano, nessuna libreria. Usa le funzioni di app.js.
// La CSP vieta gli attributi style: i colori passano dalle classi in styles.css.

const chartView = { month: null, open: null, wealthMonth: null, savingsMonth: null, year: null, yearCategory: null };

const categoryName = (c) => (c === Charts.UNASSIGNED ? "Rimborsi non assegnati" : c);

const money = (c) => euro.format(c / 100);
const euro0 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0, useGrouping: "always" });
const shortValue = (c) => (Math.abs(c) >= 100000 ? `${(c / 100000).toLocaleString("it-IT", { maximumFractionDigits: 1 })}k` : String(Math.round(c / 100)));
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
  if (height > 0) f.data.append(svg("rect", { x: left, y: top, width, height: Math.max(height - 1, 0.8), rx: 4, class: cls }));
}

function line(label, value) {
  return el("li", {}, el("span", { className: "label", textContent: label }), el("span", { className: "amount", textContent: value }));
}

function renderWealth(months) {
  const tracked = state.accounts.filter((a) => Balances.roleOf(a.name));
  fillSelect($("g-wealth-account"), [["", "Totale di tutti i conti"], ...tracked.map((a) => [a.id, a.name])]);
  const account = tracked.find((a) => a.id === $("g-wealth-account").value);
  // Per vedere un andamento servono almeno alcuni punti: con un mese solo si mostrano i sei fino a quello.
  let range = months;
  if (months.length === 1) range = Charts.periodMonths("all", state.transactions).filter((m) => m <= months[0]).slice(-6);
  const rows = Charts.wealth(account ? [account] : tracked, state.balances, range);
  const box = $("g-wealth");
  if (!rows.length) return box.replaceChildren(el("p", { className: "muted", textContent: "Nessun saldo di fine mese in questo periodo." }));

  const names = rows.map((r) => r.month);
  const selected = names.includes(chartView.wealthMonth) ? chartView.wealthMonth : names.at(-1);
  const values = rows.map((r) => r.total);
  const known = values.filter((v) => v !== null);
  const f = frame(names, Math.min(0, ...known), Math.max(0, ...known), "Patrimonio a fine mese", selected,
    (m) => { chartView.wealthMonth = m; renderCharts(); });
  let path = "", pen = "M";
  values.forEach((v, i) => {
    if (v === null) { pen = "M"; return; }
    path += `${pen}${f.x(i)} ${f.y(v)} `;
    pen = "L";
  });
  if (known.length === values.length && values.length > 1) f.data.append(svg("path", { d: `${path}L${f.x(values.length - 1)} ${f.y(Math.min(0, ...known))}L${f.x(0)} ${f.y(Math.min(0, ...known))}Z`, class: "area" }));
  f.data.append(svg("path", { d: path || "M0 0", class: "line c1" }));
  const at = names.indexOf(selected);
  if (values[at] !== null) f.data.append(svg("circle", { cx: f.x(at), cy: f.y(values[at]), r: 4, class: "dot c1" }));
  box.replaceChildren(f.root,
    totalRow(account ? account.name : "Tutti i conti", `Fine ${longMonth(selected)}`, values[at] === null ? "—" : money(values[at])));
}

// Andamento in miniatura per la pagina principale (usa i totali in centesimi).
function sparkline(values) {
  const low = Math.min(...values), high = Math.max(...values);
  const points = values.map((v, i) => `${(i * 300) / (values.length - 1)} ${46 - ((v - low) / (high - low || 1)) * 40}`);
  return svg("svg", { viewBox: "0 0 300 52", class: "spark", preserveAspectRatio: "none", "aria-hidden": "true" },
    svg("path", { d: `M${points.join("L")}L300 52L0 52Z`, class: "area" }),
    svg("path", { d: `M${points.join("L")}`, class: "stroke" }));
}

// Riga di categoria: icona, nome, importo e barra che mostra il peso rispetto alla più grande.
function categoryContent(category, label, value, max, count) {
  const share = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return [
    category ? Icons.forCategory(category) : null,
    el("span", { className: "label" },
      el("span", { textContent: label }),
      count === undefined ? null : el("small", { className: "muted", textContent: count === 1 ? "1 movimento" : `${count} movimenti` }),
      max > 0 && value > 0 ? svg("svg", { class: "share", viewBox: "0 0 100 4", preserveAspectRatio: "none", "aria-hidden": "true" },
        svg("rect", { width: 100, height: 4, class: "track" }), svg("rect", { width: share, height: 4, class: "fill" })) : null),
    el("span", { className: "amount", textContent: money(value) }),
    Icons.icon("next", "icon chev"),
  ].filter(Boolean);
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
function categoryRow(key, label, value, list, category, max = 0) {
  const open = chartView.open === key;
  const button = el("button", { type: "button", className: "cat", ariaExpanded: String(open) },
    ...categoryContent(category, label, value, max, list.length));
  button.addEventListener("click", () => { chartView.open = open ? null : key; renderCharts(); });
  return el("li", {}, button, open ? movementList(list) : null);
}

function renderSpending(months, list, category) {
  const family = category === "Famiglia";
  const spending = list.filter((e) => (family ? e.kind === "famiglia" : e.kind === "spesa" && (!category || e.category === category)));
  const totals = months.map((m) => Charts.total(spending.filter((e) => e.month === m)));
  const selected = months.includes(chartView.month) ? chartView.month : null;
  const f = frame(months, Math.min(0, ...totals), Math.max(0, ...totals) * 1.08, "Spese totali per mese", selected,
    (m) => { chartView.month = chartView.month === m ? null : m; chartView.open = null; renderCharts(); });
  totals.forEach((v, i) => {
    const width = Math.min(f.band * 0.65, 30);
    bar(f, f.x(i) - width / 2, width, 0, v, !selected || months[i] === selected ? "c1" : "c1 faded");
    if (months.length <= 12 && v) {
      const label = svg("text", { x: f.x(i), y: f.y(Math.max(v, 0)) - 3, "text-anchor": "middle", class: "value" });
      label.textContent = shortValue(v);
      f.data.append(label);
    }
  });
  const scope = selected ? spending.filter((e) => e.month === selected) : spending;
  const nodes = [f.root,
    totalRow(category || "Tutte le spese",
      [selected ? longMonth(selected) : "Totale del periodo", $("g-account").value ? accountName($("g-account").value) : null].filter(Boolean).join(" · "),
      money(Charts.total(scope)))];
  if (selected) {
    const sorted = Charts.byCategory(scope);
    const max = Math.max(0, ...sorted.map((c) => c.cents));
    const rows = sorted.map((c) => categoryRow("mese:" + c.category, categoryName(c.category), c.cents,
      scope.filter((e) => e.category === c.category), c.category, max));
    if (family) rows.push(categoryRow("mese:Famiglia", "Famiglia", Charts.total(scope), scope, "Famiglia"));
    nodes.push(el("ul", { className: "cats" }, ...rows));
    const home = list.filter((e) => e.kind === "famiglia" && e.month === selected);
    if (!category && home.length) nodes.push(el("h3", { textContent: "Famiglia (a parte, non nel totale)" }),
      el("ul", { className: "cats" }, categoryRow("mese:Famiglia", "Famiglia, netto", Charts.total(home), home, "Famiglia")));
    if (!rows.length) nodes.push(el("p", { className: "muted", textContent: "Nessuna spesa con questi filtri." }));
  }
  $("g-spending").replaceChildren(...nodes);
}

function renderSavings(months, list) {
  const savings = months.map((m) => Charts.summary(list.filter((e) => e.month === m)).saving);
  const selected = months.includes(chartView.savingsMonth) ? chartView.savingsMonth : null;
  const high = Math.max(0, ...savings), low = Math.min(0, ...savings);
  const room = (high - low) * 0.1;
  const f = frame(months, low ? low - room : 0, high ? high + room : 0, "Risparmio per mese", selected,
    (m) => { chartView.savingsMonth = chartView.savingsMonth === m ? null : m; renderCharts(); });
  savings.forEach((v, i) => {
    const width = Math.min(f.band * 0.65, 30);
    const cls = v < 0 ? "negative" : "c3";
    bar(f, f.x(i) - width / 2, width, 0, v, !selected || months[i] === selected ? cls : cls + " faded");
    if (months.length <= 12 && v) {
      const label = svg("text", { x: f.x(i), y: v < 0 ? f.y(v) + 10 : f.y(v) - 3, "text-anchor": "middle", class: "value" });
      label.textContent = (v > 0 ? "+" : "") + shortValue(v);
      f.data.append(label);
    }
  });
  const scope = selected ? list.filter((e) => e.month === selected) : list;
  const s = Charts.summary(scope);
  // Le uscite comprendono la Famiglia: così entrate meno uscite fa il risparmio.
  const incomes = scope.filter((e) => e.kind === "entrata");
  const outgoing = scope.filter((e) => e.kind === "spesa" || e.kind === "famiglia");
  // Entrate e uscite: due riquadri toccabili che aprono i movimenti.
  const flow = (key, label, icon, tint, value) => {
    const open = chartView.open === key;
    const button = el("button", { type: "button", className: "flow", ariaExpanded: String(open) },
      Icons.avatar(icon, tint),
      el("small", { textContent: label }),
      el("strong", { textContent: money(value) }));
    button.addEventListener("click", () => { chartView.open = open ? null : key; renderCharts(); });
    return button;
  };
  // Risparmio: riquadro grande, con la parte delle entrate che è rimasta.
  const rate = s.income > 0 && s.saving > 0 ? Math.min(100, Math.round((s.saving / s.income) * 100)) : null;
  const saved = el("div", { className: s.saving < 0 ? "saved loss" : "saved" }, ...[
    el("div", { className: "saved-head" },
      el("span", {}, el("b", { textContent: "Risparmio" }), el("small", { textContent: selected ? longMonth(selected) : "Totale del periodo" })),
      rate === null ? null : el("span", { className: "pill", textContent: `${rate}% delle entrate` })),
    el("strong", { textContent: (s.saving > 0 ? "+" : "") + money(s.saving) }),
    rate === null ? null : svg("svg", { class: "meter", viewBox: "0 0 100 6", preserveAspectRatio: "none", "aria-hidden": "true" },
      svg("rect", { width: 100, height: 6, class: "track" }), svg("rect", { width: rate, height: 6, class: "fill" })),
  ].filter(Boolean));
  saved.querySelector(".pill")?.setAttribute("title", "Parte delle entrate che non hai speso");
  $("g-savings").replaceChildren(...[
    f.root,
    saved,
    el("div", { className: "flows" },
      flow("entrate", "Entrate", "incoming", 3, s.income),
      flow("uscite", "Uscite", "outgoing", 5, s.spend + s.familyNet)),
    chartView.open === "entrate" ? movementList(incomes) : null,
    chartView.open === "uscite" ? movementList(outgoing) : null,
  ].filter(Boolean));
}

// Il riquadro di una categoria in un anno: netto, pagato e rimborsato, voci e movimenti.
function categoryBox(year, category, entries) {
  const d = Charts.detail(entries, category, Classifier.stem);
  const shown = d.parts.slice(0, 6);
  const rest = d.parts.slice(6);
  const family = category === "Famiglia";
  // Casa: un numero solo, con l'indicazione di quanto sono le bollette.
  const house = category === Charts.HOUSE;
  const bills = d.parts.find((p) => p.label === "Bollette");
  return el("div", { className: "box" }, ...[
    totalRow(categoryName(category), `Netto ${year}`, money(d.net)),
    el("p", { className: "muted small", textContent: family
      ? `Uscite ${money(d.paid)}, entrate ${money(d.refunded)}.`
      : `Pagati ${money(d.paid)}, rimborsati o stornati ${money(d.refunded)}.` }),
    house
      ? (bills ? el("p", { className: "small", textContent: `Bollette incluse: circa ${euro0.format(bills.cents / 100)}.` }) : null)
      : el("ul", { className: "values" }, ...shown.map((p) => line(p.label, money(p.cents))),
        rest.length ? line(`Altre ${rest.length} voci`, money(Charts.total(rest))) : null),
    d.advance ? el("p", { className: "warning small", textContent: `Include ${money(d.advance)} di quote ricevute in anticipo per mesi successivi: senza, il netto sarebbe ${money(d.net + d.advance)}.` }) : null,
    el("ul", { className: "cats" }, categoryRow("anno:" + category, "Movimenti dell'anno", d.net, d.rows))].filter(Boolean));
}

// Spese totali di ogni anno, di tutti i conti: anno → categorie → riquadro della categoria scelta.
function renderYears() {
  const all = Charts.entries(state.transactions);
  const years = [...new Set(all.map((e) => e.month.slice(0, 4)))].sort().reverse();
  const toggle = (key, value) => () => {
    chartView[key] = chartView[key] === value ? null : value;
    if (key === "year") chartView.yearCategory = null;
    chartView.open = null;
    renderCharts();
  };
  const row = (label, value, open, onClick, category = null, max = 0) => {
    const button = el("button", { type: "button", className: "cat", ariaExpanded: String(open) },
      ...categoryContent(category, label, value, max));
    button.addEventListener("click", onClick);
    return button;
  };
  $("g-years").replaceChildren(el("ul", { className: "cats" }, ...years.map((year) => {
    const entries = all.filter((e) => e.month.startsWith(year));
    const open = chartView.year === year;
    const item = el("li", {}, row("Anno " + year, Charts.summary(entries).spend, open, toggle("year", year)));
    if (!open) return item;
    const categories = Charts.byCategory(entries);
    const family = entries.filter((e) => e.kind === "famiglia");
    if (family.length) categories.push({ category: "Famiglia", cents: Charts.total(family) });
    const max = Math.max(0, ...categories.map((c) => c.cents));
    item.append(el("ul", { className: "cats nested" }, ...categories.map((c) => {
      const chosen = chartView.yearCategory === c.category;
      return el("li", {}, row(c.category === "Famiglia" ? "Famiglia (a parte)" : categoryName(c.category), c.cents, chosen, toggle("yearCategory", c.category), c.category, max),
        chosen ? categoryBox(year, c.category, entries) : null);
    })));
    return item;
  })));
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
  const list = Charts.entries(state.transactions).filter((e) => months.includes(e.month));
  // Conto e categoria filtrano solo le spese per mese.
  const ofAccount = list.filter((e) => !account || e.account === account);
  const active = [account, category].filter(Boolean).length;
  $("g-toggle").querySelector("span").textContent = active ? `Filtri · ${active}` : "Filtri";

  const queued = list.filter((e) => e.kind === "coda").length;
  $("g-queued").hidden = !queued;
  $("g-queued").textContent = `${queued} movimenti da classificare in questo periodo non sono nei grafici.`;
  renderWealth(months);
  renderSpending(months, ofAccount, category);
  renderSavings(months, list);
  renderYears();
}

function bindCharts() {
  for (const id of ["g-period", "g-account", "g-category"]) {
    $(id).addEventListener("input", () => {
      chartView.month = chartView.wealthMonth = chartView.savingsMonth = chartView.open = null;
      renderCharts();
    });
  }
  $("g-wealth-account").addEventListener("input", renderCharts);
}
