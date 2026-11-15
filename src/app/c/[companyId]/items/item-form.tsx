"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { itemAction, itemActiveAction } from "../sales/actions";

export function ItemForm({
  companyId, itemId, initial, incomeAccounts, isActive,
}: {
  companyId: string; itemId: string | null;
  initial: { type: string; name: string; sku: string; description: string; salesPrice: string; incomeAccountId: string };
  incomeAccounts: { id: string; label: string }[]; isActive: boolean;
}) {
  const [state, action] = useActionState(itemAction.bind(null, companyId, itemId), {});
  const [activeState, activeAction] = useActionState(itemActiveAction.bind(null, companyId, itemId ?? "", !isActive), {});
  return (
    <div className="grid max-w-3xl gap-3">
      <ActionForm action={action} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><FormMessage state={state} /></div>
        <Field label="Type" htmlFor="type" hint="Inventory items (with stock and cost of sales) arrive in Phase 8.">
          <NativeSelect id="type" name="type" defaultValue={initial.type}>
            <option value="SERVICE">Service</option>
            <option value="NON_INVENTORY">Non-inventory product</option>
          </NativeSelect>
        </Field>
        <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={initial.name} required maxLength={160} /></Field>
        <Field label="SKU" htmlFor="sku"><Input id="sku" name="sku" defaultValue={initial.sku} maxLength={60} /></Field>
        <Field label="Sales price / rate" htmlFor="salesPrice" hint="Default rate; can be changed on each transaction.">
          <Input id="salesPrice" name="salesPrice" inputMode="decimal" defaultValue={initial.salesPrice} />
        </Field>
        <Field label="Description on sales forms" htmlFor="description" className="sm:col-span-2">
          <Input id="description" name="description" defaultValue={initial.description} maxLength={1000} />
        </Field>
        <Field label="Income account" htmlFor="incomeAccountId" className="sm:col-span-2">
          <NativeSelect id="incomeAccountId" name="incomeAccountId" defaultValue={initial.incomeAccountId} required>
            {incomeAccounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </NativeSelect>
        </Field>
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
