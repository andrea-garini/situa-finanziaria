"use strict";

const CATEGORIES = [
  "Spese Casa / Bollette", "Spesa Alimentare", "Ristoranti / Bar", "Viaggi / Trasporti",
  "Shopping", "Salute / Palestra", "Abbonamenti", "Tabacchi", "Contanti",
  "Commissioni bancarie", "Investimenti / Trasferimento", "Trasferimento",
  "Famiglia", "Rimborso", "Stipendio", "Vendite", "Interessi", "Altro",
];
const QUEUE = "da_classificare";
const PAGE = 100;

const $ = (id) => document.getElementById(id);
const euro = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" });
const dayFmt = new Intl.DateTimeFormat("it-IT", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const monthFmt = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });

let db;
const emptyState = (userId) => ({
  userId, accounts: [], transactions: [], balances: [], rules: new Map(), shown: PAGE, editing: null, held: [],
});
let state = emptyState(null);

/* ---------- utilità ---------- */

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

function fillSelect(select, options, selected) {
  const previous = selected ?? select.value;
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (options.some(([value]) => value === previous)) select.value = previous;
}

const categoryOptions = (emptyLabel) => [["", emptyLabel], ...CATEGORIES.map((c) => [c, c])];

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const accountName = (id) => state.accounts.find((a) => a.id === id)?.name ?? "—";
const isQueued = (t) => t.status === QUEUE;

function showError(message) {
  $("app-error").textContent = message || "";
  $("app-error").hidden = !message;
  if (message) window.scrollTo({ top: 0 });
}

function describeError(error) {
  if (/fetch|network/i.test(error.message)) {
    return "Impossibile contattare il database. Controlla la connessione; se Supabase è in pausa, riattivalo dalla dashboard.";
  }
  return "Errore: " + error.message;
}

async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// Disabilita il pulsante mentre salva, per evitare doppi inserimenti.
async function busy(button, action, onError = showError) {
  button.disabled = true;
  try {
    onError("");
    await action();
  } catch (error) {
    onError(describeError(error));
  } finally {
    button.disabled = false;
  }
}

/* ---------- dati ---------- */

// Supabase restituisce al massimo 1000 righe per richiesta.
async function loadAllTransactions() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const batch = await run(db.from("transactions").select("*")
      .order("booked_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + 999));
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
}

async function reload() {
  const userId = state.userId;
  const [accounts, transactions, rules, balances] = await Promise.all([
    run(db.from("accounts").select("*").order("name")),
    loadAllTransactions(),
    run(db.from("rules").select("pattern, category")),
    run(db.from("balances").select("account_id, month, value").order("month").order("account_id")),
  ]);
  if (userId !== state.userId) return; // nel frattempo l'utente è uscito
  state.rules = new Map(rules.map((r) => [r.pattern, r.category]));
  state.accounts = accounts;
  state.transactions = transactions;
  state.balances = balances;
  render();
  applyRulesToQueue();
}

// Ricorda la scelta manuale: la prossima volta la stessa descrizione viene classificata da sola.
async function learn(description, category) {
  if (!category || Classifier.alwaysQueue(description)) return;
  const pattern = Classifier.stem(description);
  if (state.rules.get(pattern) === category) return;
  try {
    await run(db.from("rules").upsert({ pattern, category }, { onConflict: "user_id,pattern" }));
    state.rules.set(pattern, category);
  } catch { /* la scelta è già salvata sul movimento: la memoria è un di più */ }
}

// Applica le regole alle righe ancora in coda (es. dopo aver scelto una categoria per un esercente).
async function applyRulesToQueue() {
  const byCategory = new Map();
  for (const t of state.transactions) {
    if (t.status !== QUEUE || Classifier.alwaysQueue(t.description)) continue;
    const category = Classifier.classify(t.description, state.rules, 0, t.amount);
    if (!category) continue;
    byCategory.set(category, [...(byCategory.get(category) ?? []), t.id]);
  }
  for (const [category, ids] of byCategory) {
    try {
      await run(db.from("transactions").update({ category, status: "auto" }).in("id", ids));
      state.transactions = state.transactions.map((t) => (ids.includes(t.id) ? { ...t, category, status: "auto" } : t));
    } catch { /* resta in coda: si potrà classificare a mano */ }
  }
  if (byCategory.size) render();
}

async function updateTransaction(id, changes) {
  const row = await run(db.from("transactions").update(changes).eq("id", id).select().single());
  state.transactions = state.transactions.map((t) => (t.id === id ? row : t));
  render();
}

/* ---------- viste ---------- */

// Numeri del riquadro "da fare" nella pagina principale: evidenziati solo se c'è qualcosa.
function setCount(id, value) {
  $(id).textContent = value;
  $(id).classList.toggle("pending", value > 0);
}

// Riga di totale: etichetta a sinistra, numero grande di fianco.
function totalRow(label, detail, value) {
  return el("p", { className: "total" },
    el("span", {}, el("b", { textContent: label }), el("small", { textContent: detail })),
    el("strong", { textContent: value }));
}

// I filtri restano chiusi: il pulsante apre e chiude il suo riquadro.
function setPanel(button, open) {
  $(button.dataset.panel).hidden = !open;
  button.setAttribute("aria-expanded", String(open));
}

function render() {
  renderControls();
  renderList();
  renderQueue();
  renderTransfers();
  renderBalances();
  renderAccounts();
  renderHome();
  renderCharts();
}

// Riquadri della pagina principale e numero sulla campanella.
function renderHome() {
  const now = Balances.current(state.accounts, state.transactions, state.balances);
  const known = now.filter((c) => c.value !== null);
  const total = known.reduce((s, c) => s + Math.round(c.value * 100), 0) / 100;
  const last = state.transactions.reduce((d, t) => (t.booked_on > d ? t.booked_on : d), "");
  $("home-wealth").textContent = known.length ? euro.format(total) : "—";
  $("home-wealth-date").textContent = known.length
    ? `${known.length < now.length ? "Parziale · " : ""}Grafici, risparmio e saldi` : "Grafici, risparmio e saldi";
  $("home-import").textContent = last ? `Ultimo movimento: ${dayFmt.format(new Date(last))}` : "Nessun estratto caricato";
  $("home-accounts").textContent = `${state.accounts.length} conti`;
  $("home-movements").textContent = `${state.transactions.length} in tutto`;
  const months = Charts.wealth(state.accounts.filter((a) => Balances.roleOf(a.name)), state.balances, Charts.periodMonths("all", state.transactions))
    .filter((r) => r.total !== null);
  const [previous, latest] = [months.at(-2), months.at(-1)];
  $("home-delta").hidden = !previous;
  if (previous) {
    const change = (latest.total - previous.total) / 100;
    $("home-delta").textContent = `${change >= 0 ? "▲ +" : "▼ "}${euro.format(change)} a ${new Intl.DateTimeFormat("it-IT", { month: "long", timeZone: "UTC" }).format(new Date(latest.month + "-01"))}`;
    $("home-delta").classList.toggle("down", change < 0);
  }
  $("home-spark").replaceChildren(...(months.length > 1 ? [sparkline(months.map((r) => r.total))] : []));
  $("home-recent-card").hidden = state.transactions.length === 0;
  $("home-recent").replaceChildren(...state.transactions.slice(0, 4).map((t) => el("li", {}, txButton(t))));
}

function renderControls() {
  const accounts = state.accounts.map((a) => [a.id, a.name]);
  const months = [...new Set(state.transactions.map((t) => t.booked_on.slice(0, 7)))].sort().reverse();
  fillSelect($("f-month"), [["", "Tutti"], ...months.map((m) => [m, monthFmt.format(new Date(m + "-01"))])]);
  fillSelect($("f-account"), [["", "Tutti"], ...accounts]);
  fillSelect($("f-category"), [["", "Tutte"], [QUEUE, "Da classificare"], ...CATEGORIES.map((c) => [c, c])]);
  $("import-no-accounts").hidden = accounts.length > 0;
  $("import-form").hidden = accounts.length === 0;
}

function filtered() {
  const month = $("f-month").value;
  const account = $("f-account").value;
  const category = $("f-category").value;
  const text = $("f-text").value.trim().toLowerCase();
  return state.transactions.filter((t) =>
    (!month || t.booked_on.startsWith(month)) &&
    (!account || t.account_id === account) &&
    (!category || (category === QUEUE ? isQueued(t) : !isQueued(t) && t.category === category)) &&
    (!text || `${t.description} ${t.note ?? ""}`.toLowerCase().includes(text)));
}

// inList: sotto il nome la categoria (la data è già nell'intestazione del giorno).
function txHead(t, inList = false) {
  const amount = Number(t.amount);
  const category = isQueued(t) ? "Da classificare" : t.category ?? "—";
  const detail = inList ? `${category} · ${accountName(t.account_id)}` : `${dayFmt.format(new Date(t.booked_on))} · ${accountName(t.account_id)}`;
  return el("div", { className: "tx-head" },
    Icons.forCategory(isQueued(t) ? null : t.category),
    el("div", { className: "tx-text" },
      el("strong", { textContent: t.description }),
      el("small", { className: inList && isQueued(t) ? "warning" : "muted", textContent: detail + (inList && t.transfer_id ? " · collegato" : "") }),
      t.note ? el("small", { className: "muted", textContent: "Nota: " + t.note }) : null),
    el("span", { className: amount < 0 ? "amount out" : "amount in", textContent: (amount > 0 ? "+" : "") + euro.format(amount) }));
}

const longDay = new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function txButton(t) {
  const button = el("button", { type: "button", className: "tx" }, txHead(t, true));
  button.addEventListener("click", () => openEdit(t));
  return button;
}

// Movimenti raggruppati per giorno, un riquadro per giorno.
function byDay(rows) {
  const days = new Map();
  for (const t of rows) days.set(t.booked_on, [...(days.get(t.booked_on) ?? []), t]);
  return [...days].map(([day, list]) => el("li", { className: "day" },
    el("h3", { textContent: longDay.format(new Date(day)) }),
    el("div", { className: "group" }, ...list.map(txButton))));
}

function renderList() {
  const rows = filtered();
  $("list-summary").textContent = state.transactions.length === 0
    ? "Nessun movimento. Carica un estratto dalla scheda “Importa”."
    : `${rows.length} movimenti`;
  const active = ["f-month", "f-account", "f-category", "f-text"].filter((id) => $(id).value.trim()).length;
  $("f-toggle").querySelector("span").textContent = active ? `Filtri · ${active}` : "Filtri";
  $("f-toggle").classList.toggle("on", active > 0);
  $("f-reset").hidden = active === 0;
  $("tx-list").replaceChildren(...byDay(rows.slice(0, state.shown)));
  $("more").hidden = rows.length <= state.shown;
}

function renderQueue() {
  const rows = state.transactions.filter(isQueued);
  setCount("queue-count", rows.length);

  // Mantiene scelte e note non ancora salvate sulle altre righe.
  const drafts = new Map([...$("queue-list").querySelectorAll("form")].map((f) =>
    [f.dataset.id, { category: f.elements.category.value, note: f.elements.note.value }]));

  if (rows.length === 0) {
    $("queue-list").replaceChildren(el("li", { className: "card", textContent: "Niente da classificare." }));
    return;
  }
  $("queue-list").replaceChildren(...rows.map((t) => {
    const draft = drafts.get(t.id);
    const select = el("select", { name: "category", required: true, ariaLabel: "Categoria" });
    fillSelect(select, categoryOptions("Scegli categoria…"), draft?.category ?? t.category ?? "");
    const note = el("input", { name: "note", maxLength: 500, placeholder: "Nota", ariaLabel: "Nota", value: draft?.note ?? t.note ?? "" });
    const save = el("button", { type: "submit", className: "primary", textContent: "Salva" });
    const form = el("form", { className: "card" }, txHead(t), el("div", { className: "queue-controls" }, select, note, save));
    form.dataset.id = t.id;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      busy(save, async () => {
        await updateTransaction(t.id, { category: select.value, note: note.value.trim() || null, status: "manuale" });
        await learn(t.description, select.value);
        await applyRulesToQueue();
      });
    });
    return el("li", {}, form);
  }));
}

/* ---------- trasferimenti tra conti ---------- */

function replaceRows(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  state.transactions = state.transactions.map((t) => byId.get(t.id) ?? t);
}

async function callTransfer(name, args) {
  const rows = await run(db.rpc(name, args));
  replaceRows(rows);
}

const confirmPair = (p) => callTransfer("confirm_transfer", { a: p.out.id, b: p.into.id });

function renderTransfers() {
  const pairs = Transfers.propose(state.transactions, state.accounts);
  const sure = pairs.filter((p) => p.warnings.length === 0);
  const linked = new Set(state.transactions.map((t) => t.transfer_id).filter(Boolean)).size;
  setCount("pair-count", pairs.length);
  $("pair-summary").textContent = `${pairs.length} coppie da confermare · ${linked} già collegate`;
  $("pair-all").textContent = `Conferma le ${sure.length} coppie senza avvisi`;
  $("pair-all").hidden = sure.length < 2;

  $("pair-list").replaceChildren(...pairs.map((p) => {
    const yes = el("button", { type: "button", className: "primary", textContent: "Conferma" });
    const no = el("button", { type: "button", textContent: "Non è un trasferimento" });
    yes.addEventListener("click", () => busy(yes, async () => { await confirmPair(p); render(); }));
    no.addEventListener("click", () => busy(no, async () => {
      await callTransfer("reject_transfer", { a: p.out.id, b: p.into.id });
      render();
    }));
    const gap = p.days === 0 ? "Stesso giorno" : Math.abs(p.days) === 1 ? "1 giorno di distanza" : `${Math.abs(p.days)} giorni di distanza`;
    return el("li", { className: "card pair" },
      txHead(p.out), txHead(p.into),
      el("small", { className: "muted", textContent: gap }),
      ...p.warnings.map((w) => el("small", { className: "warning", textContent: w })),
      el("div", { className: "actions" }, yes, no));
  }));
}

async function confirmAllSure(button) {
  const sure = Transfers.propose(state.transactions, state.accounts).filter((p) => p.warnings.length === 0);
  if (!confirm(`Collegare ${sure.length} coppie senza avvisi? Si possono scollegare una per una.`)) return;
  await busy(button, async () => {
    try {
      for (const p of sure) {
        button.textContent = `Collego… ${sure.indexOf(p) + 1} di ${sure.length}`;
        await confirmPair(p);
      }
    } finally {
      render();
    }
  });
}

function renderAccounts() {
  $("quick-accounts").hidden = state.accounts.length > 0;
  const balances = Balances.current(state.accounts, state.transactions, state.balances);
  const known = balances.filter((c) => c.value !== null);
  const sum = known.reduce((s, c) => s + Math.round(c.value * 100), 0) / 100;
  $("accounts-total").hidden = known.length === 0;
  $("accounts-total").replaceChildren(...totalRow("Tutti i conti", known.length < balances.length ? "Saldo parziale" : "Saldo totale", euro.format(sum)).childNodes);
  $("account-list").replaceChildren(...state.accounts.map((a) => {
    const count = state.transactions.filter((t) => t.account_id === a.id).length;
    const now = balances.find((c) => c.account.id === a.id);
    return el("li", { className: "card account" },
      Icons.avatar(a.kind === "investimenti" ? "growth" : "bank", a.kind === "investimenti" ? 3 : 1),
      el("div", { className: "tx-text" },
        el("strong", { textContent: a.name }),
        el("small", { className: "muted", textContent: `${a.kind} · ${count} movimenti` })),
      el("span", { className: "amount", textContent: now?.value === null || !now ? "—" : euro.format(now.value) }));
  }));
}

const PAGES = {
  home: "", grafici: "Dashboard", importa: "Importa", conti: "Conti", movimenti: "Movimenti",
  coda: "Da classificare", trasferimenti: "Trasferimenti",
};

// La pagina aperta sta nell'indirizzo (#grafici, ...): così funziona anche il tasto indietro.
function showPage() {
  const asked = location.hash.slice(1);
  const name = Object.hasOwn(PAGES, asked) ? asked : "home";
  for (const page of Object.keys(PAGES)) $("tab-" + page).hidden = page !== name;
  $("page-bar").hidden = name === "home";
  $("page-title").textContent = PAGES[name];
  $("app-view").dataset.page = name;
  for (const button of $("page-bar").querySelectorAll("button[data-page]")) button.hidden = button.dataset.page !== name;
  for (const button of document.querySelectorAll("button[data-panel]")) setPanel(button, false);
  for (const dialog of [$("balances-dialog"), $("account-dialog")]) if (dialog.open) dialog.close();
  showError("");
  renderCharts();
  window.scrollTo({ top: 0 });
}

/* ---------- importazione estratti conto ---------- */

function resetImport() {
  state.held = [];
  $("import-report").replaceChildren();
  $("import-force").hidden = true;
  importMessage("", false);
}

function importMessage(text, isError) {
  const el = $("import-message");
  el.textContent = text;
  el.className = isError ? "error" : "muted";
  el.hidden = !text;
}

async function readStatement(file) {
  await import("./vendor/polyfill-stream.mjs");
  const pdfjs = await import("./vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.wrapper.mjs", location.href).href;
  const bytes = new Uint8Array(await file.arrayBuffer());
  // pdf.js consuma il buffer che riceve: ogni lettura ne usa una copia.
  const revolut = await RevolutParser.parsePdf(pdfjs, bytes.slice());
  if (revolut) return revolut;
  // Prima di Imagin: le righe in uscita di CaixaBank hanno lo stesso formato.
  const caixa = await CaixaParser.parsePdf(pdfjs, bytes.slice(), ImaginParser.itemsToLines);
  if (caixa) return caixa;
  const imagin = await ImaginParser.parsePdf(pdfjs, bytes.slice());
  return imagin.rows.length ? imagin : IntesaParser.parsePdf(pdfjs, bytes.slice());
}

function report(title, lines, warnings = []) {
  $("import-report").append(el("div", { className: "report" },
    el("strong", { textContent: title }),
    ...lines.map((l) => el("small", { className: "muted", textContent: l })),
    ...warnings.map((w) => el("small", { className: "warning", textContent: w }))));
}

// Inserisce i movimenti non ancora presenti e restituisce quanti sono.
async function importRows(statement, account) {
  const known = new Set(state.transactions.filter((t) => t.account_id === account.id).map((t) => t.dedupe_key));
  const rows = statement.rows.filter((r) => !known.has(r.dedupe_key)).map((r) => {
    // I parser Revolut sanno già classificare i movimenti che si capiscono dalla struttura.
    // Bizum e IMMEDIATE TFR si alternano tra due categorie: il numero d'ordine parte da zero a ogni import.
    const category = r.category ?? Classifier.classify(r.description, state.rules, 0, r.amount);
    return {
      account_id: account.id,
      booked_on: r.booked_on,
      description: r.description,
      amount: r.amount,
      running_balance: r.running_balance ?? null,
      category,
      status: category ? "auto" : QUEUE,
      dedupe_key: r.dedupe_key,
    };
  });
  let inserted = 0;
  let queued = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const done = await run(db.from("transactions")
      .upsert(rows.slice(i, i + 200), { onConflict: "user_id,account_id,dedupe_key", ignoreDuplicates: true }).select("id, status"));
    inserted += done.length;
    queued += done.filter((r) => r.status === QUEUE).length;
  }
  return { inserted, queued };
}

// Importa gli estratti letti e poi ricalcola i saldi dei loro conti.
async function importStatements(items) {
  if (!items.length) return;
  for (const { name, statement, account } of items) {
    importMessage(`Importo ${name}…`, false);
    const { inserted, queued } = await importRows(statement, account);
    report(`${account.name} · ${name}`, [
      inserted ? `${inserted} movimenti nuovi, ${queued} in “Da classificare”` : "Nessun movimento nuovo",
    ]);
  }
  importMessage("Aggiorno i saldi…", false);
  await reload();
  const dates = items.flatMap((i) => i.statement.rows.map((r) => r.booked_on)).sort();
  const result = Balances.updates({
    accounts: state.accounts,
    transactions: state.transactions,
    balances: state.balances,
    accountIds: items.map((i) => i.account.id),
    through: dates.at(-1),
    today: today(),
  });
  if (result.rows.length) {
    await run(db.from("balances").upsert(result.rows, { onConflict: "user_id,account_id,month" }));
    await reload();
  }
  const now = Balances.current(state.accounts, state.transactions, state.balances)
    .filter((c) => items.some((i) => i.account.id === c.account.id) && c.value !== null)
    .map((c) => `${c.account.name}: ${euro.format(c.value)} al ${dayFmt.format(new Date(c.date))}`);
  const saved = result.rows.map((r) => `${accountName(r.account_id)}, ${monthFmt.format(new Date(r.month))}: ${euro.format(r.value)}`);
  const pairs = Transfers.propose(state.transactions, state.accounts).length;
  report("Saldi aggiornati", [
    ...now,
    ...(saved.length ? ["Fine mese salvati:", ...saved] : ["Saldi di fine mese: nessuna modifica"]),
    ...(pairs ? [`${pairs} coppie da confermare nella scheda “Trasferimenti”`] : []),
  ], result.warnings);
  importMessage("Fatto.", false);
}

async function importFiles(files) {
  resetImport();
  if (!files.length) return;
  const userId = state.userId;
  const ready = [];
  for (const file of files) {
    importMessage(`Lettura di ${file.name}…`, false);
    try {
      const statement = await readStatement(file);
      if (userId !== state.userId) return;
      // Un estratto Revolut può non avere movimenti: allora ha almeno il saldo finale.
      const empty = statement.rows.length === 0 && (statement.closingBalance === undefined || statement.closingBalance === null);
      const account = empty ? null : Balances.accountFor(statement, state.accounts);
      if (empty) report(file.name, [], ["Non ho trovato movimenti: è un estratto Imagin, Intesa, Revolut o CaixaBank in PDF?"]);
      else if (!account) report(file.name, [], [`Non trovo il conto per un estratto ${statement.bank}: controlla la scheda “Conti”.`]);
      // Un file letto con dubbi non si importa da solo.
      else if (statement.warnings.length) {
        state.held.push({ name: file.name, statement, account });
        report(`${account.name} · ${file.name}`, ["Non importato: la lettura ha dato avvisi."], statement.warnings);
      } else ready.push({ name: file.name, statement, account });
    } catch (error) {
      report(file.name, [], ["Impossibile leggere il PDF: " + error.message]);
    }
  }
  $("import-force").hidden = state.held.length === 0;
  importMessage("", false);
  await importStatements(ready);
}

// Blocca la scelta dei file finché l'import non è finito.
async function runImport(action) {
  const input = $("import-form").elements.files;
  input.disabled = true;
  await busy($("import-force"), action, (text) => importMessage(text, true));
  input.disabled = false;
  input.value = "";
}

/* ---------- saldi ---------- */

function renderBalances() {
  const now = Balances.current(state.accounts, state.transactions, state.balances);
  $("balance-now").replaceChildren(...now.map((c) => el("li", {},
    el("div", { className: "tx-text" },
      el("span", { textContent: c.account.name }),
      el("small", { className: "muted", textContent: c.date ? `al ${dayFmt.format(new Date(c.date))}` : "nessun estratto" }),
      c.gap ? el("small", { className: "warning", textContent: "Manca un periodo: carica l'estratto che lo copre." }) : null),
    el("span", { className: "amount", textContent: c.value === null ? "—" : euro.format(c.value) }))));
  const total = now.reduce((s, c) => s + Math.round((c.value ?? 0) * 100), 0) / 100;
  const detail = now.some((c) => c.value === null) ? "Totale parziale" : "Totale di tutti i conti";
  $("balance-total").replaceChildren(...(now.some((c) => c.value !== null) ? totalRow("Patrimonio", detail, euro.format(total)).childNodes : []));

  const tracked = state.accounts.filter((a) => Balances.roleOf(a.name));
  const rows = Balances.history(state.accounts, state.balances);
  const cell = (tag, textContent) => el(tag, { textContent });
  $("balance-history").replaceChildren(
    el("thead", {}, el("tr", {}, cell("th", "Mese"), cell("th", "Patrimonio"), ...tracked.map((a) => cell("th", a.name)))),
    el("tbody", {}, ...rows.map((r) => el("tr", {},
      cell("th", monthFmt.format(new Date(r.month))),
      cell("td", euro.format(r.total) + (r.complete ? "" : " *")),
      ...r.values.map((v) => cell("td", v === null ? "—" : euro.format(v)))))));
  $("balance-note").hidden = rows.every((r) => r.complete);
}

/* ---------- modifica ---------- */

function openEdit(t) {
  state.editing = t;
  const form = $("edit-form");
  $("edit-info").textContent = `${dayFmt.format(new Date(t.booked_on))} · ${t.description} · ${euro.format(Number(t.amount))}`;
  fillSelect(form.elements.category, categoryOptions("Da classificare"), isQueued(t) ? "" : t.category ?? "");
  form.elements.note.value = t.note ?? "";
  const automatic = Charts.refundCategory({ ...t, refund_category: null });
  fillSelect(form.elements.refund_category, [
    ["", `Automatica (${automatic})`], [Charts.UNASSIGNED, Charts.UNASSIGNED],
    ...CATEGORIES.filter((c) => !Charts.NOT_SPENDING.includes(c)).map((c) => [c, c]),
  ], t.refund_category ?? "");
  $("edit-refund").hidden = form.elements.category.value !== "Rimborso";
  const other = t.transfer_id && state.transactions.find((x) => x.transfer_id === t.transfer_id && x.id !== t.id);
  $("edit-transfer").hidden = !t.transfer_id;
  $("edit-transfer-info").textContent = other
    ? `Collegato a: ${dayFmt.format(new Date(other.booked_on))} · ${accountName(other.account_id)} · ${other.description}`
    : "Collegato a un movimento che non c'è più.";
  // Si possono eliminare solo i movimenti inseriti a mano.
  $("edit-delete").hidden = !t.dedupe_key.startsWith("manual:");
  editError("");
  $("edit-dialog").showModal();
}

function editError(message) {
  $("edit-error").textContent = message || "";
  $("edit-error").hidden = !message;
}

function accountError(message) {
  $("account-error").textContent = message || "";
  $("account-error").hidden = !message;
}

/* ---------- sessione ---------- */

async function applySession(session) {
  const userId = session?.user.id ?? null;
  $("loading").hidden = true;
  $("login-view").hidden = !!userId;
  $("app-view").hidden = !userId;
  if (userId === state.userId) return;
  state = emptyState(userId);
  resetImport();
  // Nessun dato del vecchio utente resta nella pagina.
  for (const form of document.querySelectorAll("form")) form.reset();
  $("queue-list").replaceChildren();
  $("pair-list").replaceChildren();
  if ($("edit-dialog").open) $("edit-dialog").close();
  if (!userId) history.replaceState(null, "", location.pathname + location.search);
  showPage();
  render();
  if (!userId) return;
  $("list-summary").textContent = "Caricamento…";
  try {
    await reload();
  } catch (error) {
    $("list-summary").textContent = "";
    showError(describeError(error));
  }
}

/* ---------- eventi ---------- */

function bindEvents() {
  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector("button");
    button.disabled = true;
    $("login-error").hidden = true;
    const { error } = await db.auth.signInWithPassword({
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
    });
    button.disabled = false;
    if (error) {
      $("login-error").textContent = /invalid login/i.test(error.message)
        ? "Email o password non corretti." : describeError(error);
      $("login-error").hidden = false;
    }
  });

  $("logout").addEventListener("click", () => db.auth.signOut({ scope: "local" }));

  window.addEventListener("hashchange", showPage);
  for (const button of document.querySelectorAll("button[data-panel]")) {
    button.addEventListener("click", () => setPanel(button, $(button.dataset.panel).hidden));
  }
  for (const button of document.querySelectorAll("[data-close]")) {
    button.addEventListener("click", () => button.closest("dialog").close());
  }
  $("open-balances").addEventListener("click", () => $("balances-dialog").showModal());
  $("add-account").addEventListener("click", () => {
    $("account-form").reset();
    accountError("");
    $("account-dialog").showModal();
  });
  $("f-reset").addEventListener("click", () => {
    for (const id of ["f-month", "f-account", "f-category", "f-text"]) $(id).value = "";
    state.shown = PAGE;
    renderList();
  });

  for (const id of ["f-month", "f-account", "f-category", "f-text"]) {
    $(id).addEventListener("input", () => { state.shown = PAGE; renderList(); });
  }
  $("more").addEventListener("click", () => { state.shown += PAGE; renderList(); });

  $("account-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target;
    const name = form.elements.name.value.trim();
    if (!name) return;
    busy(event.submitter ?? form.querySelector("[type=submit]"), async () => {
      await run(db.from("accounts").insert({ name, kind: form.elements.kind.value }));
      form.reset();
      $("account-dialog").close();
      await reload();
    }, accountError);
  });

  $("create-defaults").addEventListener("click", (event) => {
    busy(event.target, async () => {
      await run(db.from("accounts").insert([
        { name: "Imagin", kind: "corrente" },
        { name: "Intesa San Paolo", kind: "corrente" },
        { name: "Revolut conto", kind: "corrente" },
        { name: "Revolut investimenti", kind: "investimenti" },
      ]));
      await reload();
    });
  });

  $("import-form").addEventListener("submit", (event) => event.preventDefault());
  $("import-form").elements.files.addEventListener("change", (event) => {
    const files = [...event.target.files];
    runImport(() => importFiles(files));
  });
  $("import-force").addEventListener("click", () => runImport(async () => {
    const items = state.held;
    state.held = [];
    await importStatements(items);
    $("import-force").hidden = true;
  }));

  $("pair-all").addEventListener("click", (event) => confirmAllSure(event.currentTarget));
  $("edit-unpair").addEventListener("click", (event) => {
    busy(event.target, async () => {
      await callTransfer("unpair_transfer", { row_id: state.editing.id });
      render();
      $("edit-dialog").close();
    }, editError);
  });

  $("edit-form").elements.category.addEventListener("input", (event) => {
    $("edit-refund").hidden = event.target.value !== "Rimborso";
  });
  bindCharts();

  $("edit-cancel").addEventListener("click", () => $("edit-dialog").close());
  $("edit-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const f = event.target.elements;
    const category = f.category.value || null;
    busy(event.submitter, async () => {
      const t = state.editing;
      await updateTransaction(t.id, {
        category,
        status: category ? "manuale" : QUEUE,
        note: f.note.value.trim() || null,
        refund_category: category === "Rimborso" ? f.refund_category.value || null : null,
      });
      await learn(t.description, category);
      await applyRulesToQueue();
      $("edit-dialog").close();
    }, editError);
  });
  $("edit-delete").addEventListener("click", (event) => {
    const t = state.editing;
    if (!confirm(`Eliminare definitivamente “${t.description}”?`)) return;
    busy(event.target, async () => {
      if (t.transfer_id) await callTransfer("unpair_transfer", { row_id: t.id });
      await run(db.from("transactions").delete().eq("id", t.id));
      state.transactions = state.transactions.filter((x) => x.id !== t.id);
      render();
      $("edit-dialog").close();
    }, editError);
  });
}

function start() {
  if (!window.supabase) {
    $("loading").textContent = "Impossibile caricare la libreria di Supabase. Controlla la connessione e ricarica la pagina.";
    return;
  }
  const { supabaseUrl, supabaseKey } = window.APP_CONFIG;
  db = window.supabase.createClient(supabaseUrl, supabaseKey);
  Icons.fill(document);
  bindEvents();
  // setTimeout: Supabase sconsiglia di chiamare il client dentro questa callback.
  db.auth.onAuthStateChange((_event, session) => setTimeout(() => applySession(session), 0));
}

start();
