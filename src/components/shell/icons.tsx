/** Header icons: decorative, always next to an accessible name. 24px, stroked in currentColor. */
const BASE = {
  "aria-hidden": true,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  className: "size-6 shrink-0",
} as const;

export function MenuIcon() {
  return (
    <svg {...BASE}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg {...BASE}>
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

export function SearchIcon() {
  return (
    <svg {...BASE}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </svg>
  );
}

export function AccountIcon() {
  return (
    <svg {...BASE}>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </svg>
  );
}

export function CartIcon() {
  return (
    <svg {...BASE}>
      <path d="M5 8h14l-1.2 11.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8z" />
      <path d="M9 8V6.5a3 3 0 0 1 6 0V8" />
    </svg>
  );
}

export function ChevronIcon() {
  return (
    <svg {...BASE} className="size-4 shrink-0 transition-transform duration-(--duration-fast)">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
