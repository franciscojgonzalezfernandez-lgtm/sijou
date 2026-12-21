import { APIError, type CollectionConfig } from "payload";

import { ADMIN_RESET_MARKER, adminResetURL } from "@/lib/email/payload-adapter";

/** F-070 (ASVS 2.1.1): the shortest password an admin can choose. */
export const ADMIN_PASSWORD_MIN = 12;

/** Shop administrators (Payload auth). Customers get their own accounts in F-007. */
export const Users: CollectionConfig = {
  slug: "users",
  labels: { singular: "Usuario", plural: "Usuarios" },
  admin: { group: "Sistema", useAsTitle: "email" },
  auth: {
    // F-070 (ASVS 3.4.1): the session cookie only travels over HTTPS on Vercel and wherever the
    // site is HTTPS (not on the local http://localhost of the tests).
    cookies: {
      secure:
        Boolean(process.env.VERCEL) ||
        (process.env.NEXT_PUBLIC_SITE_URL ?? "").startsWith("https://"),
      sameSite: "Lax",
    },
    // F-006 D-6: the outbox adapter renders the real email from the template; Payload only
    // passes it the reset URL (as the "HTML") and the template marker (as the subject).
    forgotPassword: {
      generateEmailHTML: (args) => adminResetURL(args?.token ?? ""),
      generateEmailSubject: () => ADMIN_RESET_MARKER,
    },
  },
  hooks: {
    beforeValidate: [
      // F-070 (ASVS 2.1.1): a password set in the panel or its API has at least 12 characters.
      // The seed (local API) creates the test admin with whatever the environment gives it.
      ({ data, req }) => {
        const password: unknown = data?.password;
        if (req.payloadAPI !== "local" && typeof password === "string") {
          if (password.length < ADMIN_PASSWORD_MIN) {
            throw new APIError(
              `La contraseña debe tener al menos ${ADMIN_PASSWORD_MIN} caracteres.`,
              400,
              undefined,
              true,
            );
          }
        }
        return data;
      },
    ],
  },
  fields: [],
};
