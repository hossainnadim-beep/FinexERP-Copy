"use client";

import { useActionState, useState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { Input } from "@/components/ui/input";
import { fiscalYearLabel } from "@/lib/format";
import { createCompanyAction } from "./actions";

export interface PackOption {
  code: string;
  name: string;
  homeCurrency: string;
  fiscalYearStartMonth: number;
}

export function NewCompanyForm({ packs }: { packs: PackOption[] }) {
  const [state, action] = useActionState(createCompanyAction, {});
  const [packCode, setPackCode] = useState(packs[0].code);
  const pack = packs.find((p) => p.code === packCode)!;
  const [month, setMonth] = useState(String(pack.fiscalYearStartMonth));
  const [currency, setCurrency] = useState(pack.homeCurrency);

  return (
    <ActionForm action={action} className="grid gap-4">
      <FormMessage state={state} />
      <Field label="Company name" htmlFor="name">
        <Input id="name" name="name" required />
      </Field>
      <Field label="Country" htmlFor="countryPack" hint="Sets the default Chart of Accounts, currency and formats.">
        <NativeSelect
          id="countryPack"
          name="countryPack"
          value={packCode}
          onChange={(e) => {
            const next = packs.find((p) => p.code === e.target.value)!;
            setPackCode(next.code);
            setMonth(String(next.fiscalYearStartMonth));
            setCurrency(next.homeCurrency);
          }}
        >
          {packs.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Fiscal year" htmlFor="fiscalYearStartMonth">
          <NativeSelect id="fiscalYearStartMonth" name="fiscalYearStartMonth" value={month} onChange={(e) => setMonth(e.target.value)}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {fiscalYearLabel(m)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Home currency" htmlFor="homeCurrency" hint="Cannot be changed later.">
          <Input id="homeCurrency" name="homeCurrency" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} required />
        </Field>
      </div>
      <SubmitButton>Create company</SubmitButton>
    </ActionForm>
  );
}
