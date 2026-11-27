"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FormState } from "@/lib/form-state";
import type { NumberFormat } from "@/lib/format";
import { saveBudgetAction, deleteBudgetAction } from "./actions";
import { BudgetGrid, type AccountOption, type InitialLine } from "./budget-grid";

export interface BudgetEditorProps {
  companyId: string;
  budgetId: string | null;
  initial: {
    name: string;
    fiscalYear: number;
    classId: string | null;
    locationId: string | null;
    lines: InitialLine[];
  };
  accounts: AccountOption[];
  classes: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  startMonth: number;
  numberFormat: NumberFormat;
  currency: string;
  canEdit: boolean;
}

function getMonthLabel(fiscalYear: number, startMonth: number, monthOffset: number): string {
  const idx = startMonth - 1 + (monthOffset - 1);
  const year = fiscalYear + Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  const date = new Date(Date.UTC(year, month - 1, 1));
  const monthName = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  return `${monthName} ${year}`;
}

export function BudgetEditor({
  companyId,
  budgetId,
  initial,
  accounts,
  classes,
  locations,
  startMonth,
  numberFormat,
  currency,
  canEdit,
}: BudgetEditorProps) {
  const [saveState, setSaveState] = useState<FormState>({});
  const [deleteState, setDeleteState] = useState<FormState>({});
  const [fiscalYear, setFiscalYear] = useState<number>(initial.fiscalYear);
  const [selectedClass, setSelectedClass] = useState<string>(initial.classId ?? "");
  const [selectedLocation, setSelectedLocation] = useState<string>(initial.locationId ?? "");

  const monthLabels = Array.from({ length: 12 }, (_, i) =>
    getMonthLabel(fiscalYear, startMonth, i + 1),
  );

  const saveAction = async (form: FormData) => {
    const res = await saveBudgetAction(companyId, budgetId, {}, form);
    if (res) setSaveState(res);
  };

  const deleteAction = async (form: FormData) => {
    if (!budgetId) return;
    if (!confirm(`Are you sure you want to delete this budget? This action cannot be undone.`)) {
      return;
    }
    const res = await deleteBudgetAction(companyId, budgetId, {}, form);
    if (res) setDeleteState(res);
  };

  return (
    <div className="grid gap-6">
      <ActionForm action={saveAction} className="grid gap-6">
        <FormMessage state={saveState} />

        <div className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Budget name" htmlFor="name" hint="e.g. FY2026 Operating Budget">
            <Input
              id="name"
              name="name"
              defaultValue={initial.name}
              required
              disabled={!canEdit}
              placeholder="e.g. FY2026 Operating Plan"
            />
          </Field>

          <Field label="Fiscal Year" htmlFor="fiscalYear" hint="Starting fiscal year">
            <Input
              id="fiscalYear"
              name="fiscalYear"
              type="number"
              min={1900}
              max={2100}
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value) || initial.fiscalYear)}
              required
              disabled={!canEdit}
            />
          </Field>

          <Field label="Tracking Class (Optional)" htmlFor="classId" hint="Filter to specific division/class">
            <NativeSelect
              id="classId"
              name="classId"
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              disabled={!canEdit}
            >
              <option value="">None (Entire company)</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </Field>

          <Field label="Location (Optional)" htmlFor="locationId" hint="Filter to specific branch/location">
            <NativeSelect
              id="locationId"
              name="locationId"
              value={selectedLocation}
              onChange={(e) => setSelectedLocation(e.target.value)}
              disabled={!canEdit}
            >
              <option value="">None (Entire company)</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>

        {/* 12-Month Spreadsheet Grid */}
        <BudgetGrid
          companyId={companyId}
          accounts={accounts}
          initialLines={initial.lines}
          fiscalYear={fiscalYear}
          monthLabels={monthLabels}
          numberFormat={numberFormat}
          currency={currency}
          canEdit={canEdit}
          classId={selectedClass || null}
          locationId={selectedLocation || null}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex items-center gap-2">
            {canEdit && <SubmitButton>{budgetId ? "Save changes" : "Create budget"}</SubmitButton>}
            <Link
              href={`/c/${companyId}/budgets`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Back to budgets
            </Link>
            {budgetId && (
              <Link
                href={`/c/${companyId}/reports/budget-vs-actuals?budgetId=${budgetId}`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                View in Budget vs Actuals
              </Link>
            )}
          </div>
        </div>
      </ActionForm>

      {/* Delete budget form */}
      {budgetId && canEdit && (
        <div className="border-t pt-4">
          <ActionForm action={deleteAction} className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-destructive">Danger zone</p>
              <p className="text-xs text-muted-foreground">
                Permanently delete this budget and all monthly targets. Actual ledger accounts and journals are unaffected.
              </p>
            </div>
            <FormMessage state={deleteState} />
            <Button type="submit" variant="destructive" size="sm">
              Delete budget
            </Button>
          </ActionForm>
        </div>
      )}
    </div>
  );
}
