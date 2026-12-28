/**
 * Menu bar of the store's own website, repeated above the booking pages so a
 * customer in the account or the booking flow is never stuck on this host.
 *
 * Only active when the store has set its website URL (`social.website`); every
 * link is absolute onto that website. The paths mirror the live menu of the
 * website and are measured, not guessed: change them here when the site's menu
 * changes.
 */

/** Keys under `storefront.header.siteNav` in the message catalogs. */
export type SiteNavLabelKey =
  | "vehicles"
  | "transporter"
  | "cars"
  | "trailers"
  | "prices"
  | "about"
  | "contact"
  | "bookNow";

export interface SiteNavEntry {
  id: string;
  labelKey: SiteNavLabelKey;
  /** Path on the website, with leading and trailing slash. */
  path: string;
}

export interface SiteNavGroup {
  id: string;
  labelKey: SiteNavLabelKey;
  /** Entries below a drop-down parent; the parent itself has no page. */
  children: readonly SiteNavEntry[];
}

export type SiteNavItem = SiteNavEntry | SiteNavGroup;

export const SITE_NAV_ITEMS: readonly SiteNavItem[] = [
  {
    id: "vehicles",
    labelKey: "vehicles",
    children: [
      { id: "transporter", labelKey: "transporter", path: "/transporter/" },
      { id: "cars", labelKey: "cars", path: "/pkw/" },
      { id: "trailers", labelKey: "trailers", path: "/anhaenger/" },
    ],
  },
  { id: "prices", labelKey: "prices", path: "/preise/" },
  { id: "about", labelKey: "about", path: "/ueber-uns/" },
  { id: "contact", labelKey: "contact", path: "/kontakt/" },
];

/** The primary button after the menu entries. */
export const SITE_NAV_CTA: SiteNavEntry = {
  id: "book",
  labelKey: "bookNow",
  path: "/buchen/",
};

export interface ResolvedSiteNavEntry {
  id: string;
  labelKey: SiteNavLabelKey;
  href: string;
}

export interface ResolvedSiteNavGroup {
  id: string;
  labelKey: SiteNavLabelKey;
  children: readonly ResolvedSiteNavEntry[];
}

export type ResolvedSiteNavItem = ResolvedSiteNavEntry | ResolvedSiteNavGroup;

export interface ResolvedSiteNav {
  /** Start page of the website; the logo links here. */
  homeHref: string;
  items: readonly ResolvedSiteNavItem[];
  cta: ResolvedSiteNavEntry;
}

export const isSiteNavGroup = (item: ResolvedSiteNavItem): item is ResolvedSiteNavGroup =>
  "children" in item;

const toHref = (origin: string, entry: SiteNavEntry): ResolvedSiteNavEntry => ({
  id: entry.id,
  labelKey: entry.labelKey,
  href: `${origin}${entry.path}`,
});

/**
 * Menu with absolute website links, or null when the store has no website (or
 * one that is not an http(s) address), in which case the header shows no menu.
 */
export const buildSiteNav = (websiteUrl: string | null | undefined): ResolvedSiteNav | null => {
  const trimmed = websiteUrl?.trim();
  if (!trimmed) return null;

  let origin: string;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    origin = parsed.origin;
  } catch {
    return null;
  }

  return {
    homeHref: `${origin}/`,
    items: SITE_NAV_ITEMS.map((item) =>
      "children" in item
        ? {
            id: item.id,
            labelKey: item.labelKey,
            children: item.children.map((child) => toHref(origin, child)),
          }
        : toHref(origin, item),
    ),
    cta: toHref(origin, SITE_NAV_CTA),
  };
};
