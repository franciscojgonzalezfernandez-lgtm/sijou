"use client";

import { Link } from "@payloadcms/ui";
import { usePathname } from "next/navigation";

const HREF = "/admin/reservas";

/** F-062 D-7: the panel's menu entry. Payload only lists collections in its own groups. */
export function ReservationsNavLink() {
  const pathname = usePathname();
  const active = pathname === HREF || pathname.startsWith(`${HREF}/`);
  return (
    <Link
      href={HREF}
      className="nav__link"
      id="nav-reservas"
      prefetch={false}
      aria-current={pathname === HREF ? "page" : undefined}
    >
      {active && <span className="nav__link-indicator" />}
      <span className="nav__link-label">Reservas</span>
    </Link>
  );
}
