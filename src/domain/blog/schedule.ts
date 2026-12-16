/** F-051 CA-3 (plan D-2): a scheduled article is a published one whose date is still ahead. */

export interface PostTiming {
  status?: string | null;
  publishedAt?: string | Date | null;
}

const time = (value: string | Date | null | undefined): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
};

/** Whether the shop shows the article at `now`. Without a date it shows from publication. */
export function isPostVisible(post: PostTiming, now: Date): boolean {
  if (post.status !== "published") return false;
  const at = time(post.publishedAt);
  return at === null || at <= now.getTime();
}

/** Seconds until the next scheduled article appears, or null when none is waiting. */
export function nextPublication(posts: readonly PostTiming[], now: Date): number | null {
  const ahead = posts
    .filter((post) => post.status === "published")
    .map((post) => time(post.publishedAt))
    .filter((ms): ms is number => ms !== null && ms > now.getTime());
  return ahead.length > 0
    ? Math.max(1, Math.ceil((Math.min(...ahead) - now.getTime()) / 1000))
    : null;
}
