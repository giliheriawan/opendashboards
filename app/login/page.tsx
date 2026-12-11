import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { isSelfHosted } from "@/config";
import { Brand } from "@/components/shell/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const metadata = { title: "Sign in", robots: { index: false, follow: false } };

export default function LoginPage({ searchParams }: { searchParams: Promise<{ failed?: string }> }) {
  return <Suspense><LoginForm searchParams={searchParams} /></Suspense>;
}

async function LoginForm({ searchParams }: { searchParams: Promise<{ failed?: string }> }) {
  await connection();
  if (!isSelfHosted()) notFound();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-neutral-50 px-5">
      <section className="w-full max-w-sm rounded-xl border bg-background p-8 shadow-sm">
        <Brand />
        <h1 className="mt-6 text-xl font-semibold">Sign in</h1>
        <form method="post" action="/api/session" className="mt-4 grid gap-3">
          <label htmlFor="password" className="text-sm font-medium">Owner password</label>
          <Input id="password" name="password" type="password" autoComplete="current-password" required maxLength={512} />
          <Suspense><LoginError searchParams={searchParams} /></Suspense>
          <Button type="submit">Sign in</Button>
        </form>
      </section>
    </main>
  );
}

async function LoginError({ searchParams }: { searchParams: Promise<{ failed?: string }> }) {
  return (await searchParams).failed === "1" ? <p role="alert" className="text-sm text-destructive">Incorrect password.</p> : null;
}
