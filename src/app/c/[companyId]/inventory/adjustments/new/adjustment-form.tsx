"use client";

import Link from "next/link";
import { useState, useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { stockAdjustmentAction } from "../../actions";

interface ItemOption {
  id: string;
  name: string;
  sku: string | null;
  unit: string | null;
  quantityOnHand: string;
  totalValue: string;
}

export function AdjustmentForm({
  companyId,
  items,
  preselectedItemId,
  today,
}: {
  companyId: string;
  items: ItemOption[];
  preselectedItemId?: string;
  today: string;
}) {
  const [state, action] = useActionState(stockAdjustmentAction.bind(null, companyId), {});
  const [selectedItemId, setSelectedItemId] = useState<string>(preselectedItemId || (items[0]?.id ?? ""));
  const [mode, setMode] = useState<"COUNT" | "NRV">("COUNT");

  const selectedItem = items.find((i) => i.id === selectedItemId);

  return (
    <div className="grid max-w-2xl gap-4">
      <ActionForm action={action} className="grid gap-4">
        <FormMessage state={state} />

        <Field label="Adjustment Mode" htmlFor="mode">
          <NativeSelect
            id="mode"
            name="mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as "COUNT" | "NRV")}
          >
            <option value="COUNT">Physical Count Recount (Discrepancy / Shrinkage)</option>
            <option value="NRV">IAS 2 Net Realisable Value (NRV) Write-Down</option>
          </NativeSelect>
        </Field>

        <Field label="Inventory Item" htmlFor="itemId">
          <NativeSelect
            id="itemId"
            name="itemId"
            value={selectedItemId}
            onChange={(e) => setSelectedItemId(e.target.value)}
            required
          >
            {items.map((it) => (
              <option key={it.id} value={it.id}>
                {it.name} {it.sku ? `(${it.sku})` : ""} – On hand: {it.quantityOnHand} {it.unit || "units"} (Carrying Val: {it.totalValue})
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field label="Adjustment Date" htmlFor="date">
          <Input id="date" name="date" type="date" defaultValue={today} required />
        </Field>

        {mode === "COUNT" ? (
          <Field
            label="Actual Physical Counted Quantity"
            htmlFor="physicalCount"
            hint={selectedItem ? `Current book on-hand: ${selectedItem.quantityOnHand} ${selectedItem.unit || "units"}. Discrepancy will be automatically calculated.` : undefined}
          >
            <Input
              id="physicalCount"
              name="physicalCount"
              type="number"
              step="any"
              placeholder="e.g. 95"
              required
            />
          </Field>
        ) : (
          <Field
            label="Carrying Value Write-down Amount"
            htmlFor="writeDownAmount"
            hint={selectedItem ? `Current total carrying value: ${selectedItem.totalValue}. Write-down amount will be debited to 5200 Inventory Write-down without altering stock quantity.` : undefined}
          >
            <Input
              id="writeDownAmount"
              name="writeDownAmount"
              type="number"
              step="any"
              placeholder="e.g. 500"
              required
            />
          </Field>
        )}

        <Field label="Reason / Justification" htmlFor="reason" hint="Explain physical recount discrepancy or IAS 2 lower-of-cost-and-NRV evaluation.">
          <Input
            id="reason"
            name="reason"
            placeholder="e.g. Warehouse damaged boxes recount, or market value drop"
            maxLength={500}
          />
        </Field>

        <div className="flex gap-2">
          <SubmitButton>Post Adjustment Entry</SubmitButton>
          <Link href={`/c/${companyId}/inventory`} className={buttonVariants({ variant: "outline" })}>
            Cancel
          </Link>
        </div>
      </ActionForm>
    </div>
  );
}
