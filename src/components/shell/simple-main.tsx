import type { ReactNode } from "react";

/** The `<main>` of the small fixed pages (offers, search, account, cart, errors). */
export function SimpleMain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="page-gutter mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 py-10"
    >
      <h1 className="type-title text-brand">{title}</h1>
      {children}
    </main>
  );
}
