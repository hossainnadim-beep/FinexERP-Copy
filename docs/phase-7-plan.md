# Phase 7 (Reports) — plan

Status: APPROVED 16/11/2026. Built one step at a time, each checked before the next.
Written 16/11/2026, against `main` at ecea43c (Phase 6 step 2).

## 0. Decisions taken on 16/11/2026

You asked me to decide these by best practice. They are my choices, not
figures checked against a real QBO company, so each cash-basis one is
marked `QBO-UNVERIFIED` in its test and is easy to change in one place
(`src/reports/engine/cash-basis.ts`).

| # | Decision | Why |
|---|---|---|
| Q1 | On the cash basis, VAT and SD lines of an invoice or bill follow the paid proportion, like the income/expense lines. Invoice 1,000 + 150 VAT with 460 received shows income 400, Output VAT 60, AR nil. | Otherwise every unpaid VAT invoice would leave AR/AP on the cash-basis Balance Sheet, against H5 ("AR and AP normally show nil"). This is a management view only: the VAT return keeps its own basis (H8, accrual by default) and is unaffected. |
| Q2 | Non-rebatable VAT and SD that were added to a purchase line's own account follow that line. | They are part of the line's cost. |
| Q3 | A credit note applied to an invoice takes effect on the application date on both documents: the invoice is recognised for the applied proportion and the credit note for the applied proportion of its own total. Same account: net nil. Different accounts (Sales vs Sales Returns): both show. | H4: credit notes take effect when applied. A credit applied is settlement of the invoice, like a payment. Vendor credits mirror this. |
| Q4 | A refund of a credit note recognises the refunded proportion of the credit note on the refund date. A refund of an unapplied payment reverses that part of Unapplied Cash Payment Income on the refund date. | Cash leaves on that date (H4: "applied or refunded"). |
| Q5 | Payments released by voiding an invoice show as Unapplied Cash Payment Income from the payment date. | The void reverses on the original date (Phase 2 decision), so the invoice never existed for reporting and the payment was never applied. |
| Q10 | At year end each OCI line item rolls into its own equity reserve, through a mapping on the line item (`closes_to_line_item`); profit or loss rolls into Retained Earnings. OCI with no mapping falls back to Retained Earnings and is flagged. | IAS 1 keeps OCI in separate reserves (e.g. revaluation surplus), not in retained earnings. Calculated at report time, like the existing roll-forward: no closing entry. |
| Q12 | Budget vs Actuals variance = actual − budget on every row, with % of budget. | As QBO shows it; no sign flip for expenses. |
| Q14 | Excel with `exceljs`. PDF by printing the report page with headless Chromium through Playwright (moved from dev to runtime dependency). | One layout for screen and PDF, so the figures cannot differ. |

Still open (not built until you decide): Q6 discounts, Q7 write-offs / ECL,
Q8 retainers (features that do not exist yet), Q9 inventory and FX on the cash
basis (Phase 8).

## 1. What Phase 7 delivers

From the scope list and the items earlier phases deferred to Phase 7:

| Area | Items |
|---|---|
| Management reports (QBO layout) | Profit and Loss, Balance Sheet, Journal, Transaction Detail by Account, Sales by Customer / by Product summary, Expenses by Vendor summary |
| Cash/Accrual toggle (section H) | On P&L, Balance Sheet, Trial Balance, General Ledger, Journal, Transaction Detail, Sales/Expense summaries. Company default from "Accounting method". |
| IFRS statements (section G) | Statement of Financial Position, Profit or Loss (by function or nature), Comprehensive Income (one or two statements), Changes in Equity, Cash Flows (indirect, then direct). Accrual only, with comparatives. Notes: expenses by nature, account breakdowns. |
| Interlink checks (section G) | All seven, run before any statement is shown; a failure blocks the report and shows the difference. |
| Comparatives (I3) | Prior period and prior year on every statement. |
| Drill-down (J4) | Line item → accounts → journal entries → source document. |
| Output | Saved customised reports (basis saved with them), Excel and PDF export, auditor export pack (L6). |
| Budgets | Budget entry (per fiscal year, by account and month) and the Budget vs Actuals report with the Cash/Accrual toggle (H6). |
| Other | Dashboard, audit log viewer filters. |
| Deferred into Phase 7 earlier | Class / location tracking; manual journal lines to AR/AP naming a customer/vendor; OCI treatment at year end; cash-basis assertions for bills, deposits, transfers and tax lines. |

Not in Phase 7: FX on the cash basis and inventory/COGS on the cash basis (Phase 8 features).

## 2. Design decisions

### 2.1 One report engine
All reports read one function, `ledgerLines(companyId, range, basis)`, which returns
journal lines in home currency. Trial Balance and General Ledger (already built)
are moved onto it without changing their accrual output (existing tests must
stay green untouched).

### 2.2 Cash basis is a calculated view (A9, H1)
Nothing is stored and nothing is posted. Cash basis = accrual lines + balanced
adjustment lines generated at report time:

1. For each invoice, bill, credit note and vendor credit, take the lines of its
   current journal entry that hit Income/Expense accounts. On the document date,
   remove them against AR/AP (so the unpaid part disappears from both the P&L
   and AR/AP).
2. For each row in `applications`, on the applied date, put back
   `applied amount ÷ document total` of each of those lines (H4: partial
   payments are spread proportionally across the lines).
3. Lines coded to Balance Sheet accounts are left alone (H5), so a residual
   AR/AP balance can appear, as in QBO.
4. The unapplied part of a customer payment is reclassified from AR to
   "Unapplied Cash Payment Income"; the unapplied part of a bill payment from
   AP to "Unapplied Cash Bill Payment Expense". These are report-only rows,
   not Chart of Accounts accounts, and are never posted to.
5. Every adjustment is two-sided, so the cash-basis Trial Balance and Balance
   Sheet balance by construction (C4), and prior-year cash-basis profit rolls
   into Retained Earnings the same way as accrual.
6. Proportions that do not divide exactly: the last application takes the
   remainder, so a fully paid document recognises exactly 100%. No rounding
   line is needed because nothing is posted.

**Built for Phase 6 step 3 later:** the proportion uses the amount APPLIED to
the document (the `applications` row), never the cash that left the bank. A
bill payment that later splits into Cr Bank + Cr VDS Payable + Cr TDS Payable
therefore needs no change to the engine. A test with a split payment proves it.

### 2.3 Presentation is configuration (J3)
Statement layout comes from `statement_line_items` and the account mapping.
No account code or name is used in report logic.

### 2.4 Integrity first (C2, C3)
Every report calls `assertLedgerIntegrity` (already built) and then the
interlink checks for that statement. Failure shows the difference and the
entries behind it. Nothing is plugged.

## 3. Database changes

All additive; existing rows keep working. Money DECIMAL(19,4); every new table
has `company_id` and row-level tenant filtering like the existing ones.

**Changed tables**

| Table | New column | Purpose |
|---|---|---|
| `statement_line_items` | `pl_group` (enum, null for SFP items) | IAS 1 group: Revenue, Cost of Sales, Other Income, Distribution Costs, Administrative Expenses, Other Expenses, Finance Income, Finance Costs, Share of Associates, Income Tax, Discontinued Operations, OCI |
| `statement_line_items` | `sfp_section` (enum, null for P&L items) | Non-current assets, current assets, equity, non-current liabilities, current liabilities (current/non-current still comes from the account's `is_current`) |
| `statement_line_items` | `oci_reclassifiable` (boolean, null unless OCI) | G3 split of OCI |
| `statement_line_items` | `equity_component` (enum, null unless equity) | Column in the Statement of Changes in Equity: share capital, retained earnings, other reserves |
| `detail_types`, `accounts` | `cashflow_tag` (enum, default NONE) | Marks interest paid / received, dividends paid / received, income tax, depreciation & amortisation, other non-cash, so the Cash Flow statement can apply the company's IAS 7 policy (already on `companies`) |
| `document_lines`, `journal_lines` | `class_id`, `location_id` (nullable) | Class / location tracking (step 6) |
| `documents` | `location_id` (nullable) | As QBO: one location per transaction |

**New tables**

| Table | Columns (besides id, company_id, timestamps) | Purpose |
|---|---|---|
| `classes` | name, parent_id, is_active | Report filter |
| `locations` | name, is_active | Report filter |
| `saved_reports` | report_key, name, params (JSON: dates, basis, comparatives, filters, columns), created_by, is_shared | "Save customisation" |
| `report_notes` | fiscal_year_end, kind (accounting policies / free note), body | Notes text printed with the IFRS set |
| `budgets` | name, fiscal_year_start (date), is_active, optional class_id / location_id (one budget per subdivision, as QBO), created_by | A budget for one fiscal year |
| `budget_lines` | budget_id, account_id, period_month (1–12 of the fiscal year), amount DECIMAL(19,4); unique per budget + account + month | Budgeted amount per account per month, home currency |

Budgets are plans, not postings: they never touch the ledger, and
`budget_lines` hold budget figures only. No table stores report figures.
No second ledger.

Database trigger change: `journal_lines` to AR/AP already require a party; the
journal form simply starts showing the party picker (step 6).

## 4. Folder structure

```
src/reports/
  engine/
    ledger-lines.ts        one query: accrual lines for a range
    cash-basis.ts          adjustment lines (section 2.2)
    periods.ts             fiscal periods, comparatives, year-end roll
    presentation.ts        reads line-item / group / tag configuration
    interlink.ts           the seven section G checks
    drilldown.ts           line item -> accounts -> entries -> document
  management/
    profit-and-loss.ts  balance-sheet.ts  journal.ts
    transaction-detail.ts  sales-summary.ts  expense-summary.ts
    budget-vs-actuals.ts
  ifrs/
    financial-position.ts  profit-or-loss.ts  comprehensive-income.ts
    changes-in-equity.ts   cash-flows.ts      notes.ts
  export/
    excel.ts  pdf.ts  auditor-pack.ts
  trial-balance.ts  general-ledger.ts        (existing, moved onto the engine)
  receivables.ts  payables.ts  reconciliation.ts   (existing, unchanged: open-item, no toggle)
  __tests__/               one file per report + cash-basis scenarios + interlink
src/modules/reports/       saved reports, notes (service + tests)
src/modules/tracking/      classes, locations
src/modules/budgets/       budget service (create, copy from prior year actuals or budget, edit) + tests
src/app/c/[companyId]/budgets/              list, new, [budgetId] (grid: accounts x 12 months)
src/app/c/[companyId]/reports/
  profit-and-loss/  balance-sheet/  journal/  transaction-detail/
  sales-summary/  expense-summary/  budget-vs-actuals/  ifrs/{financial-position,profit-or-loss,
  comprehensive-income,changes-in-equity,cash-flows,notes}/  saved/
src/app/c/[companyId]/page.tsx              dashboard (existing page, extended)
src/components/reports/    header (basis label), toggle, period picker, table, drill links
e2e/                       Playwright flows per step
```

## 5. Steps (each ends with tests, a summary and your check)

| Step | Builds | Key tests |
|---|---|---|
| 1. Engine + accrual management reports | Engine, presentation config + seed, interlink framework; P&L and Balance Sheet (QBO layout) with comparatives and drill-down; TB and GL moved onto the engine | Existing 314 tests unchanged; P&L profit = Balance Sheet current-year earnings; closing = next opening |
| 2. Cash basis (BUILT 16/11/2026) | `cash-basis.ts`; toggle on P&L, Balance Sheet, TB, GL; company default; basis label on every header. The Journal and Transaction Detail reports (with their toggle) moved to step 5, with the other new list reports | Every H11 scenario asserted on both bases: unpaid, part paid, fully paid, paid in a later period, credit note applied, unapplied payment, bill with a Balance Sheet line, vendor credit, void, edit, split payment (Phase 6 hook); cash Balance Sheet balances |
| 3. IFRS statements (BUILT 16/11/2026; free-text accounting policy notes moved to step 5) | Financial Position, Profit or Loss (function / nature), Comprehensive Income (one / two statements), Changes in Equity, notes | P&L = SoCE profit = movement in equity; total comprehensive income flows to equity; abnormal balances flagged |
| 4. Cash flows (BUILT 16/11/2026) | Indirect method from profit before tax; IAS 7 policy settings; then direct method | Closing cash = Balance Sheet cash; opening cash = prior closing; three classes sum to the movement |
| 5a. List and saved reports (BUILT 17/11/2026) | Journal, Transaction Detail by Account, Sales by Customer and Expenses by Vendor summaries (all with the toggle), saved reports. Sales by Product/Service moved to step 6, where journal lines get item, class and location |
| 5b. Export | Excel, PDF, auditor export pack, free-text accounting policy notes | Export figures equal on-screen figures; saved basis is restored |
| 6. Remaining items | Dashboard, audit log filters, class / location, journal lines to AR/AP with a party | Sub-ledger = control still holds with journal AR/AP lines |
| 7. Budgets | Budget entry grid (income and expense accounts by month, fill-right, copy from last year's actuals or budget); Budget vs Actuals report: actual, budget, variance, % of budget, by month / quarter / year, Cash/Accrual toggle, drill-down on actuals, Excel/PDF | Actual column equals the P&L for the same range and basis, on both bases; budget totals equal the grid; saving a budget creates no journal entry |

Step 7 comes after step 6 because a budget can be subdivided by class or
location. Budgets cover income and expense accounts (QBO's Profit and Loss
budget); Balance Sheet budgets are not included.

Permissions: reuse `reports.view`; add `reports.export`, `reports.manage`
(saved shared reports, notes) and `budgets.manage`.

## 6. Questions for you

### Section H10 — cash basis (I will not guess; each needs figures from a real QBO company)

| # | Case | What I need |
|---|---|---|
| Q1 | VAT on a partly paid invoice / bill (VAT is ON, Phase 6 step 2 is live) | On the cash-basis Balance Sheet, do Output VAT Payable and Input VAT Receivable show in full from the invoice date, or only the paid proportion? Example: invoice 1,000 + 150 VAT, 460 received. |
| Q2 | Non-rebatable VAT and SD inside an expense line | I assume they follow the line they were added to (same proportion). Confirm. |
| Q3 | Credit note applied to an invoice | Cash P&L when a credit note is applied to an unpaid invoice: nil for both, or income reduced on the application date? |
| Q4 | Refund of a customer credit | Cash P&L effect and date. |
| Q5 | Voided invoice whose payments became credits | Do those credits show as Unapplied Cash Payment Income from the payment date? |
| Q6 | Invoice discounts | Not built yet (Phase 3 question). Skip until discounts exist? |
| Q7 | Write-offs / expected credit loss | Not built yet. Skip until built? |
| Q8 | Retainers / customer deposits | Not built yet. Skip until built? |
| Q9 | Inventory / COGS timing and FX gain/loss on the cash basis | Phase 8 features. Decide in Phase 8? |

Until Q1 is answered, step 2 can be built and tested with VAT OFF only, and
cash-basis reports for a company with VAT ON would show a clear "not yet
supported" notice rather than a guessed figure.

### Other decisions

| # | Question | My recommendation |
|---|---|---|
| Q10 | OCI at year end (left open in Phase 2): today all income/expense, including OCI, rolls into Retained Earnings | Roll each OCI line item into its own reserve (e.g. Revaluation Reserve) through a mapping on the line item; profit or loss rolls into Retained Earnings |
| Q11 | "Unapplied Cash Payment Income / Bill Payment Expense": report-only rows, or real accounts in the Chart of Accounts | Report-only rows (nothing is ever posted to them) |
| Q12 | Budget vs Actuals: INCLUDED (step 7), decided 16/11/2026. Open point: variance sign | Variance = actual − budget for every row, as QBO shows it (no "favourable/unfavourable" flip for expenses) |
| Q13 | Class / location tracking inside Phase 7 (step 6) | Keep, but last; say if you would rather drop it to a later phase |
| Q14 | Export libraries: two new dependencies needed | `exceljs` for Excel; PDF by printing the report page with headless Chromium (Playwright is already in the project). Say if you prefer another PDF route. |
| Q15 | Direct-method cash flow | Build after the indirect method in step 4 |
| Q16 | Abnormal balances on IFRS statements (e.g. a bank overdraft, a debtor in credit) | Flag them and leave them in their mapped line; no automatic reclassification |
| Q17 | Comparative columns | Prior year and prior period, one or the other per run, plus up to 12 monthly columns on management P&L |

## 7. Risks

- Phase 6 steps 3–5 are unfinished. Sections 2.2 and 2.3 keep later rework to
  adding mapping rows and tests.
- The Bangladesh Chart of Accounts draft is still awaiting your review; the
  new presentation columns are seeded from it, so mapping corrections you
  make will change statement layout (not postings).
- Cash-basis reports on large companies are calculated on demand; if slow,
  add indexes first, never a stored second ledger.
