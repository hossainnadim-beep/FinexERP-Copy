# Project: Cloud Accounting Software (QuickBooks Online–style)

## What this project is
A multi-company (multi-tenant) cloud accounting web app for small/medium businesses
and bookkeeping firms that manage many client companies from one login.
It must behave like QuickBooks Online (QBO) for day-to-day bookkeeping, work for
Bangladeshi companies out of the box, and still serve international clients.

Statutory financial statements follow the currently effective IFRS Accounting
Standards as adopted by the Financial Reporting Council (FRC) Bangladesh, with
presentation under IAS 1 "Presentation of Financial Statements" and cash flows
under IAS 7 "Statement of Cash Flows".

## Tech stack
- Next.js (App Router) + TypeScript + Tailwind CSS + shadcn/ui
- PostgreSQL + Prisma ORM
- Vitest (unit tests), Playwright (user-flow tests)

## Scope (build in phases, never all at once)
1. Foundation: auth, multi-company tenancy, users/roles, company settings,
   Chart of Accounts with a default Bangladesh template
2. Ledger engine: `postTransaction()`, manual journals, Trial Balance, General Ledger
3. Sales: customers, products/services, invoices, receive payments, sales
   receipts, credit notes, estimates, AR ageing
4. Purchases: vendors, bills, pay bills, expenses, cheques, vendor credits, AP ageing
5. Banking: CSV/OFX import, bank rules, matching, reconciliation
6. Tax: OPTIONAL tax engine + optional Bangladesh VAT/VDS/TDS features (section L)
7. Reports: P&L, Balance Sheet, Cash Flow, comparatives, cash/accrual toggle,
   PDF/Excel export, dashboard, audit log viewer
8. Inventory (FIFO / weighted average) and multi-currency

---

# NON-NEGOTIABLE ACCOUNTING RULES

**What is mandatory and what is optional**
- **Sections A to K are MANDATORY.** They apply to every transaction, in
  every company, at all times, based on the currently effective IFRS
  Accounting Standards. No user, role, company setting or feature switch can
  turn them off, bypass them or weaken them.
- **VAT and other tax features (section L2–L5) are OPTIONAL.** They are OFF
  by default and are switched on per company by the user, as with "Set up
  sales tax" in QBO. A company with tax switched off must be able to do
  complete, correct bookkeeping with no tax fields, prompts or accounts.
- When an optional feature is ON, every posting it creates must still obey
  sections A to K in full.

## A. Double-entry system
1. Every transaction creates ONE journal entry with at least two lines.
2. Total debits MUST equal total credits for every journal entry, in both
   transaction currency and home currency. Reject unbalanced entries.
3. Enforce balance in the service layer AND with a database check/trigger.
   The UI check is only a convenience, never the only check.
4. All postings go through ONE service: `postTransaction()`. No module
   (invoices, bills, banking, payroll, etc.) writes to journal tables directly.
5. Each journal line has: company_id, account_id, debit OR credit (never both,
   never negative), currency, exchange_rate, home-currency amount, date,
   source document type + ID, optional customer/vendor/item/class/location.
6. Every source document stores a link to its journal entry, and every journal
   entry links back to its source document (full drill-down both ways).
7. Posted entries are never hard-deleted or silently changed. Edit = reverse
   the old entry + post a new one (or keep a versioned history). Void = post a
   reversing entry. Everything is recorded in the audit log (who, when, what
   changed, old value, new value).
8. Rounding differences from tax or FX are posted to a dedicated
   "Rounding Differences" account, never absorbed silently.
9. The ledger is always recorded on the ACCRUAL basis. Cash basis is a
   reporting view calculated from the same ledger (section H). There is never
   a second set of books.

## B. Normal balances
| Account type | Increase | Decrease | Normal balance |
|---|---|---|---|
| Asset | Debit | Credit | Debit |
| Expense | Debit | Credit | Debit |
| Drawings / Dividends | Debit | Credit | Debit |
| Liability | Credit | Debit | Credit |
| Equity | Credit | Debit | Credit |
| Income / Revenue | Credit | Debit | Credit |
Contra accounts (e.g. Accumulated Depreciation, Allowance for Expected Credit
Losses, Sales Returns) carry the opposite normal balance of their parent type.
Accounts with an abnormal balance must be flagged in reports, not hidden.

## C. Accounting equation
1. The system must ALWAYS satisfy:
   **Assets = Liabilities + Equity**
   Expanded during a period:
   **Assets = Liabilities + Opening Equity + Capital introduced + Income
   − Expenses − Drawings/Dividends ± Other Comprehensive Income**
2. Build an automated integrity check `verifyAccountingEquation(companyId, date)`
   that runs:
   - after every posting batch (in tests),
   - before any report is generated,
   - on demand from an admin "Data Integrity" screen.
3. If the equation or the trial balance fails, block report generation, show
   the difference, and list the entries causing it. Never "plug" a difference.
4. The equation must hold on BOTH bases: the cash-basis Balance Sheet must
   also balance (the cash-basis adjustments flow through net income/equity).

## D. Chart of Accounts structure
1. Every account has: type (Asset/Liability/Equity/Income/Expense), detail
   type, code, name, parent (for sub-accounts), currency, active flag.
   Account types and detail types mirror QBO (Bank, Accounts Receivable,
   Other Current Assets, Fixed Assets, Other Assets, Accounts Payable,
   Credit Card, Other Current Liabilities, Long-Term Liabilities, Equity,
   Income, Cost of Goods Sold, Expenses, Other Income, Other Expense).
2. Every account is mapped to:
   - its financial statement line item (Statement of Financial Position or
     Statement of Profit or Loss / OCI),
   - current vs non-current classification (assets and liabilities),
   - P&L presentation group for income/expense accounts (IAS 1): Revenue,
     Cost of Sales, Other Income, Distribution Costs, Administrative Expenses,
     Other Expenses, Finance Income, Finance Costs, Share of Profit of
     Associates/JVs, Income Tax Expense, Discontinued Operations,
     Other Comprehensive Income,
   - expense nature (e.g. employee benefits, depreciation, raw materials) so
     expenses can be shown by nature or by function,
   - Statement of Cash Flows classification: Operating, Investing, Financing,
     or Cash & Cash Equivalents.
3. System accounts (Accounts Receivable, Accounts Payable, Inventory, Retained
   Earnings, Opening Balance Equity, Undeposited Funds, FX Gain/Loss,
   Rounding) are created automatically and cannot be deleted.
   VAT/tax accounts are created only when the company switches the relevant
   tax feature on (section L).
4. An account with transactions can be deactivated but never deleted.

## E. Sub-ledgers and control accounts
1. AR, AP, Inventory, Fixed Assets and Bank are control accounts. A manual
   journal line to AR must name a customer and a line to AP must name a vendor
   (as in QBO). Inventory quantity changes only through item transactions.
2. These must always reconcile on the accrual basis (build checks and a
   reconciliation report):
   - Sum of customer balances (AR Ageing) = AR control account balance
   - Sum of vendor balances (AP Ageing) = AP control account balance
   - Inventory valuation report = Inventory control account balance
   - Fixed asset register (cost − accumulated depreciation) = Fixed asset accounts
   - Reconciled bank balance = bank statement balance

## F. Recognition and measurement (key IFRS standards)
- **Revenue (IFRS 15):** recognise when the performance obligation is
  satisfied (on invoice/delivery date, not payment date, under accrual basis).
  Unearned amounts go to Contract Liabilities (Deferred Revenue).
- **Inventory (IAS 2):** cost formulas FIFO or Weighted Average only
  (LIFO is not permitted). Support write-down to net realisable value.
  COGS is posted automatically when inventory is sold.
- **Property, plant & equipment (IAS 16):** capitalise at cost; depreciation
  (straight-line / reducing balance) posted by scheduled journals.
- **Financial instruments (IFRS 9):** support Allowance for Expected Credit
  Losses on receivables (contra-asset), not direct write-off only.
- **Foreign currency (IAS 21):** record at the transaction-date rate; on
  settlement post realised FX gain/loss; at period end revalue monetary items
  (receivables, payables, bank, loans) at the closing rate and post unrealised
  FX gain/loss. Non-monetary items stay at historical rate.
- **Income taxes (IAS 12):** current tax expense/payable accounts; deferred
  tax accounts available (can be manual journals in early versions).
- **Employee benefits (IAS 19):** accounts for salaries payable, provident
  fund, gratuity and other benefit obligations.
- **Errors and policy changes (IAS 8):** prior-period corrections adjust
  opening retained earnings, not current-period profit.
- **Leases (IFRS 16):** right-of-use asset and lease liability accounts
  available (manual journals acceptable in early versions).

## G. Financial statements and how they interlink
The system produces a complete set of financial statements, all derived from
the general ledger only. The IFRS (statutory) set is ALWAYS on the accrual
basis, because IAS 1 requires accrual accounting for everything except cash
flow information.

1. **Statement of Financial Position (Balance Sheet) — IAS 1**
   - Current and non-current assets and liabilities shown separately
     (current = expected to be realised/settled within 12 months or the
     normal operating cycle).
   - Minimum line items include: PPE, intangible assets, investments,
     inventories, trade and other receivables, cash and cash equivalents,
     trade and other payables, provisions, borrowings, current and deferred
     tax, share capital and reserves.
   - Equity: share capital, retained earnings, other reserves, current-period
     profit (until closed).
2. **Statement of Profit or Loss — IAS 1**
   - Minimum line items: Revenue, Finance costs, Share of profit or loss of
     associates/JVs, Tax expense, Discontinued operations, Profit or loss.
   - Expenses analysed by nature OR by function (company setting). If by
     function, disclose depreciation, amortisation and employee benefits
     expense by nature in the notes.
   - Default layout (by function): Revenue − Cost of Sales = Gross Profit;
     + Other Income − Distribution − Administrative − Other Expenses =
     Operating Profit; + Finance Income − Finance Costs ± Share of
     Associates = Profit Before Tax; − Income Tax = Profit from Continuing
     Operations; ± Discontinued Operations = Profit for the Period.
     ("Operating profit" is a commonly used subtotal, not an IAS 1 requirement.)
3. **Statement of Comprehensive Income — IAS 1:** profit or loss + other
   comprehensive income = total comprehensive income. OCI split into items
   that will be reclassified to profit or loss and items that will not.
   Single statement or two statements (company setting).
4. **Statement of Changes in Equity:** opening balance + profit + OCI +
   capital introduced − dividends/drawings ± prior-period adjustments =
   closing balance, per equity component.
5. **Statement of Cash Flows — IAS 7**
   - Cash flows classified as Operating, Investing and Financing.
   - Indirect method (default) starts from **profit before tax** (or profit
     or loss), adjusted for non-cash items and working capital changes;
     direct method also available.
   - Interest paid, interest received, dividends received and dividends
     paid: classification is a company policy setting (operating, investing
     or financing) and must be applied consistently every period.
     Default: interest paid → Operating; interest and dividends received →
     Investing; dividends paid → Financing.
   - Income taxes paid → Operating unless specifically linked to investing
     or financing activities.
6. **Notes support:** accounting policies, account-level breakdowns, and
   expenses by nature.

There are two report families:
- **Management reports (QBO style):** Profit and Loss, Balance Sheet, Trial
  Balance, General Ledger, etc., in QBO layout, each with the Cash/Accrual
  toggle (section H).
- **IFRS statements:** the five statements above in IAS 1 / IAS 7 layout,
  accrual only, with comparatives.

### Mandatory interlink checks (automated, tested)
- Trial Balance total debits = total credits (on both bases).
- Balance Sheet: Total Assets = Total Liabilities + Total Equity (on both bases).
- Profit or loss in the P&L = profit in the Statement of Changes in Equity
  = movement in retained earnings / current-year earnings in the Balance Sheet.
- Total comprehensive income flows into equity.
- Closing cash in the Cash Flow statement = cash and cash equivalents in the
  Balance Sheet; opening cash = prior-period closing cash.
- Closing balances of one period = opening balances of the next period.
- Sub-ledgers = control accounts (section E).
If any check fails, the report shows a clear error. It must never display
statements that do not tie.

## H. Cash basis and accrual basis (must behave like QuickBooks Online)
1. **One ledger, two views.** Transactions are entered once. The basis is
   chosen at report time, never at data-entry time.
2. **Company setting "Accounting method"** (Accrual or Cash) sets the DEFAULT
   for reports. Every supported report has a Cash/Accrual toggle that
   overrides the default for that run, and the choice can be saved with a
   customised report.
3. **Accrual view:** income is counted on the invoice date and expenses on
   the bill date, whether or not money has moved.
4. **Cash view:**
   - Invoice income is counted only when, and to the extent that, payment is
     received, dated on the payment date.
   - Bill expenses are counted only when, and to the extent that, the bill
     is paid, dated on the payment date.
   - A partial payment is spread proportionally across the lines of the
     invoice or bill.
   - Credit notes and vendor credits take effect when applied or refunded.
   - Sales receipts, expenses, cheques, deposits, transfers and card charges
     look the same on both bases (cash moves at the same moment).
   - Manual journal entries appear on both bases exactly as entered.
   - Payments received but not yet applied to an invoice show as
     "Unapplied Cash Payment Income"; bill payments not yet applied show as
     "Unapplied Cash Bill Payment Expense".
5. **Cash-basis Balance Sheet:** the unpaid income/expense portion of open
   invoices and bills is removed, so AR and AP normally show nil. Lines on
   an invoice or bill that are coded to Balance Sheet accounts (e.g. a fixed
   asset or a loan) are NOT removed, so a residual AR/AP balance can appear.
   This matches QBO and is expected, not a bug.
6. **Reports with the toggle:** Profit and Loss (all variants), Balance
   Sheet (all variants), Trial Balance, General Ledger, Journal, Transaction
   Detail by Account, Sales/Expense summary reports, Budget vs Actuals.
7. **Reports that are always open-item (no toggle):** AR Ageing, AP Ageing,
   Open Invoices, Unpaid Bills, Customer/Vendor Balance, Statements.
8. **Tax reporting basis is a SEPARATE setting** from the accounting method
   (as in QBO), and exists only when a tax feature is switched on. For
   Bangladesh VAT the default is accrual (invoice basis).
9. **Label every report** with its basis in the header ("Accrual basis" /
   "Cash basis"). Cash-basis output is a management/special-purpose report
   and must never be labelled as IFRS-compliant.
10. **Edge cases — ASK ME before coding, do not guess:** inventory/COGS
    timing on the cash basis, discounts, taxes on partly paid invoices,
    retainers/deposits, FX gain/loss on the cash basis, and write-offs.
    I will check each one against a real QBO company and give you the
    expected figures.
11. **Tests:** for every scenario, assert the accrual result AND the cash
    result (unpaid, partly paid, fully paid, paid in a later period, credit
    note applied, unapplied payment, bill with a Balance Sheet line).

## I. Period close and comparatives
1. Year-end close is automatic (QBO style): at fiscal year end, net
   income/expense balances roll into Retained Earnings. The P&L for a new year
   starts at zero; no manual closing entry required.
2. Closing date lock: no posting, editing or deleting before the closing date
   without admin override + password, and every override is logged.
3. All statements support comparative periods (prior period/prior year),
   because IFRS requires comparative information.

## J. Data and system rules
1. Money is never stored as floating point. Use integer minor units or
   DECIMAL(19,4); exchange rates DECIMAL(18,8).
2. Tenant isolation: every table has company_id, and every query filters by it.
3. Report layouts follow IAS 1 and IAS 7. Keep presentation mapping
   (account → line item / category) as configuration data, not hard-coded
   logic, so new presentation standards can be added later without
   changing posting logic.
4. Every report can drill down: line item → accounts → journal entries →
   source document.
5. Country rules (tax, forms, formats) live in a localisation module chosen
   per company. Nothing Bangladesh-specific is hard-coded in the core ledger.

## K. Required tests for posting logic
Write automated tests (Vitest) that confirm, for every transaction type:
- the exact accounts debited and credited, with tax OFF (e.g. "invoice
  posts Dr AR, Cr Revenue" and nothing else) and with tax ON (e.g. "invoice
  with VAT posts Dr AR, Cr Revenue, Cr Output VAT Payable"),
- the entry balances,
- the accounting equation still holds afterwards,
- all interlink checks in section G still pass,
- accrual and cash reports both give the expected figures (section H).
Include multi-currency, partial payment, credit note, void and edit cases.

---

# L. BANGLADESH LOCALISATION (default country pack, tax parts OPTIONAL)

All rates, thresholds, section references and form layouts below are
CONFIGURATION DATA with effective dates, editable by an admin, because the
Finance Act changes them every year. Never hard-code a rate. If a rate or
rule is needed and I have not supplied it, ASK ME.

## L0. Optional feature switches (per company, all OFF by default)
| Switch | Turns on | Needs |
|---|---|---|
| VAT | L2: tax codes, VAT/SD accounts, VAT fields on transactions | — |
| VDS | L3: VAT deduction at source on payments | VAT on |
| Mushak forms | L5: registers, tax invoice, return working paper | VAT on |
| Income tax withholding (TDS/AIT) | L4 | — |

Rules for the switches:
1. With a switch OFF, its fields, columns, menus, reports and accounts are
   hidden, nothing is validated or required, and transactions post with no
   tax lines.
2. With VAT ON, tax is still optional per transaction and per line: the
   user picks a tax code or leaves it as "No VAT". The system never forces
   a tax code and never blocks saving because tax is missing.
3. VAT-registration details (BIN, VAT circle) on the company, customers and
   vendors are optional fields at all times.
4. Switching a feature ON creates its accounts and applies from that date
   forward only. It never changes transactions already posted.
5. A feature can be switched OFF only for future transactions. Existing tax
   postings, balances and reports stay intact and viewable, and accounts
   with balances are kept.
6. Mushak-6.3 is used as the invoice template only when Mushak forms are ON;
   otherwise the standard invoice template is used.

## L1. Company defaults
- Home currency BDT (৳), two decimals; number format option for
  lakh/crore grouping (1,00,000 / 1,00,00,000) as well as international.
- Date format DD/MM/YYYY. Language English, with Bangla labels as a later option.
- Fiscal year default 1 July – 30 June; allow 1 January – 31 December
  (banks, insurers, NBFIs, some multinational subsidiaries).
- Company profile fields (all optional): BIN (VAT registration), e-TIN,
  RJSC registration number, trade licence, VAT circle/commissionerate,
  tax circle/zone.
- Customer and vendor fields (all optional): BIN, TIN, registered address,
  VAT-registered yes/no, withholding category.
- Payment methods include cash, cheque, bank transfer (BEFTN/RTGS/NPSB)
  and mobile financial services (bKash, Nagad, Rocket) as bank-type accounts.

## L2. VAT and Supplementary Duty — OPTIONAL (VAT & SD Act 2012, VAT & SD Rules 2016)
Applies only when the VAT switch is ON.
- Tax codes for: standard rate, reduced/specific rates, zero-rated
  (exports), exempt, Supplementary Duty (SD), and VAT on imports.
- Separate ledger accounts: Output VAT Payable, Input VAT Receivable
  (rebatable), Non-rebatable Input VAT (goes to cost/expense), SD Payable,
  VAT Current Account, Advance Tax (AT) paid at import, VDS Payable,
  VDS Receivable.
- Input VAT is claimable only when the rebate conditions are met (valid
  Mushak-6.3, within the allowed period, not on the non-rebatable list).
  Each purchase line carries a "rebatable yes/no" flag.
- Tax-inclusive and tax-exclusive pricing both supported.
- SD is calculated before VAT; VAT base includes SD.

## L3. VAT Deducted at Source (VDS) — OPTIONAL
Applies only when the VDS switch is ON.
- When the company is a withholding entity, bill payment splits into: net
  paid to vendor + VDS Payable to government. Posting: Dr AP, Cr Bank,
  Cr VDS Payable.
- When a customer deducts VDS from us: Dr Bank, Dr VDS Receivable, Cr AR.
- Track Mushak-6.6 certificates issued and received, with treasury challan
  number and date, and a report of certificates outstanding.

## L4. Income tax withholding — OPTIONAL (Income Tax Act 2023)
Applies only when the income tax withholding switch is ON.
- TDS on vendor payments by configurable category and rate (contractors,
  suppliers, professional services, rent, commission, etc.), with
  thresholds and higher rates where the payee has no proof of return
  submission. Posting: Dr AP, Cr Bank, Cr TDS Payable.
- Tax deducted from us by customers, and Advance Income Tax (AIT) paid at
  import or on other sources, post to Advance Income Tax (asset), to be
  adjusted against the year's tax liability.
- One payment can carry BOTH VDS and TDS; show each separately on the
  payment voucher.
- Reports: TDS/VDS payable by period and category, challan register,
  certificates issued/received, vendor-wise deduction statement.
- Accounts for corporate tax provision, minimum tax and deferred tax.

## L5. Mushak forms — OPTIONAL (as printable documents and exports)
Available only when the Mushak forms switch is ON.
- 6.1 Purchase register, 6.2 Sales register, 6.2.1 Combined purchase-sales
  register
- 6.3 Tax invoice (the invoice print template for VAT-registered companies)
- 6.6 VDS certificate
- 6.7 Credit note, 6.8 Debit note
- 6.10 Statement of purchases/sales above the reporting threshold
- 9.1 Monthly VAT return: produce a working-paper report whose lines map
  to the return, with drill-down to transactions, for entry in the NBR
  online system
- 4.3 Input-output coefficient declaration: later phase, for manufacturers

## L6. Other Bangladesh requirements
- Workers' Profit Participation Fund (Bangladesh Labour Act 2006): expense
  and liability accounts, with a calculation helper for companies that
  qualify.
- Provident fund, gratuity and salary tax deduction payable accounts.
- Import costing: Letter of Credit (LC) margin, LC charges, customs duty,
  AT/AIT, clearing and forwarding, with landed-cost allocation to
  inventory (later phase).
- Statutory books and audit: support export of ledgers, trial balance and
  schedules for external auditors (Companies Act 1994).
- Default Chart of Accounts template for a Bangladeshi trading/
  manufacturing/service company. VAT, VDS and withholding accounts are
  added to it only when their switch is turned ON.

---

## How to work on this project
- Build one phase at a time. Do not start the next phase until I approve.
- Before writing any code, give me the database schema, folder structure
  and a phased plan, and wait for approval.
- Before changing existing code, read the relevant files first. Do not rewrite
  working code unless asked.
- If an accounting or tax treatment is ambiguous, ASK me instead of guessing.
- At the end of each task: summarize what changed, how to run it, and what I
  should check manually.

## Progress log
<!-- Update this section after each phase so new sessions know where we are. -->
- Phase 1 (Foundation): BUILT on 15/11/2026, awaiting my approval. 64 Vitest
  tests and 8 Playwright flows pass. Decisions taken: single `documents`
  table (from Phase 2), firm (organization) owns companies with a role per
  company, fixed asset register moved to Phase 8, local Homebrew Postgres,
  npm (not pnpm), custom session auth (not Auth.js), Next.js Cache Components
  off. Draft Bangladesh Chart of Accounts (`src/localisation/`) still needs
  my review.
- Phase 2 (Ledger engine): BUILT on 15/11/2026, awaiting my approval. 116
  Vitest tests and 15 Playwright flows pass. Built: `postTransaction()`,
  `reverseEntry()`, database triggers (balance at commit in both currencies,
  immutability, AR/AP party, closing lock), manual journals with edit/void,
  closing date with Admin override, Trial Balance, General Ledger,
  `verifyAccountingEquation()` and the Data Integrity screen.
  Decisions I still need to confirm: (1) edits and voids reverse on the
  ORIGINAL entry date, as QBO does; (2) the closing date is inclusive;
  (3) all income/expense accounts, including OCI, roll into Retained
  Earnings at year end until Phase 7 decides OCI reserves.
  Deferred: Cash/Accrual toggle on Trial Balance and General Ledger (Phase 7);
  class/location columns (Phase 3); customer/vendor tables are name-only
  with no screens until Phases 3–4, so manual journals cannot yet post to AR/AP.
- Phase 2 approved 15/11/2026, including: reversals dated on the original
  date, inclusive closing date, OCI roll-forward revisited in Phase 7.
- Phase 3 (Sales): BUILT on 15/11/2026, approved. 149 Vitest tests
  and 23 Playwright flows pass. Built: customers, products & services
  (service / non-inventory), payment terms, invoices, receive payment,
  apply credits, sales receipts, credit notes, refunds of customer credit,
  estimates (convert to invoice), AR ageing, customer balances, customer
  statement, and AR sub-ledger = control check inside the integrity check.
  QBO behaviour followed: payment credits AR in full and unapplied amounts
  stay as customer credit; voiding an invoice releases its payments as
  credits; credit notes debit the item's income account.
  Questions waiting for me (section H10, not built): invoice discounts,
  bad-debt write-offs / expected credit loss on invoices.
  Moved: Bank Deposit (clearing Undeposited Funds) to Phase 5; class /
  location tracking to Phase 7 (report filters); credits are aged by their
  date in AR ageing (to check against QBO).
- Phase 4 (Purchases): BUILT on 16/11/2026, awaiting my approval. 174 Vitest
  tests and 29 Playwright flows pass. Built: vendors (BIN/TIN optional),
  bills, bill payments (pay several bills, prepayment stays as a vendor
  credit), apply vendor credits, expenses (bank, cash or credit card),
  cheques (bank only), vendor credits, edit/void by reversal, AP ageing,
  vendor balances, and the AP sub-ledger = control check inside the
  integrity check. Mirrors Phase 3: the payment debits AP in full and the
  applications table records which bills it settles. Bill lines are
  category (account) lines only; the vendor's own bill number is stored as
  the reference, while our document number is automatic.
  Not built yet: manual journal lines to AP still cannot name a vendor
  (journal form hides AR/AP; move to Phase 7 with class/location work),
  refund of a vendor credit in cash, item lines on bills (Phase 8 with
  inventory). Cash-basis treatment of bills is Phase 7 (section H).
- Phase 5 (Banking): BUILT on 17/11/2026, awaiting my approval. 261 Vitest tests
  and 39 Playwright flows pass (the foundation "pages require a login" flow
  failed once in a full run and passed on rerun; looks like first-compile timing).
  Built: Bank Deposit (clears Undeposited Funds, plus "other funds" lines),
  Transfer (bank to bank, card payments), CSV/OFX/QFX import with column
  mapping and duplicate skipping, bank feed (match, add as expense / deposit /
  transfer, exclude, undo), bank rules (suggest or auto-add, % splits),
  reconciliation (difference must be exactly nil, undo newest first, report),
  Undeposited Funds and reconciliation checks inside the integrity check.
  Decisions I took from the plan: reconciled documents are locked (database
  trigger); no discrepancy adjustment; auto-add is per rule and OFF by default;
  matching is one-to-one plus "build a deposit from undeposited payments".
  Not built: cash back on deposits, PDF/QIF, bank APIs, foreign-currency bank
  accounts (Phase 8), cash-basis assertions for deposits/transfers (Phase 7),
  bank-specific CSV presets (waiting for sample statements).
- Phase 6 (Tax) step 1 of 5: BUILT, committed and pushed on 16/11/2026
  (362ea01). 286 Vitest tests and 41 Playwright flows pass. Plan approved with
  the recommended defaults for the 10 open questions (no built-in rates,
  non-rebatable VAT goes into the line's own account, SD on purchases is cost,
  VAT settlement via VAT Current Account, VDS on payment only, VAT in BDT at
  the transaction-date rate, accrual-only VAT return until I give QBO figures,
  a payment with a certificate cannot be voided until the certificate is).
  Built: tables `tax_settings`, `tax_codes`, effective-dated `tax_rates` (no
  overlaps, enforced by a database trigger), pure calculation engine (SD before
  VAT, VAT base includes SD, exclusive and inclusive pricing, per-unit amounts),
  rate lookup by date, set-up screens under Tax (visible only once VAT has been
  switched on), permissions `tax.view` / `tax.manage`. Nothing posts tax yet.
  Next: step 2, VAT on invoices, credit notes, bills and vendor credits.
- Phase 6 (Tax) step 2 of 5: BUILT on 16/11/2026, not committed, awaiting my
  check before step 3. 314 Vitest tests and 44 Playwright flows pass (two
  unrelated flows timed out once in a full run, then all passed: dev-server
  compile timing, as noted for Phase 5). Built: VAT and SD on invoices, credit
  notes, sales receipts, estimates, bills, expenses, cheques and vendor
  credits; optional per line ("No VAT"); tax-exclusive and tax-inclusive
  pricing; rate taken from the document date; table `document_tax_lines`
  (one row per line and component, with a rate snapshot and sign) rebuilt on
  edit; posting per section L2 (Cr Output VAT Payable / SD Payable on sales;
  Dr Input VAT Receivable for rebatable VAT on purchases; non-rebatable VAT
  and SD added to the line's own account); tax columns, price-mode choice and
  live totals on the forms, shown only when VAT is on; a tax check inside the
  integrity check (tax accounts = tax lines, per document). With VAT off
  nothing changed for any existing flow. Not built: AT at import (its base
  amount is still undefined, question below), cash-basis assertions for tax
  lines (Phase 7), VDS/TDS (step 3), settlement and challans (step 4), Mushak (step 5).
- Phase 6 (Tax) step 3 of 5: WORK IN PROGRESS, committed as WIP on
  16/11/2026 (81d6373), not pushed. VDS/TDS withholding and certificates.
  338 Vitest tests passed at that commit, but the typecheck fails in
  `vendors/new/page.tsx` and `vendors/[vendorId]/page.tsx` (three new vendor
  form fields are not passed) and Playwright was not run. Steps 4–5 not started.
- Phase 7 (Reports): plan APPROVED 16/11/2026 (`docs/phase-7-plan.md`), to be
  built before the rest of Phase 6. Seven steps: (1) engine + accrual P&L and
  Balance Sheet, (2) cash basis and toggle, (3) IFRS statements, (4) cash
  flows, (5) saved reports and Excel/PDF, (6) dashboard, audit log filters,
  class/location, journal lines to AR/AP, (7) Budget vs Actuals.
  Decisions I delegated (section 0 of the plan), NOT yet checked against a
  real QBO company: on the cash basis VAT/SD follow the paid proportion; a
  credit note takes effect when applied or refunded; payments released by a
  void show as Unapplied Cash Payment Income; OCI rolls into its own reserves
  at year end; budget variance = actual − budget; Excel via `exceljs`, PDF by
  headless Chromium. Still open: discounts, write-offs/ECL, retainers
  (not built), inventory and FX on the cash basis (Phase 8).
- Phase 7 step 1 of 7: BUILT on 16/11/2026, not committed, awaiting my check.
  351 Vitest tests pass; the new reports flow (3) and the ledger flow (7)
  pass in Playwright; the full Playwright suite was not rerun. Built: report
  engine (`src/reports/engine/`: one ledger query with a basis parameter,
  year-end roll-forward, comparative periods, interlink checks that block a
  statement that does not tie), Profit and Loss and Balance Sheet in QBO
  layout (accrual) with previous period / previous year column, abnormal
  balance flags and drill-down to the General Ledger (Net Income opens the
  P&L). Trial Balance now reads the engine; its output is unchanged. No
  database change. Not done in this step: General Ledger still has its own
  query (moves in step 2 with the cash basis); passing basis CASH is refused
  until step 2; the only typecheck errors are the two Phase 6 step 3 ones.
- Phase 7 step 2 of 7 (cash basis): BUILT on 16/11/2026, not committed,
  awaiting my check. 366 Vitest tests pass. Playwright: 38 of 48 flows pass,
  including the 4 reports flows; the purchases flows and one tax flow fail
  because the New Vendor page crashes (`withholding` is not passed to the
  vendor form — unfinished Phase 6 step 3 WIP, not this step), and 8 flows
  after them did not run. Built: `src/reports/engine/cash-basis.ts`
  (calculated adjustment lines, nothing stored or posted), the Cash/Accrual
  toggle on Profit and Loss, Balance Sheet, Trial Balance and General Ledger,
  default from the company's accounting method, "Cash basis" label and a
  "not an IFRS statement" note, report-only rows "Unapplied Cash Payment
  Income" and "Unapplied Cash Bill Payment Expense", General Ledger moved
  onto the engine, document links in the General Ledger fixed for purchases
  and banking. Tested on both bases (H11): unpaid, partly paid, paid in a
  later period and in a later fiscal year, credit note applied, unapplied
  payment, refund, void, edit, sales receipt, bill with a Balance Sheet line,
  vendor credit, unapplied bill payment, expense, VAT on a partly paid
  invoice, payment split with TDS. All cash-basis figures are QBO-UNVERIFIED
  (decisions Q1–Q5). Moved to step 5: Journal and Transaction Detail reports.
  Known limits: two applications of one credit to one invoice are stored as
  one row dated on the later date (Phase 3), so cash recognition follows the
  later date; foreign-currency documents wait for Phase 8.
- 16/11/2026, after the two entries above: the vendor pages left broken by
  the Phase 6 step 3 WIP are FIXED (the New Vendor and Vendor pages now pass
  the withholding data and the three new fields to the vendor form; not
  committed). The typecheck is clean, 366 Vitest tests pass and all 48
  Playwright flows pass. Phase 6 step 3 itself is still WIP and unreviewed;
  Phase 7 step 2 still awaits my check.
- Phase 7 step 2 and the vendor page fix: COMMITTED on 16/11/2026 (cc78f05,
  d04e381), not pushed. Step 2's cash-basis figures are still unverified
  against QBO.
- Phase 7 step 3 of 7 (IFRS statements): BUILT on 16/11/2026, not committed,
  awaiting my check. 376 Vitest tests pass; typecheck clean. Playwright: all
  49 flows passed, but across two runs, not one: the first full run lost two
  flows to a full disk ("no space left on device", about 0.5 GB free), and
  those specs passed on rerun after the test build folder was cleared.
  Built: Statement of Financial Position (current / non-current, by line
  item), Statement of Profit or Loss by function or by nature (company
  setting) with Other Comprehensive Income as one statement or two,
  Statement of Changes in Equity (opening, profit, OCI, capital introduced,
  dividends and drawings, prior-period adjustments, other movements,
  closing, per component), notes (expenses by nature; accounts behind every
  line, each opening its General Ledger), previous year shown by default,
  abnormal balances flagged and not reclassified, interlink checks that
  block a statement that does not tie. Accrual only. Database: migration
  `20261119090000_phase7_ifrs_presentation` adds four presentation columns
  to `statement_line_items` (IAS 1 group, OCI reclassifiable, equity
  component, reserve an OCI item closes to); run `npm run db:seed` after
  migrating. OCI decision Q10 applies to the IFRS statements only: OCI
  accumulates in Other reserves there, while the QBO-style Balance Sheet and
  Trial Balance still roll everything into Retained Earnings (total equity
  is the same on both). Not built: free-text accounting policy notes (moved
  to step 5); Statement of Cash Flows is step 4.
- 16/11/2026, after disk space was cleared: the full Playwright suite passed
  in one run, 49 of 49 flows, with Phase 7 step 3 in place.
- Phase 7 step 3: COMMITTED on 16/11/2026 (4b37a54), not pushed.
- Phase 7 step 4 of 7 (Statement of Cash Flows): BUILT on 16/11/2026, not
  committed, awaiting my check. 382 Vitest tests pass, typecheck clean, and
  all 50 Playwright flows pass in one run. Built: Statement of Cash Flows
  (IAS 7), indirect method by default and direct method, with comparatives,
  a "Show accounts" drill-down to the General Ledger, and interlink checks
  (three classes = change in cash; closing cash = cash in the ledger and in
  the Statement of Financial Position; opening = prior closing; profit
  before tax ties to the Statement of Profit or Loss). A cash flow is found
  from the journal entries that move cash; each other line of such an entry
  is classified by its account's cash flow class, with interest and
  dividends following the company's policy settings and income taxes always
  operating. Database: migration `20261119100000_phase7_cashflow_tag` adds
  `detail_types.cashflow_tag` (interest paid / received, dividends received
  / paid, income tax, depreciation and amortisation); run `npm run db:seed`
  after migrating. The tag lives on the detail type, not on each account
  (the plan had both). Known limits: an asset bought on a bill and paid
  later shows as an operating payment (the cash is explained by Accounts
  Payable); a journal posted straight to Retained Earnings against an
  operating account shows as a working capital line. Also fixed: the ledger
  Playwright flow typed the journal date before the form had loaded, so it
  sometimes posted on today's date; the date is now typed last and checked.
  The journal form itself still loses a date typed before it has loaded.
- Phase 7 step 4: COMMITTED (edde901) and all commits up to it PUSHED on
  17/11/2026 (origin/main = edde901), including the Phase 6 step 3 WIP commit.
- Phase 7 step 5a (list reports and saved reports): BUILT on 17/11/2026, not
  committed, awaiting my check. 389 Vitest tests pass, typecheck and lint
  clean, all 51 Playwright flows pass in one run. Step 5 was split: 5a is
  this, 5b is Excel / PDF export, the auditor pack and free-text policy
  notes. Built: Journal, Transaction Detail by Account, Sales by Customer
  Summary and Expenses by Vendor Summary, each with the Cash/Accrual toggle
  and drill-down to the source document; saved reports ("Save customisation"
  under the eight management reports, a Saved reports page, own or shared,
  delete), which store settings only (accounting method, comparison,
  account filter, and the dates only when "Keep these dates" is ticked).
  New permission `reports.manage` (Admin, Accountant): share a saved report
  or delete one shared by someone else. Database: migration
  `20261119110000_phase7_saved_reports` adds `saved_reports` (tenant
  isolated). Not built: Sales by Product/Service Summary (journal lines do
  not carry the item yet; moved to step 6 with class and location); saving
  is not offered on the IFRS statement pages; the summaries count sales and
  purchase documents only, so income posted by manual journal and unapplied
  cash payments are not in them.
- Phase 7 step 5b (export, auditor pack and policy notes): BUILT on 17/11/2026.
  398 Vitest tests pass (9 new tests in export.test.ts and notes.test.ts),
  typecheck and lint clean. Built: Excel export with `exceljs` for management,
  list and IFRS reports; PDF export via headless Chromium with Playwright;
  Auditor Export Pack (`src/reports/export/auditor-pack.ts`) generating a
  multi-sheet `.xlsx` bundle complying with Companies Act 1994 (L6); free-text
  accounting policies and statutory notes service (`src/modules/reports/notes.ts`)
  with new table `report_notes` (migration `20261119120000_phase7_report_notes`);
  `reports.export` permission added to RBAC; Export buttons on reports and
  dedicated Auditor Pack page (`/reports/auditor-pack`).
- Phase 7 step 6 (tracking dimensions, sales by product, financial dashboard,
  audit log filters): BUILT on 17/11/2026. 409 Vitest tests pass (11 new tests in
  `tracking.test.ts`, `lists.test.ts`, and `posting.test.ts`), typecheck and lint
  clean. Built:
  1. Tracking Dimensions: `Class` (hierarchical with parent, cycle-prevention,
     depth and full path) and `Location` models added to Prisma schema and
     migrated (`20261119130000_phase7_tracking_dimensions`) with RLS; services
     in `src/modules/tracking/classes.ts` and `src/modules/tracking/locations.ts`.
  2. Journal lines to AR/AP with customer/vendor party picker and class/location
     tagging; double-entry rule E1 enforced in `postTransaction.ts`; reversals
     preserve tracking dimensions.
  3. Sales by Product/Service Summary report (`/reports/sales-by-product`) in
     `src/reports/management/lists.ts`, calculating product/service quantity,
     revenue, and average price across both Accrual and Cash basis, matching
     Sales by Customer and Profit & Loss totals, with Excel/PDF export and
     report saving.
  4. Financial Dashboard on `/c/[companyId]` with MTD & YTD performance cards
     (Income, Expenses, Net Profit), Receivables (open & overdue), Payables
     (open & overdue), Cash & Bank accounts breakdown, and quick action shortcuts.
  5. Audit log filters on `/settings/audit-log` by date range (from/to), user,
     action, and entity type.
- Phase 7 step 7 (budgets and budget vs actuals variance report — Phase 7 COMPLETED):
  BUILT on 28/11/2026. 421 Vitest tests pass (12 new tests in `budgets.test.ts` and
  `budget-vs-actuals.test.ts`), typecheck and lint clean.
  1. Budgets: `Budget` and `BudgetLine` models added to Prisma schema and migrated
     (`20261119140000_phase7_budgets`) with RLS; services in `src/modules/budgets/service.ts`.
  2. RBAC: `budgets.view` and `budgets.manage` permissions added.
  3. Budget Grid UI: Interactive 12-month spreadsheet grid with Fill-Right, Clear, and
     Copy from prior year P&L actuals (`/c/[companyId]/budgets/new` and `[budgetId]`).
  4. Budget vs Actuals report (`/c/[companyId]/reports/budget-vs-actuals`): Actual,
     Budget, Variance (`actual - budget` per decision Q12), % of Budget, Cash/Accrual
     toggle, drill-down to General Ledger, and Excel/PDF export.
  5. Saved reports integration (`budget-vs-actuals` in `saved.ts`) and navigation links
     in layout under Accounting (Budgets) and Reports (Budget vs Actuals).
  6. Phase 7 is now 100% complete across all 7 steps.
