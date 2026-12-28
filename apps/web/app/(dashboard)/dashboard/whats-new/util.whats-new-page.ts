import {
  isPixmaticAnnouncement,
  WHATS_NEW_CATEGORY_ORDER,
  whatsNewCalendarDate,
  type WhatsNewAnnouncement,
  type WhatsNewCategory,
} from "@/lib/whats-new.constants";

/**
 * `all` and `pixmatic` are filter values only — neither is a category of an
 * announcement. `pixmatic` keeps the entries pixmatic built for this
 * installation.
 */
export type WhatsNewFilter = "all" | WhatsNewCategory | "pixmatic";

/** Tab order of the changelog filter, driven by the shared category order. */
export const WHATS_NEW_FILTERS: WhatsNewFilter[] = [
  "all",
  ...WHATS_NEW_CATEGORY_ORDER,
  "pixmatic",
];

export const matchesWhatsNewFilter = (
  announcement: WhatsNewAnnouncement,
  filter: WhatsNewFilter,
): boolean => {
  if (filter === "all") return true;
  if (filter === "pixmatic") return isPixmaticAnnouncement(announcement);
  return announcement.category === filter;
};

/** `Tabs` hands its callback a bare `string`: narrow it instead of asserting. */
export const isWhatsNewFilter = (value: string): value is WhatsNewFilter =>
  WHATS_NEW_FILTERS.some((filter) => filter === value);

/** Tab counters. Categories with no entry yet must still render a `0`. */
export const countWhatsNewByFilter = (
  announcements: WhatsNewAnnouncement[],
): Record<WhatsNewFilter, number> => {
  const counts: Record<WhatsNewFilter, number> = {
    all: announcements.length,
    feature: 0,
    improvement: 0,
    fix: 0,
    pixmatic: 0,
  };

  for (const announcement of announcements) {
    counts[announcement.category] += 1;
    if (isPixmaticAnnouncement(announcement)) counts.pixmatic += 1;
  }

  return counts;
};

export interface WhatsNewMonthGroup {
  announcements: WhatsNewAnnouncement[];
  /** First day of the month at noon UTC, so the heading can be formatted per locale. */
  date: Date;
  /** `YYYY-MM` — stable React key. */
  key: string;
}

/**
 * Splits the feed into month sections. Consecutive grouping is enough because
 * `announcements` is always newest first.
 */
export const groupWhatsNewByMonth = (
  announcements: WhatsNewAnnouncement[],
): WhatsNewMonthGroup[] => {
  const groups: WhatsNewMonthGroup[] = [];

  for (const announcement of announcements) {
    const [year, month] = announcement.date.split("-");
    const key = `${year}-${month}`;
    const currentGroup = groups.at(-1);

    if (currentGroup?.key === key) {
      currentGroup.announcements.push(announcement);
      continue;
    }

    groups.push({
      announcements: [announcement],
      // Noon UTC, like `parseWhatsNewDate`: a local midnight on the 1st rolled
      // back into the previous month once formatted in the UTC zone next-intl
      // hands the client.
      date: whatsNewCalendarDate(Number(year), Number(month), 1),
      key,
    });
  }

  return groups;
};
