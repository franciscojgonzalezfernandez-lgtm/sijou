/**
 * F-019: small line icons for the admin panel, drawn for this project (24 × 24, stroke only, no
 * dependency). Always decorative: the text next to them says the same thing (WCAG 1.1.1, 1.4.1).
 */
const PATHS = {
  box: ["M3 7.5 12 3l9 4.5-9 4.5z", "M3 7.5v9l9 4.5 9-4.5v-9", "M12 12v9"],
  alert: ["M12 3 22 20H2z", "M12 10v4.5", "M12 17.5h.01"],
  clock: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7.5V12l3 2"],
  layers: ["M12 3 21 8l-9 5-9-5z", "M3 12.5l9 5 9-5", "M3 16.5l9 5 9-5"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  tag: ["M3 12V3h9l9 9-9 9z", "M7.5 7.5h.01"],
} as const;

export type IconName = keyof typeof PATHS;

export function AdminIcon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className ? `admin-icon ${className}` : "admin-icon"}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
