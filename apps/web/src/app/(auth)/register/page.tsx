"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { registerSchema, type RegisterInput } from "@seo/validators";
import { Button } from "@/components/ui/button";
import { apiPost, setOrganizationId, storeTokens } from "@/lib/api";

interface RegisterResponse {
  accessToken: string;
  refreshToken: string;
  organization: { id: string };
}

const inputClasses =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50";

/** Register page: creates the account + first organization, then signs in. */
export default function RegisterPage() {
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({ resolver: zodResolver(registerSchema) });

  async function onSubmit(values: RegisterInput): Promise<void> {
    setServerError(null);
    try {
      const result = await apiPost<RegisterResponse>("/auth/register", values);
      storeTokens(result.accessToken, result.refreshToken);
      setOrganizationId(result.organization.id);
      router.push("/dashboard");
    } catch (error) {
      setServerError(error instanceof Error ? error.message : "Registration failed");
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} className="space-y-4" noValidate>
      <h2 className="text-lg font-medium">Create account</h2>
      {serverError ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      ) : null}
      <div className="space-y-1">
        <label htmlFor="name" className="text-sm font-medium">Full name (optional)</label>
        <input id="name" type="text" autoComplete="name" className={inputClasses} {...register("name")} />
        {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
      </div>
      <div className="space-y-1">
        <label htmlFor="email" className="text-sm font-medium">Email</label>
        <input id="email" type="email" autoComplete="email" className={inputClasses} {...register("email")} />
        {errors.email ? <p className="text-xs text-destructive">{errors.email.message}</p> : null}
      </div>
      <div className="space-y-1">
        <label htmlFor="password" className="text-sm font-medium">Password (min. 8 characters)</label>
        <input id="password" type="password" autoComplete="new-password" className={inputClasses} {...register("password")} />
        {errors.password ? <p className="text-xs text-destructive">{errors.password.message}</p> : null}
      </div>
      <div className="space-y-1">
        <label htmlFor="organizationName" className="text-sm font-medium">Organization name</label>
        <input
          id="organizationName"
          type="text"
          autoComplete="organization"
          className={inputClasses}
          {...register("organizationName")}
        />
        {errors.organizationName ? <p className="text-xs text-destructive">{errors.organizationName.message}</p> : null}
      </div>
      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting ? "Creating account…" : "Create account"}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        Already registered?{" "}
        <Link href="/login" className="font-medium text-primary underline-offset-4 hover:underline">
          Log in
        </Link>
      </p>
    </form>
  );
}
