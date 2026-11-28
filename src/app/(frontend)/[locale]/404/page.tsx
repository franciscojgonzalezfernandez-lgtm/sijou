import { notFound } from "next/navigation";

/**
 * F-020 D-5: the proxy rewrites paths that are no category here. `notFound()` runs while the
 * page is prerendered, so the shop's 404 page is served with a real 404 status.
 */
export default function Missing(): never {
  notFound();
}
