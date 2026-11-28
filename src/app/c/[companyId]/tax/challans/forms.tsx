"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ActionForm, Field, FormMessage, NativeSelect, SubmitButton } from "@/components/form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BANGLADESH_ECONOMIC_CODES } from "@/modules/tax/challans/service";
import {
  saveChallanAction,
  voidChallanAction,
  linkCertificatesAction,
  unlinkCertificateAction,
} from "./actions";

interface ChallanFormProps {
  companyId: string;
  challanId?: string | null;
  initial?: {
    challanNo: string;
    challanDate: string;
    bankName: string;
    branchName: string;
    district: string;
    economicCode: string;
    taxType: "VAT" | "VDS" | "TDS" | "SD";
    taxPeriod: string;
    amount: string;
    description: string;
  };
}

export function ChallanForm({ companyId, challanId = null, initial }: ChallanFormProps) {
  const [state, action] = useActionState(saveChallanAction.bind(null, companyId, challanId), {});
  const [taxType, setTaxType] = useState<string>(initial?.taxType || "VAT");
  const [economicCode, setEconomicCode] = useState<string>(initial?.economicCode || "1/1133/0010/0311");

  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);

  const handlePresetChange = (code: string) => {
    setEconomicCode(code);
    if (code.includes("1141")) {
      setTaxType("TDS");
    } else if (code.includes("0312")) {
      setTaxType("SD");
    } else {
      setTaxType("VAT");
    }
  };

  return (
    <ActionForm action={action} className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <FormMessage state={state} />
      </div>

      <Field label="Treasury Challan Number" htmlFor="challanNo" hint="Official Treasury Deposit / e-Challan token">
        <Input
          id="challanNo"
          name="challanNo"
          defaultValue={initial?.challanNo || ""}
          placeholder="e.g. TR-2026-11-0082"
          required
          maxLength={60}
        />
      </Field>

      <Field label="Deposit Date" htmlFor="challanDate">
        <Input
          id="challanDate"
          name="challanDate"
          type="date"
          defaultValue={initial?.challanDate || today}
          required
        />
      </Field>

      <Field label="Tax Type" htmlFor="taxType">
        <NativeSelect
          id="taxType"
          name="taxType"
          value={taxType}
          onChange={(e) => setTaxType(e.target.value)}
        >
          <option value="VAT">VAT (Value Added Tax)</option>
          <option value="VDS">VDS (VAT Deducted at Source)</option>
          <option value="TDS">TDS (Tax Deducted at Source)</option>
          <option value="SD">SD (Supplementary Duty)</option>
        </NativeSelect>
      </Field>

      <Field label="Tax Period (YYYY-MM)" htmlFor="taxPeriod" hint="The tax month this deposit covers">
        <Input
          id="taxPeriod"
          name="taxPeriod"
          pattern="^\d{4}-(0[1-9]|1[0-2])$"
          defaultValue={initial?.taxPeriod || currentMonth}
          placeholder="YYYY-MM"
          required
        />
      </Field>

      <div className="sm:col-span-2">
        <Field label="Economic Code Preset (NBR Bangladesh)" htmlFor="economicCodePreset">
          <NativeSelect
            id="economicCodePreset"
            onChange={(e) => e.target.value && handlePresetChange(e.target.value)}
            defaultValue=""
          >
            <option value="">-- Choose standard Bangladesh treasury code --</option>
            {BANGLADESH_ECONOMIC_CODES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>

      <Field label="Economic Code" htmlFor="economicCode" hint="13-digit or segmented NBR classification code">
        <Input
          id="economicCode"
          name="economicCode"
          value={economicCode}
          onChange={(e) => setEconomicCode(e.target.value)}
          required
          maxLength={60}
        />
      </Field>

      <Field label="Deposit Amount" htmlFor="amount">
        <Input
          id="amount"
          name="amount"
          type="number"
          step="0.01"
          min="0.01"
          defaultValue={initial?.amount || ""}
          placeholder="0.00"
          required
        />
      </Field>

      <Field label="Deposit Bank" htmlFor="bankName" hint="Sonali Bank, Bangladesh Bank, or authorized e-Challan bank">
        <Input
          id="bankName"
          name="bankName"
          defaultValue={initial?.bankName || "Sonali Bank PLC"}
          required
          maxLength={100}
        />
      </Field>

      <Field label="Branch Name (optional)" htmlFor="branchName">
        <Input
          id="branchName"
          name="branchName"
          defaultValue={initial?.branchName || ""}
          placeholder="e.g. Local Office Branch"
          maxLength={100}
        />
      </Field>

      <Field label="District (optional)" htmlFor="district">
        <Input
          id="district"
          name="district"
          defaultValue={initial?.district || ""}
          placeholder="e.g. Dhaka"
          maxLength={100}
        />
      </Field>

      <div className="sm:col-span-2">
        <Field label="Description / Remarks (optional)" htmlFor="description">
          <textarea
            id="description"
            name="description"
            className="flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            defaultValue={initial?.description || ""}
            placeholder="Notes on the deposit or treasury office..."
            maxLength={500}
            rows={2}
          />
        </Field>
      </div>

      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>{challanId ? "Save changes" : "Record Treasury Challan"}</SubmitButton>
        <Link
          href={`/c/${companyId}/tax/challans`}
          className={buttonVariants({ variant: "outline" })}
        >
          Cancel
        </Link>
      </div>
    </ActionForm>
  );
}

export function VoidChallanButton({
  companyId,
  challanId,
  challanNo,
}: {
  companyId: string;
  challanId: string;
  challanNo: string;
}) {
  const [state, action] = useActionState(voidChallanAction.bind(null, companyId, challanId), {});

  return (
    <form
      action={action}
      className="inline-block"
      onSubmit={(e) => {
        if (!confirm(`Are you sure you want to void challan ${challanNo}?`)) {
          e.preventDefault();
        }
      }}
    >
      <FormMessage state={state} />
      <SubmitButton variant="destructive" size="sm">
        Void Challan
      </SubmitButton>
    </form>
  );
}

interface LinkCertificatesFormProps {
  companyId: string;
  challanId: string;
  availableCertificates: Array<{
    id: string;
    certificateNo: string | null;
    kind: string;
    direction: string;
    party: string;
    amount: string;
    date: string;
    targetDocNo: string;
  }>;
}

export function LinkCertificatesForm({
  companyId,
  challanId,
  availableCertificates,
}: LinkCertificatesFormProps) {
  const [state, action] = useActionState(linkCertificatesAction.bind(null, companyId, challanId), {});

  if (availableCertificates.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        No unlinked certificates found matching this company and tax type.
      </p>
    );
  }

  return (
    <ActionForm action={action} className="space-y-4">
      <FormMessage state={state} />
      <div className="max-h-60 overflow-y-auto rounded-lg border divide-y bg-card text-sm">
        {availableCertificates.map((c) => (
          <label key={c.id} className="flex cursor-pointer items-center justify-between p-3 hover:bg-muted/50">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                name="certificateIds"
                value={c.id}
                className="size-4 rounded border-gray-300"
              />
              <div>
                <span className="font-medium">
                  {c.kind} ({c.direction === "DEDUCTED_BY_US" ? "Withheld by Us" : "Withheld from Us"})
                </span>{" "}
                — {c.party}
                <div className="text-xs text-muted-foreground">
                  Doc {c.targetDocNo} · Date {c.date} · {c.certificateNo ? `Cert #${c.certificateNo}` : "No Cert #"}
                </div>
              </div>
            </div>
            <div className="font-semibold">{c.amount}</div>
          </label>
        ))}
      </div>
      <SubmitButton size="sm">Link Selected Certificates</SubmitButton>
    </ActionForm>
  );
}

export function UnlinkCertificateButton({
  companyId,
  challanId,
  certificateId,
}: {
  companyId: string;
  challanId: string;
  certificateId: string;
}) {
  const [state, action] = useActionState(
    unlinkCertificateAction.bind(null, companyId, challanId, certificateId),
    {},
  );

  return (
    <ActionForm action={action} className="inline-block">
      <FormMessage state={state} />
      <SubmitButton variant="ghost" size="xs" className="text-destructive hover:bg-destructive/10">
        Unlink
      </SubmitButton>
    </ActionForm>
  );
}
