import type { CollectionConfig } from "payload";

import { ADMIN_RESET_MARKER, adminResetURL } from "@/lib/email/payload-adapter";

/** Shop administrators (Payload auth). Customers get their own accounts in F-007. */
export const Users: CollectionConfig = {
  slug: "users",
  labels: { singular: "Usuario", plural: "Usuarios" },
  admin: { group: "Sistema", useAsTitle: "email" },
  auth: {
    // F-006 D-6: the outbox adapter renders the real email from the template; Payload only
    // passes it the reset URL (as the "HTML") and the template marker (as the subject).
    forgotPassword: {
      generateEmailHTML: (args) => adminResetURL(args?.token ?? ""),
      generateEmailSubject: () => ADMIN_RESET_MARKER,
    },
  },
  fields: [],
};
