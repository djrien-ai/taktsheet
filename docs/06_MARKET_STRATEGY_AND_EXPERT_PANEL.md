# 06 - Market Research, 5-Expert Roundtable & Go-To-Market Strategy

**Author:** Strategy Roundtable for Rien Scheerlinck (`djrien-ai` / Bohan VOF)  
**Date:** 4 December 2026  
**Scope:** Marktvergelijking timesheet-vendors, Open-Source vs. Commercieel model, High-Profile Personal Branding (LinkedIn & Reddit), AI/MCP-strategie en naamgeving.

---

## 1. Evaluatie van je huidige blauwdruk (`01_` t/m `05_`)

Je 5 documenten zijn opvallend volwassen. Dit is geen standaard "freelancer stopwatch"-idee, maar een **Enterprise & FinOps Monthly Time Governance Platform** met vier zeldzame architecturale bouwstenen die direct uit de praktijk komen:

1. **Realtime gewogen PO-budgetbewaking (`1.0x / 1.5x / 2.0x / 0.0x`)** direct in het invoerscherm met harde validatieregels (`R6`).
2. **Dual-Snapshot Audit Lifecycle** (`SUBMITTED_SNAPSHOT` vs. `WORKING_APPROVED`) met optimistische concurrency (`version` / `HTTP 409`) en onveranderlijke `audit_events`.
3. **FinOps-ergonomie voor schaal:** Bulk Excel Paste van 500+ PO-budgetten met dry-run diff, werkdag-cutoffs met nationale feestdagen en **Accounting Net-Delta Export** (voorkomt dubbele facturatie na heropening).
4. **Pluggable `StorageAdapter`:** 30-seconden self-hosting (SQLite/PostgreSQL in Docker), een Microsoft 365/SharePoint Zero-DB optie en ERP-connectors (SAP, Odoo, Exact, Jira).

---

## 2. Marktonderzoek: Bekende Vendors vs. Jouw Onderscheidend Vermogen

| Segment | Bekende Vendors | Sterke punten vandaag | Structurele zwakte (klachten op Reddit / FinOps) | Hoe jouw tool #1 wordt |
| :--- | :--- | :--- | :--- | :--- |
| **Freelancer & Agency SaaS** | Clockify ($4-$12/u), Toggl Track ($9-$30+/u), Harvest ($9-$11/u) | Strakke UX, snelle timers, basis-facturatie | Falen op PO-ledgers, complexe overtime-multipliers (1.5x/2.0x), dual-snapshot audit en ERP net-delta correcties | Harde gewogen PO-caps live in het grid + audit-proof maandafsluiting |
| **AI Auto-Trackers** | Timely, Memtime | Automatische achtergrond-opname, tijdlijn-reconstructie | Weerstand tegen surveillance/schermmonitoring op Reddit; geen enterprise PO-governance of boekhoud-deltas | Privacy-first optionele Local MCP / agenda-drafting zonder spyware |
| **Enterprise Legacy & PSA** | SAP CATS, Replicon (Deltek), BigTime, Jira Tempo | Diepe compliance, ERP/Jira-koppeling | Gehaat voor jaren-90 UX, trage configuratie, hoge licentie-/implementatiekosten ($20k-$50k+), vendor lock-in | Moderne React/TypeScript keyboard-first snelheid + 1-command Docker setup |
| **Open Source (GitHub)** | Kimai (PHP), Solidtime (Laravel/Vue), Traggo (Go), TimeTagger (Python) | Gratis, self-hosted, privacy | Solidtime/Traggo/TimeTagger hebben geen PO-budgetten; Kimai oogt gedateerd en mist dual-snapshot, gewogen PO-caps, bulk Excel PO-paste en net-delta exports | Moderne open-core TypeScript-referentie specifiek voor PO & Contractor FinOps |

### De onbezette marktpositie ("White Space")
- **In de categorie "Timesheets"** ben je nummer 400 (naast goedkope stopwatches).
- **In de categorie "Open-Source PO & Contractor Time Governance" (Self-Hosted Enterprise FinOps Ledger)** ben je direct vanaf dag 1 de #1 referentie.

---

## 3. De 5 Experts aan Tafel (Samenvatting per Panellid)

*Opmerking: Voor de bekende YouTube-marketingexpert ("Dickert") is **Dekker Fraser** ("Dekker the Marketer", SaaS- & productmarketing-expert) ingezet, naast **April Dunford** als tweede marketingspecialist (B2B Positioning).*

### 1. Steve Jobs (Product & Smaak)
- **Model:** Open-Core (MIT-kern als distributiemotor; betaalde enterprise-laag voor SSO, SAP/ERP-connectors en compliance). Status bouw je door de esthetische standaard te zetten, niet met een betaalmuur.
- **Brand:** Stop met functietitels ("SAP BI-specialist"). Positioneer je als de architect die de meest gehate softwarecategorie eindelijk smaak en waardigheid geeft. Deel een 30-seconden video: links SAP CATS-pijn, rechts een tool die reageert als een muziekinstrument.
- **Product (Wat weg moet):** Schrap 5 van de 7 KPI-kaarten (toon standaard max 2 kerngetallen), verberg technische codes zoals `R1..R9`, en houd SharePoint Zero-DB uit v1 zodat de UX nooit vertraagt.
- **AI:** Nooit een chatbot in de UI. Enkel *onzichtbare* lokale AI die elke vrijdag 90% klaarzet uit agenda en werkcontext.
- **Namen:** `Takt`, `Cadence`, `Meridian`.

### 2. Elon Musk (First Principles & Snelheid)
- **Model:** Open-Core (MIT-kern inclusief Docker, PO-caps, Dual-Snapshot en Net-Delta Export voor maximale virale adoptie; betaalde add-ons voor SSO/SAML, SharePoint Zero-DB en SAP/ERP-connectors).
- **Brand:** Stop met corporate LinkedIn-essays. Bouw publiekelijk als engineer die enterprise-bureaucratie sloopt met rauwe 20-seconden demo's op LinkedIn en Reddit (`r/selfhosted`, `r/sysadmin`, `r/consulting`).
- **Product:** *"The best part is no part."* Keyboard-first grid met live PO-guardrail (stopt fouten tijdens het typen) + 1-click Net-Delta Reopen.
- **AI:** Daagt je aanname hard uit: handmatig uren reconstrueren is absurd. Bouw een lokale, privacy-veilige AI Draft Engine die Outlook/Teams/Jira/Git omzet in vooringevulde PO-rijen (van 20 min naar 10 sec).
- **Namen:** `ZeroSheet`, `CapGrid`, `DeltaLedger`.

### 3. Bill Gates (Enterprise Platform & Economie)
- **Model:** Open-Core (Apache 2.0 core; commerciële Enterprise-licentie voor Entra ID SSO/RBAC, M365/SharePoint Zero-DB, SAP/ERP Net-Delta connectoren en compliance-audits). Waarschuwt voor de pure MIT-onderhoudsval.
- **Brand:** Verstop je SAP- en Microsoft-achtergrond niet, maar maak er je oneerlijke voordeel van. Silicon Valley snapt niets van CFO-audits of geblokkeerde SAP CATS-boekingen.
- **Product:** Geen enkele CFO betaalt voor "een fijnere timesheet". Ze kopen risicoreductie: de **M365/SharePoint Zero-DB Adapter** (CISO-goedkeuring in dagen omdat data in de eigen tenant blijft) plus **Dual-Snapshot & Net-Delta Export**.
- **AI:** Houd validatie (`R1..R9`) en boekhouding 100% deterministisch. Zakelijke ROI van AI zit in (1) **PO Burn-Rate Forecasting** en (2) een **tenant-gebonden M365 Copilot / MCP-koppeling**.
- **Namen:** `CapLedger`, `VeriDelta`, `LedgerGrid`.

### 4. Dekker Fraser (B2B SaaS Growth & Demand Gen)
- **Model:** Open-Core als Product-Led Growth (PLG) funnel: gratis MIT-kern (<60s Time-to-Value via Docker) als omgekeerde lead-generator voor betaalde enterprise-integraties.
- **LinkedIn & Reddit:** Kies een duidelijke vijand (jaren-90 SAP CATS + Excel-chaos). Draai een 6-weekse "Build in Public"-reeks op LinkedIn (native video/carrousels, GitHub-link in 1e reactie) en deel pure technische case studies op Reddit (`r/selfhosted`, `r/sysadmin`, `r/SAP`, `r/consulting`, `r/FinOps`).
- **Virale 10-seconden Demo (zonder audio):** 500 PO's plakken uit Excel (2s) -> 2u overwerk aan 1.5x invullen met live PO-alert (4s) -> Audit Diff tonen tussen consultant-snapshot en Team Lead-edit (4s).
- **AI:** *"Deterministic Math, Optional AI."* Nodig voor klikratio in 2026, maar volledig BYOK/optioneel voor PO-burnrate voorspelling en agenda-import.
- **Namen:** `CapLedger`, `DeltaTime`, `ChronoPO`.

### 5. April Dunford (B2B Positioning)
- **Categorie:** Schrap "Universal Timesheet Tool" direct ("universal" betekent gebouwd voor niemand). Claim de subcategorie **Open-Source PO & Contractor Time Governance** of **Self-Hosted Enterprise FinOps Ledger**.
- **Model:** Scheid gebruiker (consultant/team lead) van koper (Finance/Procurement/FinOps). Open-Core (MIT-kern + betaalde Enterprise-laag) positioneert je als serieuze productarchitect in plaats van hobbyist.
- **Brand:** Definieer jezelf niet via je toolstack (SAP/BI), maar via een marktinzicht (*"Miljoenen in ERP's, maar externe inhuur loopt via foutgevoelige Excel-sheets"*). Verschuif naar **Enterprise Systems Architect**.
- **AI:** Op dag 1 een gevaarlijke afleiding; je echte moat is 100% determinisme. Voeg AI pas in fase 2 toe op lage-risico frictie.
- **Namen:** `LedgerGrid`, `CapGuard`, `AuditDelta`.

---

## 4. Moderator-synthese: Consensus, Botsingen & Eindoordeel

### Unanieme consensus (5 van 5 experts)
1. **Open-Core wint** van zowel pure MIT (geen omzet, wel gratis supportlast) als gesloten SaaS (trage enterprise-inkoop doodt je persoonlijke momentum).
2. **Verlaat het woord "Timesheet Tool"** als hoofdcategorie; claim **PO & Contractor Time Governance / FinOps Ledger**.
3. **100% deterministische kern** voor tariefweging, PO-caps en audit-trail; geen probabilistische AI in boekhoudlogica.
4. **Laat werkende video-demo's spreken** (15 seconden, zonder audio) in plaats van lange tekstposts.

### De 3 grote botsingen & beslissingen
1. **Jobs vs. Gates (UI-dichtheid & SharePoint Zero-DB):**
   - *Beslissing:* **Jobs wint de UI, Gates wint de architectuur.** Toon standaard 2 hoofd-KPI's (Resterend PO-budget & Urenstatus) met de overige 5 uitklapbaar, en vertaal `R1..R9` naar heldere mensentaal. Bouw v1 razendsnel op SQLite/PostgreSQL in de Core, en positioneer de **M365/SharePoint Zero-DB Adapter** als eerste betaalde Enterprise-module.
2. **Musk/Jobs/Gates vs. Dunford (AI op dag 1 vs. fase 2):**
   - *Beslissing:* **Deterministische Core in v1.0, Local MCP Server in v1.1.** Geen chatbot in de UI. Benut direct je bestaande MCP-voorsprong (zoals in `djrien-ai/pbi-doc-generator`) met een optionele **Local MCP Server** waarmee Claude/Copilot/Cursor veilig concept-uren uit agenda's voorbereiden en PO-burnrates opvragen.
3. **Musk vs. Gates/Dunford/Fraser (grens Core vs. Enterprise):**
   - *Beslissing:* Geef gebruikersgemak weg in de Core (adoptie door Team Leads); monetiseer integratie, identiteit en compliance via **Bohan VOF** (budget bij CIO/CFO).

### Aanbevolen Open-Core Splitsing (via Bohan VOF)

| Laag | Licentie | Inbegrepen functionaliteit | Doel |
| :--- | :--- | :--- | :--- |
| **Core (Public GitHub)** | **Apache 2.0** (of MIT) | 1-command Docker, SQLite/PostgreSQL, Keyboard-First Grid, 500+ Excel Bulk PO Paste, gewogen PO-caps (`1.0x/1.5x/2.0x`), Dual-Snapshot Audit Diff, A4 PDF, standaard CSV/Excel export, optionele Local MCP (v1.1) | GitHub-sterren, Reddit/LinkedIn-autoriteit, bottom-up adoptie |
| **Enterprise Add-on (Bohan VOF)** | **Commercieel (jaarlicentie + architectuuradvies)** | Entra ID / SAML SSO & RBAC, M365/SharePoint Zero-DB Adapter, SAP / Odoo / Exact Net-Delta Accounting Connectoren, Compliance Audit Pack, SLA & implementatiebegeleiding | Voorspelbare B2B-omzet zonder gratis supportval |

---

## 5. Naamgeving & Merk-/GitHub-beschikbaarheidscheck

De moderator koos als inhoudelijke top 3: **CapLedger**, **CapGrid** en **LedgerGrid**. Een directe web- en GitHub-check bracht echter belangrijke naamconflicten aan het licht:

| Naam | Voorgesteld door | Sterkte | Beschikbaarheidscheck (Web / GitHub) | Advies |
| :--- | :--- | :--- | :--- | :--- |
| **CapLedger** | Gates & Fraser (Moderator #1) | Verbindt PO-cap + grootboek | Bestaat al als cap-table platform (`capledger.co`) | Enkel gebruiken als bv. `capledger-finops` of alternatief kiezen |
| **LedgerGrid** | Gates & Dunford (Moderator #3) | Zakelijk + grid-snelheid | Bestaat al als AI telemetry repo (`opencyber-space/LedgerGr.id`) | Mogelijke verwarring op GitHub |
| **CapGrid** | Musk (Moderator #2) | Kort, scherp | Bestaat al als groot industrieel procurement-platform (`capgrid.in`) | Vermijden wegens merkinbreuk-risico |
| **TimeLedger** | Stond in `03_` | Duidelijk | Bestaat al als commerciële timesheet-software (`timeledger.com`) | **Zeker vermijden!** |
| **TaktLedger** | Combinatie Jobs (`Takt`) + Gates/Dunford (`Ledger`) | Europees precisie-ritme + FinOps grootboek, klinkt uniek & high-profile | **Vrij!** Geen bestaande timesheet/FinOps GitHub- of SaaS-conflicten gevonden | **Sterkste merk-veilige kandidaat** |
| **TaktSheet** | Combinatie Jobs (`Takt`) + Musk (`Sheet`) | Ultrakort, scherp, modern | **Vrij!** Geen bekende SaaS/GitHub-conflicten gevonden | Sterk als je korter en toegankelijker wilt klinken |
| **DeltaTakt** | Combinatie Net-Delta + Takt | Uniek, technisch, verwijst naar precisie en delta-boekingen | **Vrij!** | Goed voor technische/FinOps-positionering |

---

## 6. Concreet 30-Dagen Lanceerplan (LinkedIn + Reddit)

**Nieuwe LinkedIn-positionering:**  
*"Enterprise Systems & FinOps Architect | SAP & Microsoft Data Lead | Building Open-Source Governance & MCP Tools (Bohan VOF)"*

- **Week 1 - Repo & 15s Virale Demo:** Publiceer de nieuwe repo onder `https://github.com/djrien-ai` met 1-command `docker compose up` en een strakke 15-seconden GIF/video zonder audio (500 PO's plakken -> 1.5x overwerk raakt live PO-cap -> Dual-Snapshot Audit Diff).
- **Week 2 - LinkedIn ("De Vijand & De Demo"):** Native videopost (GitHub-link altijd in de 1e reactie): *"Bedrijven investeren miljoenen in ERP's en beheren externe inhuur vervolgens in foutgevoelige Excel-sheets. Ik bouwde een open-source alternatief dat in 30 seconden draait."*
- **Week 3 - Reddit (Technische Autoriteit, nul spam):** Diepgaande architectuurpost (*"How I designed a deterministic Dual-Snapshot PO-governance engine in TypeScript + Docker"*) op `r/selfhosted`, `r/FinOps`, `r/SAP` en `r/sysadmin`.
- **Week 4 - AI/MCP-brug & Bohan VOF CTA:** LinkedIn-carrousel over hoe je een **Local MCP Server** (voortbouwend op `pbi-doc-generator`) koppelt aan deterministische FinOps-regels, met onderaan de README een heldere sectie voor bedrijven die de M365 Zero-DB of SAP Net-Delta Enterprise-module via **Bohan VOF** willen testen.
