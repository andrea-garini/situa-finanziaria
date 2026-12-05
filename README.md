# situa-finanziaria

App web statica di finanza personale: HTML e JavaScript, database e login su Supabase.

## Funzioni (prima versione)
- Login con email e password
- Lista movimenti con filtri per mese, conto, categoria e testo
- Coda "Da classificare"
- Inserimento manuale dei movimenti
- Gestione dei conti
- Scheda “Grafici”: patrimonio, spese per categoria, entrate e risparmio, affitto e bollette dell'anno (`charts.js`)
- Importazione di uno o più estratti conto insieme (PDF: Imagin, Intesa, Revolut conto, Revolut risparmi, CaixaBank), letti nel browser con pdf.js (cartella `vendor/`)
- Classificazione automatica con regole fisse e memoria delle scelte manuali
- Saldi aggiornati in automatico a ogni import e scheda “Saldi” di sola lettura (`balances.js`)
- Abbinamento dei trasferimenti tra conti propri, con conferma delle coppie (`transfers.js`; test con `node --test`)

## Pubblicazione con GitHub Pages
Settings → Pages → Source: "Deploy from a branch" → branch `main`, cartella `/ (root)`.

## Sicurezza
- Il repository è pubblico: **non caricare estratti conto, Excel, export o dati personali.**
- `config.js` contiene solo la chiave *publishable*. Non aggiungere mai chiavi *secret* o *service_role*.
- Ogni tabella ha la Row Level Security: ogni utente vede solo le proprie righe.
- In Supabase le nuove registrazioni vanno disattivate.
