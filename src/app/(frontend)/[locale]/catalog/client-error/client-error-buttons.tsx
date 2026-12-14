"use client";

import { useState } from "react";

import { buttonClasses } from "@/components/ui/button";

/** The test run's id (`?id=`), so each E2E finds its own event in the fake Sentry. */
function testId(): string {
  return new URLSearchParams(window.location.search).get("id") ?? "none";
}

/** The fake personal data in the message lets the E2E check that it never leaves (CA-2). */
function testError(kind: string): Error {
  return new Error(`F-005 ${kind} test ${testId()} for jane.doe@example.com`);
}

function Thrower({ error }: { error: Error }): never {
  throw error;
}

/** F-005 plan D-4: one error the window listener sees, one the error boundary catches. */
export function ClientErrorButtons({
  handlerLabel,
  renderLabel,
}: {
  handlerLabel: string;
  renderLabel: string;
}) {
  const [renderError, setRenderError] = useState<Error>();
  return (
    <p className="flex flex-wrap gap-4">
      <button
        type="button"
        className={buttonClasses()}
        onClick={() => {
          throw testError("handler");
        }}
      >
        {handlerLabel}
      </button>
      <button
        type="button"
        className={buttonClasses("secondary")}
        onClick={() => setRenderError(testError("render"))}
      >
        {renderLabel}
      </button>
      {renderError && <Thrower error={renderError} />}
    </p>
  );
}
