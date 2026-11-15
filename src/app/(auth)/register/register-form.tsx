"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { registerAction } from "../actions";

export function RegisterForm() {
  const [state, action] = useActionState(registerAction, {});
  return (
    <Card>
      <CardHeader>
        <CardTitle>Create your account</CardTitle>
      </CardHeader>
      <CardContent>
        <ActionForm action={action} className="grid gap-4">
          <FormMessage state={state} />
          <Field label="Your name" htmlFor="name">
            <Input id="name" name="name" autoComplete="name" required />
          </Field>
          <Field
            label="Firm or business name"
            htmlFor="organizationName"
            hint="Your bookkeeping firm, or your own business. Client companies are added next."
          >
            <Input id="organizationName" name="organizationName" required />
          </Field>
          <Field label="Email" htmlFor="email">
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </Field>
          <Field label="Password" htmlFor="password" hint="At least 10 characters.">
            <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
          </Field>
          <SubmitButton>Create account</SubmitButton>
          <p className="text-center text-sm text-muted-foreground">
            Already registered?{" "}
            <Link href="/login" className="text-emerald-700 underline-offset-4 hover:underline">
              Sign in
            </Link>
          </p>
        </ActionForm>
      </CardContent>
    </Card>
  );
}
