import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

// F-020 CA-5: internal page that fails on purpose, to test the error page. Not indexed.
export const metadata: Metadata = { robots: { index: false, follow: false } };

async function Boom(): Promise<never> {
  // At request time only: the build must not fail.
  await connection();
  throw new Error("F-020: test error from /catalog/error");
}

export default function ErrorTestPage() {
  return (
    <Suspense fallback={<main id="main" tabIndex={-1} className="flex-1" />}>
      <Boom />
    </Suspense>
  );
}
