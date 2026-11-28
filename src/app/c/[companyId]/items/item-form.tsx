"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { itemAction, itemActiveAction } from "../sales/actions";

export function ItemForm({
  companyId, itemId, initial, incomeAccounts, assetAccounts, cogsAccounts, isActive,
}: {
  companyId: string; itemId: string | null;
  initial: {
    type: string;
    name: string;
    sku: string;
    description: string;
    salesPrice: string;
    incomeAccountId: string;
    costingMethod?: string;
    purchaseCost?: string;
    reorderPoint?: string;
    unit?: string;
    assetAccountId?: string;
    cogsAccountId?: string;
  };
  incomeAccounts: { id: string; label: string }[];
  assetAccounts?: { id: string; label: string }[];
  cogsAccounts?: { id: string; label: string }[];
  isActive: boolean;
}) {
  const [state, action] = useActionState(itemAction.bind(null, companyId, itemId), {});
  const [activeState, activeAction] = useActionState(itemActiveAction.bind(null, companyId, itemId ?? "", !isActive), {});
  return (
    <div className="grid max-w-3xl gap-3">
      <ActionForm action={action} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><FormMessage state={state} /></div>
        <Field label="Type" htmlFor="type" hint="Tracked inventory items move inventory perpetual balances and calculate COGS.">
          <NativeSelect id="type" name="type" defaultValue={initial.type}>
            <option value="SERVICE">Service</option>
            <option value="NON_INVENTORY">Non-inventory product</option>
            <option value="INVENTORY">Inventory (Tracked stock)</option>
          </NativeSelect>
        </Field>
        <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={initial.name} required maxLength={160} /></Field>
        <Field label="SKU" htmlFor="sku"><Input id="sku" name="sku" defaultValue={initial.sku} maxLength={60} /></Field>
        <Field label="Unit of Measure" htmlFor="unit" hint="e.g. pcs, kg, bag, box">
          <Input id="unit" name="unit" defaultValue={initial.unit ?? ""} maxLength={20} />
        </Field>
        <Field label="Sales price / rate" htmlFor="salesPrice" hint="Default selling rate; can be changed on each transaction.">
          <Input id="salesPrice" name="salesPrice" inputMode="decimal" defaultValue={initial.salesPrice} />
        </Field>
        <Field label="Purchase cost" htmlFor="purchaseCost" hint="Default purchase cost per unit.">
          <Input id="purchaseCost" name="purchaseCost" inputMode="decimal" defaultValue={initial.purchaseCost ?? ""} />
        </Field>
        <Field label="Costing Method (IAS 2)" htmlFor="costingMethod">
          <NativeSelect id="costingMethod" name="costingMethod" defaultValue={initial.costingMethod ?? "WEIGHTED_AVERAGE"}>
            <option value="WEIGHTED_AVERAGE">Moving Weighted Average (Default)</option>
            <option value="FIFO">First-In, First-Out (FIFO)</option>
          </NativeSelect>
        </Field>
        <Field label="Reorder Point" htmlFor="reorderPoint" hint="Triggers low-stock alert when stock falls to or below this level.">
          <Input id="reorderPoint" name="reorderPoint" inputMode="decimal" defaultValue={initial.reorderPoint ?? ""} />
        </Field>
        <Field label="Description on sales forms" htmlFor="description" className="sm:col-span-2">
          <Input id="description" name="description" defaultValue={initial.description} maxLength={1000} />
        </Field>
        <Field label="Income account" htmlFor="incomeAccountId" className="sm:col-span-2">
          <NativeSelect id="incomeAccountId" name="incomeAccountId" defaultValue={initial.incomeAccountId} required>
            {incomeAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </NativeSelect>
        </Field>
        {assetAccounts && assetAccounts.length > 0 ? (
          <Field label="Inventory Asset account" htmlFor="assetAccountId" hint="Account debited on purchase and credited on sale (default 1300 Inventory).">
            <NativeSelect id="assetAccountId" name="assetAccountId" defaultValue={initial.assetAccountId ?? ""}>
              <option value="">Default (1300 Inventory)</option>
              {assetAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          </Field>
        ) : null}
        {cogsAccounts && cogsAccounts.length > 0 ? (
          <Field label="Cost of Goods Sold account" htmlFor="cogsAccountId" hint="Account debited on sale (default 5000 COGS).">
            <NativeSelect id="cogsAccountId" name="cogsAccountId" defaultValue={initial.cogsAccountId ?? ""}>
              <option value="">Default (5000 Cost of Goods Sold)</option>
              {cogsAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          </Field>
        ) : null}
        <div className="flex gap-2 sm:col-span-2">
          <SubmitButton>{itemId ? "Save item" : "Create item"}</SubmitButton>
          <Link href={`/c/${companyId}/items`} className={buttonVariants({ variant: "outline" })}>Cancel</Link>
        </div>
      </ActionForm>
      {itemId ? (
        <ActionForm action={activeAction} className="flex items-center gap-2">
          <FormMessage state={activeState} />
          <SubmitButton variant="ghost" size="sm">{isActive ? "Make item inactive" : "Make item active"}</SubmitButton>
        </ActionForm>
      ) : null}
    </div>
  );
}
