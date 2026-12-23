# Plan: secțiunea privată „Investiții” pe geoli.eu

## Context
George vrea, pe geoli.eu, o zonă ascunsă, doar pentru el, accesibilă de pe orice dispozitiv, care să țină loc de
**Investment Policy Statement (IPS)**, de planificator FIRE (vârstă, capital, contribuție lunară + creștere anuală %,
ani de investit, cheltuieli la pensie, SWR, inflație), de **registru de portofoliu** (acțiuni, ETF-uri, obligațiuni,
acțiuni BVB, titluri de stat, Pilon 2/3), de **calculator fiscal pentru rezident RO** (toate pragurile editabile, pe ani),
cu **grafice** bune și **rapoarte anuale**. `Downloads/plan.html` (calculator single-file cu Chart.js: proiecție,
Monte Carlo, alocare, glidepath, CASS, decumulare) e punctul de plecare pentru logică, nu un șablon de copiat.

Decizii luate cu George:
- Intrare: **scurtătură secretă de tastatură** pe orice pagină (`g` apoi `i`) → `/vault/invest/`. Nimic vizibil.
- Date: **registru de tranzacții + instantanee anuale** (31 dec).
- Prețuri: **automat zilnic** (cursuri BNR + prețuri din surse gratuite), cu corecție manuală.
- Are: broker străin, broker românesc (BVB), titluri de stat (Tezaur/Fidelis), Pilon 2/3.

## „Echipa de experți” — ce aduce fiecare rol
| Rol | Contribuție în plan |
|---|---|
| Planificator financiar (CFP/FIRE) | Model FI: număr FI, Coast FI, Monte Carlo, risc de secvență, glidepath/bond tent, strategii de retragere (SWR fix, guardrails Guyton-Klinger, VPW). Totul **în termeni reali** + afișare nominală. |
| Consultant fiscal RO | Motor fiscal **versionat pe ani**: fiecare parametru are valoare, sursă (link ANAF/Cod fiscal) și „verificat la data”. Nimic hardcodat. Ajutor pentru Declarația Unică. |
| Analist cantitativ | XIRR (randament ponderat cu banii), TWR, cost mediu ponderat, curs BNR pe tranzacție, randament real vs inflație, benchmark. Teste unitare pentru toate formulele. |
| Data-viz | Apache ECharts (self-hosted, tree-shaken, fără CDN → CSP neschimbat), paletă din tokenurile site-ului, light/dark. |
| Frontend/arhitect | Pagini Astro sub `/vault/invest/`, logică TS pură în `src/lib/invest/`, UI în română, mobil-first, „mod discret” (ascunde sumele). |
| Securitate | Cloudflare Access + verificare în Worker că e **proprietarul** (nu orice admin/editor). Date în R2 sub prefix invizibil în Files. Backup la fiecare salvare. |

> Aplicația e un **calculator personal**, nu consultanță. Alocarea-țintă, fondurile și textul IPS le scrie George; Claude nu inventează conținut (regula #3 din CLAUDE.md).

## Arhitectură (recomandată)
- **Rute**: `/vault/invest/*` (pagini) și `/vault/api/invest/*` (API). Ambele sunt deja sub Access și `run_worker_first`.
  - `worker/index.ts`: înainte de restul rutelor vault, dacă path-ul începe cu `/vault/invest` sau `/vault/api/invest` și
    `user.email ∉ INVEST_EMAILS` (var nouă în `wrangler.jsonc`, = george.lincu@gmail.com) → 404.
  - Paginile vin din `dist/vault/invest/` (build Astro); Worker-ul le servește cu `env.ASSETS.fetch(request)` **după** verificare,
    și suprascrie headerele cu `baseHeaders` (`no-store`, `noindex`) + CSP-ul aplicației.
- **Frontend**: `src/pages/vault/invest/{index,portofoliu,plan,taxe,pensie,ips,rapoarte}.astro`, layout propriu
  `src/layouts/Invest.astro` (fără SEO/JSON-LD, `noindex`), CSS în `src/styles/invest.css`, JS în `src/scripts/invest/*.ts`.
  Fără inline script/style (CI-ul verifică). Paginile NU apar în sitemap (`src/pages/sitemap.xml.ts` e manual — ok).
- **Logică pură**: `src/lib/invest/` — `projection.ts`, `montecarlo.ts`, `withdrawal.ts`, `ledger.ts` (cost mediu ponderat,
  câștig realizat), `returns.ts` (XIRR, TWR), `tax-ro.ts`, `fx.ts`, `types.ts`. Testate cu **vitest** (dev dep nou, adăugat în CI).
- **Stocare R2** (bucket existent `geoli-vault`), prefix `invest/`, ascuns din Files pentru toți (modific `list`/`canRead`):
  - `invest/data.json` — setări plan, conturi, instrumente, tranzacții, ținte de alocare, scenarii.
  - `invest/tax-rules.json` — parametri fiscali pe ani. `invest/ips.json` — versiuni IPS.
  - `invest/prices/<an>.json`, `invest/fx/<an>.json` — istoric zilnic. `invest/snapshots/<an>-12-31.json`.
  - `invest/backups/<timestamp>.json` — copie la fiecare salvare (păstrează ultimele 50). Concurență optimistă cu ETag.
- **Prețuri**: Cron Trigger în `wrangler.jsonc` (`triggers.crons`, gratuit), zilnic după închidere: curs BNR
  (`bnr.ro/nbrfxrates.xml`; istoric din fișierele anuale BNR), prețuri ETF/acțiuni din sursă gratuită aleasă după test
  (Yahoo chart / Stooq / BVB). Doar tickere în cereri, nicio dată personală. Eșec → păstrează ultimul preț + avertisment.
- **Scurtătură**: în `src/scripts/site.ts`, listener `keydown` pentru secvența `g`,`i` (ignorat în input-uri) → `/vault/invest/`.

## Funcționalități (pe pagini)
1. **Panou** — avere netă, progres FI (%), ani până la FI, Coast FI, rata de economisire, alocare vs țintă (benzi de drift),
   alerte IPS (rebalansare, fond de urgență, termen Declarația Unică).
2. **Portofoliu** — conturi (broker RO/străin, Tezaur/Fidelis, Pilon 2/3, cash), instrumente (clasă, regiune, monedă, acumulare/distribuție),
   tranzacții (cumpărare/vânzare/dividend/dobândă/comision/transfer), poziții calculate, valori în EUR și RON, scară de scadențe titluri de stat,
   **calculator de rebalansare prin contribuții** (cât din contribuția lunară merge unde ca să te apropii de ținta ta).
3. **Plan & proiecție** — toate input-urile din plan.html + creștere anuală a contribuției, inflație, randament real per clasă;
   proiecție deterministă + **Monte Carlo** (normal și bootstrap istoric), scenarii salvate și comparate, analiză de senzitivitate.
4. **Pensie / retragere** — SWR fix, guardrails, VPW; glidepath / bond tent; Pilon 2/3 și pensia de stat (opțional, introdusă manual);
   venit net după taxe în pensie; durată portofoliu și moștenire.
5. **Taxe RO** — parametri pe ani editabili (impozit câștig capital broker străin / reținere broker RO pe durata deținerii, dividende,
   credit fiscal pentru impozit reținut în străinătate, CASS cu praguri în salarii minime, salariu minim pe an, CAS, reportarea pierderilor,
   scutire titluri de stat, deducere Pilon 3). Calculează pe an: câștig/pierdere realizată (RON, curs BNR), dividende, CASS, total;
   **fișă pentru Declarația Unică** (sume pe categorii, nu depunere automată).
6. **IPS** — document structurat (obiective, orizont, toleranță la risc, alocare-țintă și benzi, reguli de contribuție/rebalansare,
   reguli de retragere, ce NU faci, revizuire anuală), cu versiuni datate; regulile numerice devin verificări automate în Panou.
   Șablonul conține doar titluri și întrebări — conținutul îl scrie George.
7. **Rapoarte anuale** — per an: valoare început/sfârșit, contribuții, câștig de piață, dividende, comisioane, taxe, XIRR & TWR,
   randament real (inflație), alocare la 31 dec vs țintă, respectare IPS, progres FI. Imprimabil → PDF.
8. **Extra** — mod discret (blur sume), export/import JSON + CSV, import CSV de la broker (după ce George dă un export real),
   test de stres („piața scade 40% mâine”).

**Grafice (ECharts)**: avere netă stivuită pe clase (contribuții vs creștere) · evantai Monte Carlo p10/p50/p90 cu linia FI ·
sunburst alocare (clasă → regiune → instrument) · actual vs țintă cu benzi de drift · cascadă anuală (start → contribuții → câștig → dividende → taxe → final) ·
heatmap randamente lunare · drawdown („underwater”) · glidepath pe vârstă · sold în pensie cu benzi guardrails · Sankey contribuție lunară → active ·
tornado senzitivitate · cronologie scadențe titluri de stat · treaptă CASS.

## Faze (un PR per fază, fiecare cu prompt-ul din PROMPTS.md)
| # | Fază | Rezultat vizibil |
|---|---|---|
| 0 | Fundație: rută + gard proprietar + API stocare + layout + scurtătură + ECharts + vitest | `/vault/invest/` se deschide doar pentru George |
| 1 | Plan & proiecție + Monte Carlo + scenarii | Calculatorul din plan.html, mai bun, cu date salvate |
| 2 | Registru portofoliu + rebalansare | Poziții reale, alocare vs țintă |
| 3 | Prețuri & cursuri automate (cron) | Valori actualizate zilnic |
| 4 | Motor fiscal RO + fișă Declarația Unică | Taxe pe an |
| 5 | Pensie / retragere | Strategii de retragere, glidepath |
| 6 | IPS + verificări | Document IPS versionat, alerte |
| 7 | Rapoarte anuale + Panou final | Raport pe fiecare an, PDF |
| 8 | Întărire: backup, export, mod discret, review securitate, documentație | — |

Fazele 1–3 pot rula în paralel după faza 0 (fișiere diferite); 4 depinde de 2+3; 7 depinde de toate.

## Progres faze
- [x] 0 Fundație — owner gate, `/vault/api/invest/<doc>` (ETag + backups), layout, ECharts helper, `g i` shortcut, vitest
- [x] 1 Plan & proiecție — `/vault/invest/plan/`: projection (real + nominal), FI number, Coast FI, years to FI, Monte Carlo in a Web Worker (seeded, normal/lognormal + historical bootstrap from pasted data, sequence-of-returns view), tornado, saved scenarios + comparison; inputs in `data.json` `settings.projection`
- [x] 2 Portofoliu — `/vault/invest/portofoliu/`: CRUD conturi/instrumente/tranzacții, `ledger.ts` (cost mediu ponderat, art. 97 alin. (8^2) Cod fiscal), `portfolio.ts` (evaluare, drift, rebalansare prin contribuții, scadențe), `fx.ts`/`prices.ts` (manual, interfață pentru Faza 3), Pilon 2/3 manual, export CSV
- [x] 3 Prețuri & cursuri — cron (lucrătoare 17:45 + 21:30 UTC), curs BNR + backfill anual, prețuri Yahoo (Xetra/LSE/US/BVB), preț manual, „Actualizează acum”, card pe Panou. Detalii: secțiunea „Surse de date (faza 3)”. Portofoliul folosește aceleași cursuri BNR și prețuri (un singur loc pentru corecțiile manuale): `src/lib/invest/market-sources.ts`
- [x] 4 Taxe RO — `/vault/invest/taxe/`: `tax-ro.ts` (foreign broker yearly net gain + loss carry-forward with cap, RO-broker withholding by FIFO holding period, RO/foreign dividends and interest with capped foreign tax credit, Tezaur/Fidelis exemption, CASS tiers, effective rate, `estimateSales` / `estimateWithdrawal` for Phase 5), per-year parameter editor (source, verified on, confirmed per value), printable „Fișă Declarația Unică” with BNR rates used, CASS step chart. Researched 2025/2026 values in `tax-ro-defaults.ts` (all `confirmed: false` until George confirms). Details: § „Reguli fiscale (faza 4)”
- [x] Extra: import CSV — `/vault/invest/import/` (link „Importă CSV” în Portofoliu → Tranzacții). Detalii: secțiunea „Import CSV”.
- [x] 5 Pensie & retragere — `/vault/invest/pensie/`: `withdrawal.ts` (sumă constantă reală, Guyton-Klinger, VPW, podea și plafon), toate pe același Monte Carlo ca Planul (Web Worker comun, aceeași sămânță, aceleași piețe pentru toate strategiile), glidepath / bond tent pe vârstă, venituri Pilon 2/3 + pensie de stat + altele (nete, introduse de George), venit net după taxe prin `tax-ro.ts` `estimateWithdrawal`, regulile de retragere din IPS afișate lângă rezultate. Detalii: secțiunea „Pensie & retragere (faza 5)”
- [x] Extra: avere netă — `/vault/invest/avere/` (nav „Avere netă”) + card pe Panou: portofoliul din registru + alte active și datorii notate de George, total EUR/RON azi și în timp, lichid vs ilichid, fond de urgență în luni, datorii / active. Detalii: secțiunea „Avere netă”.
- [x] Extra: calendar venituri — `/vault/invest/calendar/` (nav „Calendar”) + card „Încasări în următoarele 30 de zile” pe Panou. Detalii: secțiunea „Calendar venituri”.
- [x] 6 IPS — `/vault/invest/ips/`: editor cu titluri + întrebări (fără răspunsuri scrise), ciornă + versiuni imuabile (dată, notă), diferențe între versiuni, vizualizare pentru tipărire. Reguli verificabile în `ips.json` → `versions[].rules` (`IpsRules`): alertă la ieșirea din bandă (benzile rămân în ținta din Portofoliu), fond de urgență (luni × cheltuieli, conturi alese), contribuție lunară (sumă, zi, păsuire), luna revizuirii, termen Declarația Unică (scris de George), praguri la căderi (% sub maxim, pe un instrument). Alertele pe Panou: `src/lib/invest/ips-checks.ts`. Detalii: secțiunea „IPS (faza 6)”
- [x] 7 Rapoarte anuale & Panou — `/vault/invest/rapoarte/` (listă) și `/vault/invest/rapoarte/<an>/` (raport pe an, tipărire/PDF), instantanee la 31 dec. în `invest/snapshots/` (automate, corectabile, cu inflația anului), `returns.ts` (XIRR, TWR, real), Panou refăcut (cifrele importante sus, alerte comune, avere netă pe clase în timp), navigație pe grupuri, grafice uniformizate. Detalii: secțiunea „Rapoarte anuale & Panou (faza 7)”
- [x] 8 Întărire — export/restaurare (`/vault/invest/date/`), „mod discret”, test de stres pe Panou, un singur termen pentru Declarația Unică, helperi comuni, revizie de securitate. Detalii: secțiunea „Întărire (faza 8)”
- [x] Extra: Imobiliare — `/vault/invest/imobiliare/`: oportunități (locuință / închiriere), avans %, credit fix → IRCC + marjă, DAE, plăți anticipate recurente/oricând, „merită?” vs investit, randament, cumpăr vs chirie, comparație 2–3, legătură cu Avere netă. Detalii: secțiunea „Imobiliare”
- [x] Extra: Lead-uri apartamente (`/vault/invest/lead-uri/`, data.json `propertyLeads`) și Bloc nou (`/vault/invest/bloc-nou/`, data.json `newBuilds`: proiecte, ofertă cu TVA și tranșe, întrebări pornite din ghidul de întâlnire al lui George, documente, raport). Logica: `src/lib/invest/leads.ts` (testată)
- [x] Val 2 / import: preset „Interactive Brokers — Cash Transactions” (dividende, dobânzi, comisioane); rândurile „Withholding Tax” se adaugă ca impozit reținut la dividendul lor (din fișier sau deja înregistrat, `attachWithholdings` în `import.ts`); dobânzile/comisioanele fără simbol rămân la nivel de cont
- [x] Val 3 / expunere: Portofoliu → Alocare arată expunerea pe moneda de tranzacționare și pe regiune (grafic + tabel, aceleași bife Pilon/cash), `exposureBy` în `portfolio.ts`; „Global” nu e descompus pe țări (fără date look-through)
- [x] Rapoarte: „Randamentul fiecărui an” (TWR vs referință, grafic) and „Alocarea la sfârșitul fiecărui an” (by class / region / account / instrument, 100 % stacked bars + table), `allocationByYear` in `report.ts`
- [x] 429 fix: Cloudflare rate limit (40 req / 10 s on `/vault/api/`) was hit by Panou + another page (2 requests per year of market data since 2019). Now one request `GET …/market/years?from=&to=` for all years, and reads retry on 429 (`api-fetch.ts`, Retry-After or 3/6/12 s; saves never retried)
- [x] Feedback dec. 2026: unrealized gain per account (Portofoliu → Rezumat → „Pe conturi”, `unrealizedByAccount`); price job skips gov bonds
  (face value) and instruments no longer held, held ones first (`price-jobs.ts` → `planPriceFetch`, used by `worker/market.ts`; history
  backfill uses `autoPriceable`); broker exchange codes accepted (`EXCHANGE_ALIASES`: AEB, IBIS2, LSEETF, NASDAQ…); „Găsește bursa”
  (`GET /vault/api/invest/market/lookup?isin=&ticker=&currency=`: Yahoo search, then each listing checked for recent prices);
  no-price warning names instrument + account + fix; year-end snapshots recalculated when their computed values are out of date
  (`computedChanged`), George's corrections kept
- [x] Val 1 (calculatoare integrate): Plan „Calculatoare rapide” (`requiredMonthly`, `yearsToAmount`, `costOfDelay` în `projection.ts`), Costuri „Compară două fonduri” (`compareFunds`), Portofoliu → Alocare „Rebalansare completă” (`rebalance.ts` + `withdrawalTax`), Pensie „Proiecție Pilon II/III” (`pensions.ts`)
- [x] Val 1, punctul 2 — Planificare fiscală de final de an: Taxe → tab „Anul acesta” (anul curent până azi: Declarația Unică estimată, venituri realizate pe categorii, pragul CASS atins + cât mai e până la următorul și cât ar costa, pierderi reportate, pierderi nerealizate la brokerul străin pe instrument cu efectul asupra impozitului/CASS dacă ar fi realizate; secțiunile care depind de parametri neconfirmați sunt marcate). Card „Taxe: anul acesta” pe Panou în noiembrie–decembrie sau când baza CASS e la mai puțin de `tax-rules.json` → `planning.cassAlertRon` (implicit 5 000 lei, editabil în tab) de pragul următor. Logica: `src/lib/invest/tax-plan.ts` (`yearPlan`, `cassHeadroom`, `foreignUnrealized`, `lossOffset`, `yearEndCardVisibility`; testată). Doar cifre, informativ, fără recomandări.
- [x] Val 2, punctul 6 — Randament pe instrument și cont: Portofoliu → Poziții, tabelele „Randament pe poziție” și „Pe conturi” + linia „Doar X” (indicele de referință din Rapoarte) pe „Evoluția portofoliului”. Detalii: secțiunea „Randament pe instrument și cont (val 2, punctul 6)”
- [x] Val 3, punctul 10 — Comoditate: comutator EUR/RON în antet, „+ Tranzacție” rapid (și pe telefon), căutare Ctrl+K / „/”, meniul „Mai mult”, ECharts încărcat doar la nevoie. Detalii: secțiunea „Comoditate (val 3, punctul 10)”

- [x] Val 3, punctul 8 — Lead-uri & Bloc nou extra: poze și PDF-uri pe lead (R2 privat), listă de vizionare, e-mail la următorul pas și înainte de tranșe, €/mp pe zone, calendarul plăților. Detalii: secțiunea „Lead-uri & Bloc nou: extra (wave 3, item 8)”
- [x] Extra (după faza 7): indice de referință, rezumat lunar pe e-mail, jurnal de decizii, „Ce-ar fi dacă” (retragere), Costuri (comisioane + TER), „Ce cumpăr luna asta”, aplicație pe ecranul telefonului. Detalii: secțiunea „Extra după faza 7”

Prompt-urile pentru fiecare fază: [PROMPTS.md](PROMPTS.md).

## Întărire (faza 8)
- **Export / restaurare** — page `/vault/invest/date/` (nav group „Date”), API `worker/backup.ts`, logic `src/lib/invest/backup.ts` (tested).
  - `GET /vault/api/invest/backup/export?include=market,state,backups` → one JSON `{ format: "geoli-invest-export", version: 1, exportedAt, groups, files: { "<path under invest/>": <JSON> } }`. Always: `data.json` (incl. real estate, journal, calendar, net worth), `tax-rules.json`, `ips.json`, `alerts.json`, `monthly.json`, `snapshots/*`. Optional: market data (`fx/`, `prices/` — holds manual prices —, `history/`), state (`market-status.json`, `alerts-state.json`, `monthly-state.json`), all backups. Built by string concatenation of the stored texts (no re-serialisation, cheap on CPU); files that don't parse are skipped.
  - `POST …/backup/preview` and `…/backup/restore` take an export, or `{ backup: "backups/…" }` for one automatic backup. Every path goes through `classifyPath()` (anchored patterns, nothing outside `invest/`, backups never written back). Each file is validated like its own save endpoint (`validateDoc`, `validateSnapshot`, `validateAlertSettings`, `validateMonthlySettings`, shape checks for market files); one invalid file stops the whole restore. Only files in the export are written; others stay.
  - A restore first saves the current versions of the files it will change as a restore point `invest/backups/restore/<time>.json` (itself an export; newest 10 kept), listed with the other backups.
- **Mod discret** — header button „Discret”; class `inv-discreet` on `<html>`, set before paint by `public/invest-init.js` from `localStorage` (`geoli-invest-discreet`), toggled in `src/scripts/invest/common.ts`, synced across tabs. CSS in `invest.css` blurs `dd`, `.num`/`.dd-num`/`.mk-num`, charts, number inputs (except `.inv-plain` percentages), alert details and anything with `data-amount`; not on paper.
- **Test de stres** — dashboard card (`src/scripts/invest/stress-card.ts`, logic `src/lib/invest/stress.ts`, tested): instant fall per class (presets equities −20 / −40 %, editable for bonds, Pillar 2/3, real estate, other; cash, government bonds and debts stay nominal) applied to today's net-worth composition and portfolio; shows net worth, portfolio, FI progress after, the loss in months of contributions, and George's IPS crash rules such a fall would reach. Shocks remembered per device.
- **Declarația Unică deadline: one source** — `nextDuDeadline()` in `tax-ro.ts`: the `du.month`/`du.day` of the income year's rule set in `tax-rules.json` (Taxe page) → month/day stored by an old IPS version → legal default 25 May. Used by the IPS alert (`ips-checks.ts`, `facts.duDeadline`), the dashboard and the e-mail reminder (`alertDuDeadline()` in `alerts.ts`). The IPS now stores only `taxReturn.remindDaysBefore`; the date field on the alerts page is gone (`settings.du.date` is still accepted in old files and ignored).
- **Seams** — shared client helpers `src/scripts/invest/dom.ts` (`h`, `todayIso`, `fmtDate`; five copies removed), shared Worker R2 helpers `worker/store.ts` (`INVEST_PREFIX`, `getJson`, `putJson`, `listKeys`, `pruneOldest`; used by market, alerts, monthly, snapshots, backup, invest). Unused import removed. All nav links checked. Page-specific `$` and number formatters were left as they are (they differ per page).
- **Security review** (whole feature): owner gate is the first check for every `/vault/invest*` and `/vault/api/invest/*` route (pages, market, alerts, snapshots, monthly, backup); `invest/` is hidden from Files, Markdown pages and share links (now also checked when a share link is opened); paths like `//vault/…` or `/VAULT/…` get a 404 instead of reaching the static assets; CSRF: Origin check on every non-GET in `handleVault`, JSON Content-Type required; validation + size limits on every write; rate limits on refresh (5 min), test e-mails, history (1 min); `Cache-Control: private, no-store` on every response; outbound requests carry only tickers and BNR file names; e-mails go only to the owner and contain amounts only when opted in. No findings left open.

## Extra: scădere de la maxim + alerte pe e-mail
- [x] Page `/vault/invest/oportunitati/` (nav „Scăderi”): per instrument with an automatic price source — last price, all-time high and 52-week high (with dates), % below each, deepest historical drawdown (peak → trough). Sortable table; rows that crossed George's levels are highlighted with the level and the extra amount he planned (if any) and the distance to the next level. Toggle: measure from the all-time or 52-week high. Underwater chart per instrument (ECharts) with his levels as dashed lines, plus the five deepest drawdowns (peak, trough, recovery date, duration). Numbers and his own rules only, no recommendations.
- [x] Long history: one-off per instrument, Yahoo `interval=1wk` since listing → `invest/history/<id>.json` (weekly closes, compact `[date, close]`), plus the last 400 days of **daily** closes merged into the normal price store `invest/prices/<year>.json` (manual prices are never overwritten). Summary (`ath`, range, symbol) in `invest/history/index.json` so the cron never parses the big files. Weekly was chosen over daily because a full daily history (e.g. AAPL since 1980: 1.3 MB) risks the free plan's 10 ms CPU limit; consequence: highs older than ~13 months are weekly closes and can be slightly below the true daily-close high. Fetched by the cron (1–2 per run, inside the 50-subrequest budget, see `cronHistoryBudget`) or with „Descarcă istoricul lipsă” (owner, max 5 per click, once a minute). An instrument is re-fetched when its symbol changes.
- [x] Levels: George's own list on the page (`invest/alerts.json` → `drawdown.levels`: % below the high, optional planned extra amount + currency, note) applies to every instrument. The IPS (Phase 6, PR #31) crash rules are read from the **newest `invest/ips.json` version by date** (never the draft): `rules.crash = { referenceInstrumentId?, rules: [{ id, dropPct (decimal), action?, extraAmount? (EUR) }] }`. With „Pentru instrumentul de referință din IPS…” on (default), they replace the page levels **for the reference instrument only**; with no reference instrument they apply to none. Reader: `ipsDipLevels()` in `drawdown.ts`, choice per instrument: `levelsForInstrument()` in `alerts.ts`. Default: no levels.
- [x] E-mail alerts, run after the price job in the existing cron (weekdays 17:45 and 21:30 UTC), sent through the existing `send_email` binding `CONTACT_EMAIL` from `CONTACT_FROM` to the first `INVEST_EMAILS` address only. Everything is **off by default**. One plain-text digest per run:
  - drawdown level crossed (once per crossing; re-armed when the price recovers 2.5 points above the level; a gap through several levels names all of them);
  - automatic price older than N days (default 5; once per stale date);
  - Declarația unică deadline (date entered on the page; if empty, the next occurrence of the IPS `rules.taxReturn` month/day; reminders N days before, default 30/7/1, each once);
  - Tezaur/Fidelis (any held instrument with a maturity) maturing within N days (default 30; once per instrument and maturity).
  - Privacy: names and percentages only; prices, planned amounts and face values only with „Include prețuri și sume”. Link to the page.
  - State in `invest/alerts-state.json` (what was already announced + last 30 sends). A failed send keeps the old state so the same events are retried next run.
  - „Trimite e-mail de test”: owner only, at most one per 2 minutes and 5 per day.
- [x] Logic and tests: `src/lib/invest/drawdown.ts` (series merge, highs, underwater, episodes, levels, crossing state), `src/lib/invest/alerts.ts` (settings validation, planner, digest text, raw e-mail, rate limit). Worker: `worker/alerts.ts` (API `/vault/api/invest/alerts*`, history fetch, cron run). Client: `src/scripts/invest/drawdown.ts`, CSS `src/styles/invest-drawdown.css`.
- Not tested live: e-mail delivery on Cloudflare (locally `wrangler dev` only writes the .eml file) and Yahoo's weekly endpoint from Cloudflare's egress IPs. Tested locally on 2026-11-27 with real Yahoo data (VWCE.DE, AAPL, TLV.RO).

## Calendar venituri
Page `/vault/invest/calendar/` (`src/pages/vault/invest/calendar.astro`, `src/scripts/invest/calendar.ts`, shared loader
`calendar-data.ts`, dashboard card `calendar-card.ts`, CSS `src/styles/invest-calendar.css`). Pure logic and tests:
`src/lib/invest/calendar.ts` / `calendar.test.ts` (invented data only).
- Window: 0/12/24 months back, 12/24 ahead; display currency RON or EUR (BNR rate of the day; future dates use the latest
  rate); net or gross amounts. ECharts bars per month: expected vs received, plus „Scadențe (principal)” hidden by default.
  Monthly and yearly totals table; list grouped by month with status.
- What appears (nothing is invented):
  - **Coupons** of every instrument with `maturity` + `coupon`, counted back from the maturity every 12/frequency months,
    for each account that held units the day before (future dates: units held today). Amount = units × `faceValue` ×
    coupon / frequency. Frequency per bond in `data.json` `calendar.bonds` (1/2/4/12); unset = 1 per year, shown as
    „frecvență presupusă”. No `faceValue` → average purchase price (warned). A coupon on the purchase day is not counted.
  - **Maturities**: units × face value; principal, not income (no tax, separate from the income totals).
  - **Expected dividends** only from George's schedule `calendar.dividends`: `manual` (months, day, gross per unit,
    currency) × units held, or `lastYear` = every dividend received is expected again one year later (payments of the last
    12 months repeat for up to 3 years ahead), scaled to the units held now (per unit = amount ÷ units held on the payment date).
  - **Other planned cash-ins** `calendar.planned` (one-off, monthly, quarterly, yearly, optional end date); tax only from
    George's own % (`taxRate`), else „necunoscut”.
  - **Received** dividend/interest transactions (actuals). A past expected coupon/dividend is „încasat” when a payment of the
    same type, instrument and account exists within ±31 days (each payment matches once), else „neîncasat?”.
- Tax (estimate, no CASS): `estimateIncomeTax()` uses `tax-ro.ts` — `rulesFor(year)`, `div.rate` / `int.rate`, Tezaur/Fidelis
  exemption (`int.govExempt`, `isGovInterest`, now exported) and `incomeSource`. Received RO income: the tax withheld (else
  the rate); foreign: max(withheld abroad, RO rate × gross). Marked „neconfirmat” when the parameter isn't confirmed for that
  exact year; „necunoscut” without tax rules.
- „De reinvestit”: button on each maturity → `calendar.reinvest` `{instrumentId, maturity, remind, daysBefore, note}`.
  The existing alerts cron (`worker/alerts.ts` → `planAlerts`) e-mails it once per instrument and maturity when the maturity
  is within `daysBefore` days (`reinvestReminders()` in `calendar.ts`, new alert kind `reinvest`, state
  `alerts-state.json` `reinvest`). Opt-in per maturity; it still needs the master switch „Alerte pe e-mail” (page Scăderi).
  Amounts only with „Include prețuri și sume”. A changed maturity date drops the marker.
- Tested locally on 2026-11-27 with invented data (owner, non-owner 404, 375 px, dark mode, no CSP errors) and a local cron
  run (`--test-scheduled`, the .eml was written). Not tested: delivery on Cloudflare; real Tezaur/Fidelis coupon calendars.

## Rapoarte anuale & Panou (faza 7)
Logic (tested, invented data only): `src/lib/invest/returns.ts` (`returns.test.ts`), `src/lib/invest/report.ts` and
`src/lib/invest/snapshots.ts` (`report.test.ts`). UI: `src/pages/vault/invest/rapoarte/index.astro` + `src/scripts/invest/reports.ts`,
`src/pages/vault/invest/rapoarte/an/index.astro` + `src/scripts/invest/report-year.ts` (loader `report-data.ts`, helpers `report-ui.ts`,
`chart-slot.ts`), CSS `src/styles/invest-reports.css` (also the print stylesheet). Worker: `worker/snapshots.ts`; `worker/invest.ts`
serves the one built page `rapoarte/an/` for every `/vault/invest/rapoarte/<year>/` (1990–2200, owner only; `/rapoarte/an/` itself is 404).
- **Scope of the returns**: every account except Pillar 2/3 (values typed by hand, no contributions), EUR at the BNR rate of each
  transaction's date; month-end values with the latest saved price on or before that date (no price → cost, counted in a warning).
- **Flows** (`portfolioFlows`): accounts with any deposit/withdrawal/cash transfer (decided over the whole history) → deposits and
  withdrawals; other accounts → buys in, sales out, dividends/interest out as „Venituri retrase”, standalone fees in. Cash transfers
  between the portfolio and Pillar 2/3 are flows; security transfers there are ignored with a warning.
- **Year figures** (`yearFigures`): start/end value, contributions in/out, dividends, interest, withheld tax, fees (transaction fees +
  fee rows), realised gain, payouts, market gain = end − start − net flows − income + withheld + fees (price + FX only; the waterfall adds up
  exactly, unit test). TWR = monthly Modified Dietz chained (exact without flows; GIPS-accepted approximation otherwise); XIRR =
  money-weighted (Newton + bisection; a part year shows the period rate, the annualised one is in the table). Max drawdown of the
  time-weighted wealth index, measured from the peak since the start.
- **Real return** = (1 + TWR) / (1 + inflation) − 1. Inflation is typed by George per year on the report (snapshot form) with its
  source. Not downloaded. Suggested official sources (shown on the page): Eurostat HICP annual average, euro area
  (`prc_hicp_aind`) — matches the EUR returns; INS „Indicele prețurilor de consum” (Dec/Dec or annual average) for Romanian prices.
- **Snapshots** `invest/snapshots/<year>-12-31.json` (`YearSnapshot` in `types.ts`, validated by `validateSnapshot`): `computed` = report-scope
  portfolio (EUR/RON, by class, positions at cost, missing FX) from `portfolioAt` + net worth from `netWorthAt`; George's
  `portfolioEur` / `netWorthEur` corrections, `inflation`, `note`. Saved automatically (in the browser, then PUT with ETag) for every finished year
  without one when the Rapoarte pages are opened; „Recalculează din registru” recomputes and keeps his fields. A corrected portfolio value
  replaces that year-end in every figure (history override). Backups: `invest/backups/snapshots/<year>/` (newest 20).
  API: `GET /vault/api/invest/snapshots`, `GET|PUT /vault/api/invest/snapshots/<year>`.
- **Report sections**: KPIs, waterfall, figures table, monthly-returns heatmap (last 10 years; diverging red ↔ grey ↔ blue; table view),
  drawdown chart (report year shaded), allocation vs **today's** target (`computeDrift`, 5 pp fallback band) and by asset class, IPS compliance with
  the version in force on the year end (`ipsVersionOn`, `ipsCompliance`: drift, emergency fund, months with the contribution, yearly review),
  FI progress (`fiProgress`: plan FI number from today's settings vs the year-end portfolio, years to FI), net worth (snapshot or `netWorthAt`),
  taxes (`taxResults` = the Taxe page computation: DU payable, CASS, withheld, total, effective rate, unconfirmed-parameter count).
- **Print / PDF**: „Tipărește / PDF” or Ctrl+P. Before printing the page switches to the light theme and redraws the charts (canvas), opens the
  method/table sections, hides navigation, buttons and the snapshot form; restored after printing (`installPrintTheme` in `charts.ts`).
- **Dashboard** (`index.astro`, `dashboard.ts`): KPIs first — net worth (+ RON, emergency months), portfolio (no Pillar 2/3), FI progress,
  years to FI, time-weighted return since 1 January, largest drift (pp, rows out of band), next-30-days income (from the calendar card),
  last price update. One alert list: IPS (`collectIpsAlerts()` in `ips-alerts.ts`), George's drawdown levels crossed (same rules as Scăderi:
  `levelsForInstrument`, ATH from the history index or 52-week high from the price store) and stale automatic prices of held instruments.
  Chart: net worth by asset class at month-ends (≤ 72 points; savings → cash, gold/vehicles → other, debts below zero, net line), drawn after the
  numbers. Speed: `loadDocOnce` / `loadMarketOnce` / `loadMarketSummary` in `api.ts` share one request per document/year across the cards.
  The phase-0 example chart is gone. Savings rate is not shown: there is no income data to compute it from.
- **Navigation** (`Invest.astro`): groups Acum · Ce am (Portofoliu, Avere netă, Calendar, Scăderi) · Planuri (Plan, Pensie, IPS) ·
  Rapoarte (Rapoarte, Taxe). ≤ 760 px: a „Secțiune: …” menu (`<details>`, no JS).
- **Charts** (all pages, `charts.ts`): 8-slot categorical palette validated with the dataviz validator in both themes (adjacent CVD ΔE ≥ 8,
  normal-vision ≥ 15; light slots 3–5 are below 3:1 on white, so legends/tables stay), diverging tokens `--inv-neg/mid/pos`, shared mark
  defaults (2 px lines, 8 px markers, 4 px rounded bar ends, surface gaps in stacks), confined crosshair tooltips, scrolling legends; Title and
  Graphic components registered (empty states now render). Calendar kinds and drawdown levels no longer use series colours as text.
- Tested locally on 2026-11-28 with invented data (owner; non-owner → 404 on pages and API; 375 px; dark; no CSP errors; print theme switch).
  Not tested: a real browser print dialog on a phone, real data volumes (hundreds of transactions × many years).

## Extra după faza 7
Logic (tested in `extras.test.ts`, invented data only): `report.ts` `benchmarkReturn`, `whatif.ts`, `costs.ts`, `buyplan.ts`, `monthly.ts`.
New data (additive, validated): `settings.benchmarkInstrumentId`, `Instrument.ter` (decimal), `journal[]` (`JournalEntry`).
- **Indice de referință** (Rapoarte → „Indice de referință”): any instrument with saved prices (needn't be held). Price change in EUR
  (BNR rate of the price dates) from 31 Dec to 31 Dec, price only (exact for accumulating funds). Null when the series doesn't reach back
  (first price > 14 days before the start). Shown as a column on Rapoarte and a KPI on the year page („tu: ±x pp față de referință”, TWR − benchmark).
- **Rezumat lunar pe e-mail** (Rapoarte → „Rezumat lunar”, off by default): `worker/monthly.ts`, settings `invest/monthly.json`,
  state `invest/monthly-state.json` (`lastSent`, last 24 sends). The existing cron calls `runMonthly` after the alerts; on the first run of a
  month it mails last month: time-weighted return of the month (Modified Dietz), net worth change %, FI progress %, number of transactions; with
  „Include sume” also net worth / portfolio values and money added. A failed send is retried at the next run. „Trimite acum un test” (2-minute cooldown).
  Same `send_email` binding and owner address as the alerts. API: `GET /vault/api/invest/monthly`, `PUT …/settings`, `POST …/test`.
- **Jurnal** `/vault/invest/jurnal/` (nav Planuri): date, title, text, optional linked transaction and instrument, „Cum a ieșit” (date of the review
  kept). Entries of a year are listed on that year's report.
- **Ce-ar fi dacă** `/vault/invest/simulare/` (nav Analize): withdrawal of X lei/EUR today, sold proportionally from the chosen account /
  instrument (Pillar 2/3 never; Tezaur/Fidelis only when their account is chosen). Gain at the weighted-average cost; marginal tax + CASS with
  `tax-ro.ts` `estimateSales` on top of this year's realised income (`taxResults`); Romanian-broker sales assumed long-held (the page says so).
  Shows net received, portfolio after, allocation before/after vs bands, years to FI before/after. Nothing is saved.
- **Costuri** `/vault/invest/costuri/` (nav Analize): broker fees per year (transaction fees + fee rows, EUR), TER per held instrument (typed by
  George, saved on the instrument), yearly fund cost, total cost rate (TER cost + last full year's fees, ÷ portfolio), and value with/without that
  cost over N years (plan inputs as defaults, editable): `costDrag` = same yearly growth as the plan with (1 + r)(1 − c) − 1.
- **Ce cumpăr luna asta** (Panou card, `buyplan-card.ts`): amount = IPS contribution, else the plan's monthly contribution (editable). Split with
  `rebalanceWithContribution` (most underweight rows first, nothing sold) → instrument per row (the row's own, else the largest holding in it) →
  whole units at today's price (government bonds at face value), or fractional (4 decimals); leftover cash shown.
- **Aplicație pe telefon**: `public/vault/invest/manifest.webmanifest` (served behind the owner check, `crossorigin="use-credentials"`), icons are
  the public site icons, `apple-touch-icon` + theme colour in `Invest.astro`. No service worker: nothing is cached on the device. On iPhone the
  home-screen app has its own cookies, so the Access login is asked once inside it.
- Navigation: Planuri gains Jurnal; the last group is now „Analize” (Rapoarte, Taxe, Costuri, Ce-ar fi dacă); the phone/tablet menu is used up to 1180 px.
- Charts: a chart's own legend/tooltip now extend the shared settings (scrolling legend on phones) instead of replacing them.
- Tested locally on 2026-11-28 with invented data (owner; non-owner → 404 on the new pages, manifest and API; 375 px; dark; no console/CSP errors;
  test e-mail written as .eml). Not tested: the monthly cron run on Cloudflare and real e-mail delivery; installing on a real phone.

## Stare sistem (wave 1, item 1)
Did the daily cron (BNR rates, Yahoo prices, long history, e-mail alerts, monthly summary) run on Cloudflare, and did it work?
- **API** `GET /vault/api/invest/health` (`worker/health.ts`, routed from `invest.ts`, owner only, others 404). Read-only: reads
  `market-status.json`, `alerts.json` + `alerts-state.json`, `monthly.json` + `monthly-state.json`, `history/index.json`, `data.json` and this/last
  year's price files (latest price date per instrument). Writes nothing, calls nothing outside Cloudflare.
- **Logic** `src/lib/invest/health.ts` `buildHealth` (tested in `health.test.ts`, invented data): last cron run and missed weekdays
  (today counts after 22:00 UTC), BNR ok/error + latest date, per instrument `ok / stale / error / invalid / pending / manual / face`
  (government bond at face value), long-history index, last 10 e-mails (alerts + monthly, tests labelled; kinds only, never subjects or amounts),
  alerts on/off, monthly last sent / overdue. Overall level `ok / warn / error` with Romanian messages and „Ce faci” per problem.
  Error: cron silent ≥ 3 weekdays, last e-mail failed, e-mails on but `send_email`/`INVEST_EMAILS` missing. Warning: 1–2 missed weekdays,
  never ran yet, BNR failed or > 5 days old, price error / invalid source / > 5 days old, failed long history, monthly summary not sent by the 5th.
  Price and history problems count only for instruments still held (sold ones stay in the table, marked „nedeținut”).
- `MarketStatus.lastCronRun` (new, optional): kept across manual runs, so „Actualizează acum” can't hide a dead cron. Old files fall back to
  `lastRun` when `lastTrigger` was `cron`.
- **UI**: „Stare sistem” card at the top of Date și copii (`#stare`, `src/scripts/invest/health.ts`, `src/styles/invest-health.css`): badge,
  summary, problems with what to do + link, overview table, prices per instrument, last e-mails, long history (collapsed), „Verifică din nou”.
  Panou → „De verificat” gets one „Sistem” line linking to it when the level is warn/error.
- Tested locally on 2026-12-21 with invented status files (owner 200; another admin → 404 on page and API; 375 px; dark; no console errors).
  Not tested: the real cron and e-mail on Cloudflare — this card is the first place to see them.

## Obiective financiare (wave 2, item 5)
Money with a deadline (a down payment, a car): how much is already there, how much per month is needed, on track or not.
- **Page** `/vault/invest/obiective/` (nav Planuri after Plan; linked from the Plan page): `obiective.astro`, `src/scripts/invest/goals.ts`,
  `src/styles/invest-goals.css`. One card per goal (status badge, progress bar, numbers, small chart of the expected path vs the target),
  editor below the list, „Cum sunt împărțiți banii” table (allocated share per source, warnings), „Cum se calculează”.
  `?id=<goal>` opens a goal (used by the Panou card).
- **Data** `data.json` `goals` (`FinancialGoal`, validator in `validate.ts`): name, `targetEur` or `link`, `targetDate`, `priority`,
  `sources[]` = `{ key, share }` with key `portfolio` (all portfolio accounts except Pillar 2/3), `acc:<id>`, `inst:<instrumentId>`
  (every account), `asset:<netWorth asset id>`; optional `monthly` (planned EUR/month), `ret` (own nominal return), `done`, `notes`.
  `link` = `{ kind: 'newBuild', id, basis: 'beforeHandover' | 'down' }` (from `newBuildCalc`: tranches before handover, or `downTotal` ×
  price with VAT) or `{ kind: 'lead', id, pct }` (pct × negotiated price, else asking price).
- **Logic** `src/lib/invest/goals.ts` (tested, `goals.test.ts`, invented data): `goalTarget`, `goalSourceOptions` (values from
  `netWorthAt` + `valuePortfolio`, today, EUR), `goalCurrent`, `sourceUsage` (> 100 % per source, portfolio/account overlap),
  `planGoalReturn` (plan's real return — override or allocation — made nominal with the plan's inflation), `goalRequiredMonthly`,
  `goalValueAfter`, `goalPath`, `goalStatus` (done / reached / on_track / behind / overdue / no_target; on track = projected with the
  planned monthly amount ≥ target − 0.5 %), `sortGoals`, `nearestGoals`. Targets are nominal (EUR of the target date), so growth is
  nominal; monthly compounding with contributions at month end (the Plan's `requiredMonthly` works in whole years, too coarse for
  goals a few months away).
- **Panou** card „Obiective apropiate” (`goals-card.ts`, shared loader `goals-data.ts`): the 3 nearest open goals; hidden when none.
- Nothing is moved, reserved or deducted elsewhere: allocation is bookkeeping only.
- Tested locally on 2026-12-21 with invented data (owner: list, editor, linked targets, save, Panou card; another e-mail → 404 on page, Panou
  and API; 375 px; dark; no console errors). Not tested on Cloudflare with George's real data.

## Randament pe instrument și cont (val 2, punctul 6)
Where did the gain come from, and which account/position did well?
- **Logic** `src/lib/invest/performance.ts` (tested in `performance.test.ts`, invented data, worked examples). EUR at the BNR rate of each
  transaction date; value on the evaluation date („Evaluare la”); Pillar 2/3 left out (same scope as the reports).
  - `performance(data, src, asOf)` → rows per position (account + instrument, closed ones included), per account, and the total.
    Position view: money in = buys (+ fees) and securities transferred in; money back = sales (net of fees and withheld tax), the
    instrument's dividends/interest (net), securities transferred out; transfers at the market price of the day (else average cost).
    Account view: cash-tracked accounts use deposits/withdrawals/cash transfers, others buys/sales/income/standalone fees (as
    `portfolioFlows`), plus securities moved between accounts. Total = `portfolioFlows` (transfers between accounts are not flows).
  - Each row: invested, returned, value, gain = value + returned − invested, realised (ledger, EUR at sale date), income (net),
    `xirr` (annualised, `returns.ts`), `simple` = gain / invested, `days`. `headline()` = XIRR when held ≥ 365 days, else the plain
    total return (never annualise a short holding). `share` = position gain / total gain (null when the total is ~0); `otherGain` =
    total − Σ positions (cash interest, standalone fees, FX on cash).
  - `benchmarkLine(points, flows, priceEur)`: the portfolio flows of `buildHistory` buy/sell units of the benchmark at its EUR price of
    the flow date; value = units × price at each month-end. Prices usable when ≤ 14 days old. If the price history starts after the
    first point, the line starts at the first month-end with a price, seeded with the portfolio's value then (`seeded`); withdrawals
    larger than the holding floor it at 0 (`depleted`). Price only, distributions not added back (as `benchmarkReturn`).
- **UI** (`portfolio.ts` `renderPerformance`, `historyOption`): tables `#perfTable` (+ „Alte elemente” and total rows) and `#accPerfTable`
  under the positions; dotted „Doar X” series + `#benchNote` under the chart (prompt to pick one in Rapoarte when none is set).
- Tested locally on 2026-12-21 with invented data (owner 200; another e-mail → 404 on page and API; 375 px; dark; no console errors).

## Lead-uri & Bloc nou: extra (wave 3, item 8)
- Photos/PDFs per lead: R2 `invest/leads/<leadId>/<fileId>` (+ optional `<fileId>.thumb`, a ≤480 px JPEG made by the browser).
  API `worker/leadfiles.ts` under `/vault/api/invest/leads/` (list, upload, get, thumb, delete one, delete all, summary), owner
  only like every invest route. Type decided from the first bytes (JPEG/PNG/WebP/HEIC/PDF), 10 MB per file, 60 per lead; upload
  only for a lead saved in data.json. Served same-origin (CSP `img-src 'self'` holds), sandbox CSP on images like vault files.
  Pure rules in `src/lib/invest/lead-files.ts`.
- Backup choice: the files are **not** in the JSON export or the per-save backups (`classifyPath` ignores `leads/`, and binaries
  would blow the export size). They stay in R2 until the lead is deleted (the page then deletes them). The guide tells George
  to keep the originals on his phone. `GET …/leads/summary` gives the count and size if a later export wants them.
- Viewing checklist: `PropertyLead.viewing` (absent = built-in `VIEWING_CHECKS`, generic checks; copied into the lead on the
  first tick/edit). Saved with „Salvează”.
- Reminders: `PropertyLead.nextActionRemind` (on by default for new leads) and `NewBuildProject.trancheRemindDays`.
  `realEstateReminders()` in `leads.ts` → `planAlerts()` kind `realestate`, de-duplicated in `alerts-state.json` → `realEstate`
  (key includes the date, so a moved date re-arms). Lead: on the day, up to 3 days late; tranche: N days before, unpaid only.
  Only the alerts master switch applies; amounts only with `includeAmounts`.
- €/m² per zone: `zoneStats()` (median, average, min–max of asking and negotiated € per usable m², zone name case/space-insensitive).
- Tranche calendar: `NewBuildProject.trancheDates`, `tranchesPaid`; `newBuildTranches()` (amounts from `newBuildCalc`),
  `upcomingTranches()` for the „Plăți viitoare” table. Tests: `realestate-extras.test.ts`.

## Istoric modificări și anulare (val 3, punctul 9)
On Date și copii (`#istoric`), for data.json, tax-rules.json and ips.json (buttons above the list).
- **Logic** `src/lib/invest/history.ts` (tested in `history.test.ts`, invented data): `diffDocs(doc, before, after)` compares lists by
  id (transactions, accounts, instruments, targets, scenarios, manual prices/FX, pension values, import presets, calendar lists, net-worth
  assets/debts, journal, real-estate scenarios, leads, new-build projects/questions, goals; tax years by year; IPS versions by date),
  everything else field by field per top-level key (settings, draft…). Reordering is not a change. Returns groups with item and field
  changes (old → new; ids shown by name; capped at 100 items / 30 fields) and a one-line Romanian summary.
- **API** `GET /vault/api/invest/backup/history?doc=&offset=&limit=` (`worker/backup.ts`, owner-only like the rest): one page of kept
  copies (`backups/<doc>/`, newest first), each compared with the copy before it, so only page + 1 copies are read. Offset 0 also
  returns the current ETag, `unrecorded` (current ≠ newest copy) and `undo`: the newest copy that differs from the current document.
- **Undo** = the existing restore (`POST …/backup/restore {backup, ifMatch}`): restore point first; `ifMatch` makes it refuse (412) if the
  document was saved after the page loaded. Restoring a document now also writes a kept copy (`customMetadata.by = "restore"`, badge
  „restaurare”), so a restore shows in the history and can itself be undone. „Restaurează această versiune” opens the usual preview.
- UI `src/scripts/invest/history.ts`, styles `src/styles/invest-history.css`; talks to `backup.ts` via `bk:preview` / `bk:changed` events.

## Imobiliare
Page `/vault/invest/imobiliare/` (nav Planuri): `src/pages/vault/invest/imobiliare.astro`, `src/scripts/invest/realestate.ts` (state, editor,
legal rules, net-worth link) and `realestate-view.ts` (results, charts, table, comparison), CSS `src/styles/invest-realestate.css`.
Logic (tested, invented data only): `src/lib/invest/mortgage.ts` (`mortgage.test.ts`), `property.ts` + `prepay.ts` (`property.test.ts`),
researched legal values `realestate-defaults.ts`. Data: `data.json` → `realEstate` (`RealEstateDoc`, validated in `validate.ts`) so the
phase-8 export/backup covers it. Everything is typed by George; nothing is pre-filled.
- **Purchase**: price EUR, down payment % (shown in EUR and RON), EUR/RON per opportunity (empty = latest BNR), purchase costs in any
  currency, own cash = down payment + costs + loan signing fees (cash purchase: the whole price).
- **Loan** (RON): amount (empty = price − down payment), years, equal instalments or decreasing, first instalment month, fixed rate for N years,
  then IRCC + margin (instalment recomputed on the remaining term at the switch), IRCC scenarios in pp, signing fees, monthly fee, life insurance
  (% of balance per year), home insurance. Monthly rate = yearly / 12. DAE = XIRR of (amount − signing fees) vs instalments + monthly fees +
  insurance (no prepayments). Ages at purchase and at the last instalment from `settings.birthYear`; debt-to-income vs the BNR limit (worst IRCC
  scenario warned).
- **Prepayments**: once or recurring (amount, first month, how many times, every N months), effect „reduce durata” (instalment kept) or
  „reduce rata” (term kept); fee from the rules. Shows interest/insurance saved, months saved, extra paid. CSV of the monthly schedule.
- **„Merită?”** (`prepayVsInvest`): equal monthly spending in both cases — the prepayment money goes into the portfolio in the "invest" case;
  when the prepaid loan ends earlier or its instalment is lower, the "prepay" case invests the difference. Wealth at the end of the original
  loan after the tax on gains (`tax-ro.ts` `cg.foreign.rate`, current year rules). Return = plan real return + plan inflation (nominal); break-even
  return by bisection; Monte Carlo (1 000 runs, lognormal yearly returns with the plan volatility, `montecarlo.ts` helpers, same path for both)
  → probability investing wins and p10/p90 of the difference. Notes: the loan is RON, the portfolio EUR (no FX), keep the IPS emergency fund.
- **Rental**: rent × occupancy − management − upkeep (% of value) − other − tax (rate × (1 − flat deduction)) = NOI; gross yield, net yield
  (year 1 NOI / (price + costs)), cash-on-cash after the loan, IRR over the horizon with a sale (price growth, selling costs, minus the loan).
- **Home**: buy vs rent (`buyVsRent`): the renter invests the own cash at the start; each month whoever pays less invests the difference; wealth
  at the horizon = home after selling costs − loan + investments vs the renter's investments (gains taxed); break-even year.
- **Comparison** (2–3 ticked): price, own cash, loan, instalments, DAE, total interest, last instalment / age, debt-to-income, net yield,
  cash-on-cash, IRR, buy vs rent, equity at the horizon; ★ marks the best value per row; bar chart in EUR.
- **Charts**: loan balance with/without prepayments; instalment over time per IRCC scenario; per year principal / interest / prepayments /
  insurance + fees (stacked); rental cash flows or buy-vs-rent wealth.
- **„Am cumpărat”**: adds to `netWorth` the home (asset `real_estate`, EUR, purchase price) and the loan (liability `mortgage`, RON, current
  rate and instalment, a balance per month up to today from the schedule with only the prepayments marked done). „Marchează plățile anticipate
  de până azi ca făcute” + „Actualizează soldul creditului” keep it in sync; George's own asset values are never overwritten.
- **Legal rules** (`realEstate.params`, each with source, verified-on and „Confirmat”; researched 2026-11-28, all unconfirmed until George
  checks): prepayment fee 0 (OUG 52/2016 art. 41, mortgages after 30.09.2016; OUG 50/2010 art. 68 for older contracts: max 1%/0.5% in the fixed
  period), rent tax 10% with a 20% flat deduction (Codul fiscal art. 84, 2025 and 2026; ANAF), DSTI 40% RON / +5 pp first home (Reg. BNR
  17/2012 art. 19, secondary source), max age at maturity = bank policy (no BNR rule; George enters it). CASS on rent is not modelled (shown in
  the note). IRCC is never pre-filled: the page explains where BNR publishes it; at research time the press reported 5.57% (Q4 2026) and 5.61%
  from 1 Jan 2027 (not read from bnr.ro).
- Tested locally on 2026-11-28 with invented data: 3 opportunities, comparison, recurring + one-off prepayments, rules loaded, „Am cumpărat”
  (future and past purchase → monthly balances), non-owner 404, 375 px, dark, no console/CSP errors. Not tested: real offers vs a bank's
  own schedule (rounding conventions can differ by a few lei).

## Surse de date (faza 3)
Tested on 2026-11-27 from the laptop and from the Worker (`wrangler dev`, `/cdn-cgi/handler/scheduled`).

| Data | Source | Used for | Limits |
|---|---|---|---|
| BNR reference rates | `https://curs.bnr.ro/nbrfxrates10days.xml` (daily run) and `https://curs.bnr.ro/files/xml/years/nbrfxrates<year>.xml` (backfill) | EUR, USD, GBP, CHF → RON | Official, free, no key. The old `www.bnr.ro/nbrfxrates.xml` URLs now redirect to the BNR home page (the Worker treats redirects as errors). Rates are published on business days around 13:00; weekends/holidays use the previous published rate (`rateOn`). |
| Prices: Xetra, LSE, US, BVB (also Amsterdam, Milan, Paris, SIX) | Yahoo Finance chart API `query1/query2.finance.yahoo.com/v8/finance/chart/<symbol>` | Daily closes | **Unofficial**, free, no key; can change or rate-limit without notice (a call without a User-Agent got HTTP 429). Only the ticker symbol and a date range are sent, with a generic `User-Agent: Mozilla/5.0`. Some LSE lines are quoted in pence (`GBp`): converted to GBP. BVB quotes are delayed; the cron runs after the close, so the stored value is the close. One request per instrument per run; at most 20 instruments per run (free-plan limit of 50 subrequests). |
| Rejected | Stooq (`stooq.com/q/l/`, `/q/d/l/`) | — | Now answers with a JavaScript bot check (or 404), unusable from a Worker. |
| Rejected | Keyed APIs (Alpha Vantage, Twelve Data, EODHD, Finnhub) | — | Need an account and a secret; free tiers are small and most don't cover BVB. Kept as a fallback if Yahoo stops working. |

How it works:
- `Instrument.priceSource` = `<exchange>:<ticker>`: `xetra:VWCE` → `VWCE.DE`, `lse:VWRA` → `VWRA.L`, `us:AAPL`, `bvb:TLV` → `TLV.RO`, `ams:`, `mil:`, `par:`, `swx:`, or `yahoo:<exact symbol>`. Empty or `manual` = no automatic price.
- Cron (`wrangler.jsonc` `triggers.crons`, weekdays, UTC): `45 17 * * 1-5` after the European close, `30 21 * * 1-5` after the US close. Each run: BNR last 10 days, BNR yearly file for missing years (years with transactions + current year, max 2 per run), then for each instrument the last 14 days (or everything since a week before its first transaction, the first time).
- Storage: `invest/fx/<year>.json`, `invest/prices/<year>.json` (by instrument id; price in the listing currency), `invest/market-status.json` (last run, per-instrument result).
- A failed fetch keeps the previous prices; the dashboard shows „preț vechi din <data>” when the latest price is more than 5 days old.
- Manual price per instrument and date (`POST /vault/api/invest/market/override`, `close: null` removes it). Manual prices are never overwritten by the job.
- „Actualizează acum”: `POST /vault/api/invest/market/refresh`, owner only, at most once every 5 minutes (HTTP 429 + `Retry-After`).
- Pure logic and tests: `src/lib/invest/market.ts` (`parseBnrXml`, `parseYahooChart`, `rateOn`, `convert`, `latestPrice`, `isStale`…), fixtures in `src/lib/invest/__fixtures__/`.
- Not tested live: the Cron Trigger on Cloudflare's network (only locally) and how Yahoo treats Cloudflare's egress IPs. If prices fail after deploy, the dashboard shows the error per instrument.

## IPS (faza 6)
- Outline (headings + guiding questions only): `src/lib/invest/ips-sections.ts`. Keys are stored in `ips.json` `sections`; never rename one.
- `ips.json`: `versions[]` (immutable: `date`, `changeNote`, `sections`, `rules?`) and an optional `draft` (work in progress, never enforced).
- Rules in force = newest version by date: `activeIpsRules(doc)`. Other phases (drawdown alerts, yearly report) should read the rules through it.
- Alerts: `ipsAlerts(doc, facts)` in `src/lib/invest/ips-checks.ts`; the dashboard gathers the facts in `src/scripts/invest/ips-alerts.ts`
  (valuation with BNR rates + price store, drift with the Portofoliu default scope — no Pillar 2/3, with cash — and the same 5 pp fallback band).
- Crash rules: drawdown = latest saved close vs the highest saved close of the reference instrument (price store, plus older manual prices in `data.json`).
- Diff: line-based (`src/lib/invest/ips-diff.ts`); the rules are compared as readable lines. Print view: „Vizualizare pentru tipărire” → „Tipărește / PDF”.

## Reguli fiscale (faza 4)
Researched on 2026-11-27 from the Codul fiscal consolidated to 25.10.2026 (legislatie.just.ro 171282), Norme HG 1/2016 (307847),
Legea 141/2025, Legea 239/2025 and the US–RO treaty. Every value, with article and link, is in `src/lib/invest/tax-ro-defaults.ts`;
George loads them on the page („Încarcă valorile cercetate”), checks and confirms them. The stored copy is `invest/tax-rules.json`.

| | 2025 | 2026 |
|---|---|---|
| Foreign broker, yearly net gain (DU) | 10% | 16% |
| RO broker withholding ≥365 / <365 days (final) | 1% / 3% | 3% / 6% |
| Dividends | 10% | 16% |
| Interest (Tezaur/Fidelis exempt) | 10% | 10% |
| Loss carry-forward (foreign) | 5 years, max 70% of the year's gain | same |
| CASS 10%: 6/12/24 minimum wages; wage on 1 Jan of the income year | 4 050 lei | 4 050 lei |
| FX: gains at the daily BNR rate, foreign income at the yearly average | | |
| DU deadline | 25 May of the next year | |
Not modelled / open doubts (shown in the parameter notes): losses offset "per country"; losses from before 2024 keep their 7-year window;
whether RO-broker gains count gross or net for CASS; whether foreign income counts net of foreign tax for CASS; whether carried
losses reduce the CASS base; the rate for the purchase leg of foreign-currency trades; exact DU rows.
Engine API for Phase 5: `rulesFor(rules, year)` → `estimateWithdrawal(set, { year, withdrawalRon, gainShare, … })`
returns income tax, CASS, net amount and effective rate; `estimateSales` gives the marginal cost of planned sales.

## Import CSV
Page `/vault/invest/import/` (`src/pages/vault/invest/import.astro`, `src/scripts/invest/import.ts`), pure logic in
`src/lib/invest/import.ts` (tests: `import.test.ts`, invented rows only; never commit George's real files).
- The file is read and parsed in the browser (`FileReader`, UTF-8 with a Windows-1250 fallback). Only the result is saved:
  new transactions + confirmed new instruments, in **one** `data.json` PUT (ETag, so the Worker makes a backup).
- Formats: comma / semicolon / tab (auto-detected), quoted cells, decimal comma or dot (auto or fixed), dates
  `2024-03-05`, `20240305`, `2024-03-05, 10:30:00`, and d.m.y / m/d/y / y-m-d with a chosen order (2-digit years = 20xx).
- Steps: (1) file + preset + format; (2) column mapping (date, type, ticker, ISIN, name, quantity, price, currency, fees,
  withheld tax, amount, account, destination account, note), type values → transaction type or „ignoră”, account values
  → app account, default account/currency, optional "type from quantity sign"; (3) unknown instruments proposed for
  creation (name, ticker, ISIN, class, region, currency, price source; class/region are only a suggestion);
  (4) preview: new / duplicate / error (with the reason) / skipped (subtotal or „ignoră” rows).
- Duplicate = same account, instrument, date, type, quantity, price and amount as an existing transaction, matched
  one-to-one (two identical fills stay two rows). Duplicates are unticked by default; errors can't be imported.
- Presets are saved in `data.json` `importPresets` (validated in `validate.ts`). Built-in presets, both shown as
  **„neverificat pe un fișier real”** until George confirms on a real file (then set `verified: true` in `BUILTIN_PRESETS`):
  - this app's own CSV export (round-trip covered by a unit test);
  - Interactive Brokers Flex Query, section **Trades**, CSV: columns `ClientAccountID, TradeDate, Symbol, Description,
    ISIN, CurrencyPrimary, Buy/Sell, Quantity, TradePrice, IBCommission`; date `yyyyMMdd` or ISO; commission negative → absolute
    value; the commission currency (`IBCommissionCurrency`) is assumed equal to the trade currency. Dividends/withholding
    tax are in other Flex sections (Cash Transactions) and are not covered by this preset.
- Currencies outside EUR/RON/USD/GBP/CHF are reported as errors (types.ts `CURRENCIES`). Transfers need a destination account column.

## Avere netă
- Page `/vault/invest/avere/` (nav „Avere netă”) and the net worth KPI + chart on the dashboard (`src/scripts/invest/dashboard.ts`; the old `networth-card.ts` was folded into it in Phase 7).
- **Portfolio is never re-entered**: one item per portfolio account from `computeLedger` + `valuePortfolio` on that date (positions at market price, else face value, else cost; tracked cash; Pillar 2/3 manual values). Categories: `investments`, `pension` (Pillar 2/3), `cash` (accounts of type `cash`).
- **Other assets and debts** in `data.json` → optional `netWorth` (`NetWorthDoc`): `assets[]` (category `cash | savings | real_estate | vehicle | other`, currency, optional `liquid` / `emergency` flags, `values[]` dated) and `liabilities[]` (kind `mortgage | loan | credit_card | other`, currency, yearly `rate` decimal, `monthlyPayment`, `balances[]` dated), plus `monthlyExpenses` (EUR). A dated value stays valid until the next one; 0 = sold / paid off.
- **Liquid**: portfolio except Pillar 2/3, plus cash and savings by default (the flag overrides). **Emergency fund**: assets flagged „Fond de urgență” (default: cash and savings) plus the portfolio accounts chosen in the IPS rule (`activeIpsRules().rules.emergencyFund.accountIds`). Months = that money / monthly expenses; expenses = the page value, else the IPS rule's `monthlyExpenses`; target months from the IPS rule (the IPS dashboard alert is unchanged and still uses only its own accounts).
- **Debt / assets** = liabilities ÷ gross assets. Debts table also shows interest per month (yearly rate / 12) and an estimated payoff (annuity, fixed rate, no prepayments).
- **Over time**: month-ends from the first recorded date (transaction, Pillar 2/3 value, asset value or debt balance) to today, thinned above 180 points; stacked area per category with debts below zero and the net line; EUR/RON toggle. Market years loaded: every year from the first date to now. Positions without a price on a past date are valued at cost (counted in a warning).
- **For the yearly reports (Phase 7)**: `netWorthAt(data, { fx, prices, emergencyAccountIds }, 'YYYY-12-31')` in `src/lib/invest/networth.ts` returns totals in EUR and RON, per category, liquid/illiquid, emergency money, debt ratio and missing FX.
- Files: logic `src/lib/invest/networth.ts` (+ tests), types/validator additive (`NetWorthDoc` in `types.ts`, `netWorth` in `validate.ts`), labels in `labels.ts`, UI `src/pages/vault/invest/avere.astro`, `src/scripts/invest/networth.ts`, `src/styles/invest-networth.css`. No values are pre-filled.

## Pensie & retragere (faza 5)
Page `/vault/invest/pensie/` (`src/pages/vault/invest/pensie.astro`, `src/scripts/invest/retire.ts`, `src/styles/invest-retire.css`),
logic `src/lib/invest/withdrawal.ts` (tests: `withdrawal.test.ts`).
- Inputs from the plan (no re-entry): age, years to invest, contributions, capital, spending, SWR, inflation, plan-to age, class
  assumptions, correlation, Monte Carlo mode/runs/seed and historical data — all from `settings` / `settings.projection`.
  The page only edits `settings.retirement` (`RetirementSettings` in `types.ts`, validated in `validate.ts`) and saves with „Salvează” (ETag, backup).
- Simulation: `runRetirement()` reuses `montecarlo.ts` (`mulberry32`, `gaussian`, `percentile`, `lognormalParams`, `historyYearReturn`)
  and `projection.ts` (`grow`, `contributionInYear`, `portfolioStats`); it runs in the shared `mc.worker.ts` (message kind `retire`).
  With no glidepath it reproduces the plan's Monte Carlo exactly (unit test). All four strategies run on the same simulated
  markets (common random numbers). Real terms, withdrawal at the start of each year.
- Strategies: constant (spending − other income, or SWR × balance at retirement, chosen with „Prima retragere”);
  Guyton-Klinger (2006 defaults: ±20% guardrails, 10% cut/raise, no cuts in the last 15 years; skip the inflation raise after a
  losing year when the rate is above the initial one); VPW (annuity-due rate on the years left, return = expected return of the
  allocation at that age or a fixed one); floor and ceiling (initial rate × balance, kept between floor and ceiling × first withdrawal;
  85% / 125% are placeholders labelled „implicit”).
- Glidepath: points `{ age, weights }`, linear between points, flat outside; none = today's target allocation. Each simulated year
  draws its return for that age's allocation (normal: lognormal per year; bootstrap: one historical year, weighted by that age's allocation).
- Other income (`incomes`): Pillar 2, Pillar 3, state pension, other — NET real EUR per year, start age, optional end age (inclusive).
  Not taxed again. In „spending” mode they reduce what the portfolio pays.
- Outputs: balance p10/p50/p90 (Guyton-Klinger also shows the balance levels where the median withdrawal hits the cut/raise
  guardrails), income per year p10/p50/p90 + median net after tax + spending line, probability of running out (and median age),
  share of runs with at least one year below the spending need, median and p10 bequest, comparison table of all strategies.
- Tax: the median withdrawal of each year goes through `estimateWithdrawal` with the current year's rule set (`rulesFor`), today's
  thresholds, `gainShare` (default 100% = prudent, labelled) and the latest BNR EUR rate (or a manual one). A warning lists
  unconfirmed or missing parameters and when another year's rules are used.
- IPS: the `withdrawal` section text of the IPS in force (`activeIpsRules(doc)?.version`, else `latestIpsVersion`) is shown under the
  results. `IpsRules` has no machine-checkable withdrawal rule, so it is text only.
- Not modelled: tax on Pillar 2/3 and state pension (entered net), CASS on pensions, future changes of thresholds,
  the order of withdrawals across accounts.

## Verificare (pentru fiecare fază)
- `npm run check`, `npm run build`, `npx vitest run` verzi; CI verde (inclusiv garda anti-inline și Lighthouse).
- `npm run preview` cu `.dev.vars` `DEV_EMAIL` = proprietar → paginile merg; cu alt email → 404. Fără erori CSP în consolă.
- Testat pe lățime de telefon și în dark mode (browser pane).
- După merge: `/version.json` arată commit-ul; `/vault/invest/` deschis de pe telefon; Madalina (editor) primește 404.

## Comoditate (val 3, punctul 10)
- **Nav „Mai mult”**: page list in `src/lib/invest/nav.ts` (`NAV_GROUPS`, `more: true` = under „Mai mult”), shared by `Invest.astro` and the quick search. Main row: Acum · Ce am · Planuri · Analize; „Mai mult”: Lead-uri, Bloc nou, Jurnal, Costuri, Ce-ar fi dacă, Date și copii, Import CSV, Ghid. Wide (> 1140 px): one row + a `<details data-dropdown>` drop-down (closes on outside click / Esc, `common.ts`). Narrower: the „Secțiune” menu with a collapsible „Mai mult” (open on those pages) that also holds Vault and Ieșire. Header: Ghid/Vault/Ieșire hidden ≤ 960 px, „+ Tranzacție” becomes a floating „+” ≤ 560 px. The public `g` then `i` shortcut (`src/scripts/shortcut.ts`) is unchanged.
- **EUR/RON** (`src/scripts/invest/currency.ts`, logic `src/lib/invest/display-currency.ts`): header button, `localStorage` `geoli-invest-currency`, `html[data-inv-cur]` set before paint by `public/invest-init.js`; pages call `displayCurrency()` and re-render on `onCurrencyChange()`. Follows it: Panou (Avere netă, Portofoliu, „din …” at Progres FI; today's BNR EUR rate), Portofoliu summary (EUR/RON tiles reordered with CSS `[data-cur-tile]`, unrealized gain at the valuation date's rate), Avere netă (tiles + „Evoluție în timp” chart; its EUR/RON buttons set the global choice). Not converted: taxes (always RON), other pages and charts. Missing rate → „—”. Stored data never changes.
- **+ Tranzacție** (`quick-add.ts`, `<dialog id="quickAdd">` in the layout): types buy/sell/dividend/interest/fee/deposit/withdrawal (transfers and withheld tax stay in Portofoliu). Instrument: one field + `<datalist>`, resolved only when unambiguous (`resolveInstrument` in `src/lib/invest/quick-add.ts`). Same rules as Portofoliu (`checkTransaction` in `src/lib/invest/tx-check.ts`, now used by both) + `validateDoc`; reads data.json right before saving and saves with the ETag (one retry on 412 after re-reading: appends, never overwrites). Remembers the last account/type per device. Page reloads when the dialog closes after a save.
- **Quick search** (`palette.ts`, `<dialog id="palette">`): Ctrl+K / Cmd+K, `/` outside fields, or „Caută”. Pages + actions (+ Tranzacție, EUR/RON, Discret, Temă, Vault). Ranking `rank()` in `src/lib/invest/search.ts` (case/diacritics-insensitive; exact > prefix > word prefix > contains > keyword > letters in order). Combobox/listbox ARIA, arrows/Enter/Esc, modal dialog keeps focus inside and returns it on close. Both dialogs' code is loaded on first use.
- **Lazy ECharts**: `charts-engine.ts` holds the ECharts runtime (incl. Sunburst/Scatter, formerly registered in portfolio.ts); `charts.ts` keeps the theme helpers and `mountChart`, which waits for the element to come within 300 px of the viewport (IntersectionObserver; charts in hidden tabs wait until shown), then `import()`s the engine. `update()` before that is a no-op (the first render calls `build` anyway). `installPrintTheme()` (yearly report) mounts all charts at once so printing works. Pages without a visible chart (Ghid, Jurnal, IPS, Date și copii, Lead-uri, Bloc nou, Import, Obiective/Ce-ar fi dacă without data) no longer download ECharts.
