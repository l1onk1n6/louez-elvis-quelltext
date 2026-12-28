import type { ComponentProps, ComponentType } from "react";

import type { DismissibleNoticeId } from "@louez/api/contracts/dismissed-notices";
import type { Badge } from "@louez/ui";
import {
  AccentSparklesIcon,
  CalendarPlusIcon,
  CameraIcon,
  CopyIcon,
  DownloadIcon,
  GlobeIcon,
  KeyIcon,
  KeyboardIcon,
  LayersIcon,
  LayoutIcon,
  PackageIcon,
  PanelLeftIcon,
  ProductIcon,
  PuzzleIcon,
  MailIcon,
  ReservationsIcon,
  SearchIcon,
  ShieldCheckIcon,
  TagIcon,
  UsersIcon,
  WalletIcon,
} from "@louez/ui/icons";

type BadgeVariant = NonNullable<ComponentProps<typeof Badge>["variant"]>;

/**
 * `feature` = a brand new capability, `improvement` = an existing flow made
 * better, `fix` = a bug corrected.
 */
export type WhatsNewCategory = "feature" | "improvement" | "fix";

export type WhatsNewCategoryMeta = {
  /** `@louez/ui` Badge variant — carries its own light/dark tokens. */
  badgeVariant: BadgeVariant;
  /** Key under the `dashboard.whatsNew` namespace. */
  labelKey: string;
};

export type WhatsNewMedia = {
  /** Still frame shown before a video plays. Only meaningful for `video`. */
  posterSrc?: string;
  /** Public path, e.g. `/images/whats-new/<id>.webp` or `/videos/whats-new/<id>.mp4`. */
  src: string;
  type: "video" | "image";
};

export type WhatsNewAnnouncement = {
  category: WhatsNewCategory;
  /** ISO date the feature shipped — drives ordering and the 30-day badge expiry. */
  date: string;
  /** Key under the `dashboard.whatsNew` namespace. */
  descriptionKey: string;
  /** Ties the announcement to a contextual `NewFeatureBadge` in the UI. */
  featureId?: string;
  href?: string;
  icon?: ComponentType<{ className?: string }>;
  id: string;
  /**
   * Demo of the feature. Shown as a thumbnail on the changelog card and at full
   * size on the announcement's page. The long-form write-up is not here: it
   * lives in `content/whats-new/<id>/<locale>.md`.
   */
  media?: WhatsNewMedia;
  /**
   * Who built the change. Unset = Louez upstream. `pixmatic` marks what
   * pixmatic built for this installation: the changelog shows a pixmatic badge
   * and a yellow accent on those entries.
   */
  publisher?: WhatsNewPublisher;
  titleKey: string;
};

export type WhatsNewPublisher = "pixmatic";

export const isPixmaticAnnouncement = (announcement: Pick<WhatsNewAnnouncement, "publisher">) =>
  announcement.publisher === "pixmatic";

/**
 * Shared by the changelog page filters and every entry badge. `satisfies` keeps
 * the `badgeVariant` literals narrow so the changelog accents can be derived
 * from them and are guaranteed to match the chips.
 */
export const WHATS_NEW_CATEGORIES = {
  feature: { badgeVariant: "submitted", labelKey: "categories.feature" },
  improvement: { badgeVariant: "progress", labelKey: "categories.improvement" },
  fix: { badgeVariant: "success", labelKey: "categories.fix" },
} satisfies Record<WhatsNewCategory, WhatsNewCategoryMeta>;

/**
 * Declaration order drives the changelog page filter order. The assertion is
 * the known `Object.keys` limitation — it is typed `string[]` whatever the
 * object is. Deriving the list beats restating it: the `satisfies` above makes
 * a new category a compile error until it is declared here too.
 */
export const WHATS_NEW_CATEGORY_ORDER = Object.keys(WHATS_NEW_CATEGORIES) as WhatsNewCategory[];

/** How long a contextual "New" badge keeps showing after the feature shipped. */
export const WHATS_NEW_FEATURE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const WHATS_NEW_PAGE_PATH = "/dashboard/whats-new";

/**
 * The announcement's own page — the full write-up, media included. Every entry
 * point points here; the older `${WHATS_NEW_PAGE_PATH}#<id>` hash links still
 * land on the changelog and highlight their entry, they are just not produced
 * anymore.
 */
export const getWhatsNewDetailHref = (announcementId: string) =>
  `${WHATS_NEW_PAGE_PATH}/${announcementId}`;

/**
 * Noon UTC of a calendar date. The formatter does not run in the browser's
 * zone: next-intl formats in the zone the server hands the client provider
 * (`i18n/request.ts` sets none, so it is the server process zone, UTC in the
 * container). A local-midnight date created in Zurich (23:00 UTC the day
 * before) therefore printed one day early. Noon UTC lands on the same calendar
 * day in every zone from UTC-11 to UTC+11, whichever zone formats it.
 */
export const whatsNewCalendarDate = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day, 12));

export const parseWhatsNewDate = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  return whatsNewCalendarDate(year, month, day);
};

/** The Paris rollout determines both the welcome cutoff and the announcement date. */
export const V3_RELEASE = {
  id: "a-calmer-dashboard",
  noticeId: "v3-welcome" satisfies DismissibleNoticeId,
  at: "2026-12-20T17:00:00+01:00",
} as const;

/** Newest first. Declaration order is the changelog order. */
export const WHATS_NEW_ANNOUNCEMENTS: WhatsNewAnnouncement[] = [
  // Eintraege fuer Elvis' Auslieferungen (v2.3.1-elvis.N), neueste zuerst.
  // Pflege bei jeder Version: siehe VERSIONIERUNG.md.
  {
    id: "elvis-customer-return-link",
    publisher: "pixmatic",
    category: "feature",
    date: "2026-12-28",
    titleKey: "announcements.elvis-customer-return-link.title",
    descriptionKey: "announcements.elvis-customer-return-link.description",
    icon: MailIcon,
    href: "/dashboard/reservations",
  },
  {
    id: "elvis-quantity-entry",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-21",
    titleKey: "announcements.elvis-quantity-entry.title",
    descriptionKey: "announcements.elvis-quantity-entry.description",
    icon: ReservationsIcon,
    href: "/dashboard/reservations/new",
  },
  {
    id: "elvis-self-rental-pickup",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-21",
    titleKey: "announcements.elvis-self-rental-pickup.title",
    descriptionKey: "announcements.elvis-self-rental-pickup.description",
    icon: ReservationsIcon,
    href: "/dashboard/stammkundenmiete",
  },
  {
    id: "elvis-self-rental-delete",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-21",
    titleKey: "announcements.elvis-self-rental-delete.title",
    descriptionKey: "announcements.elvis-self-rental-delete.description",
    icon: ReservationsIcon,
    href: "/dashboard/stammkundenmiete",
  },
  {
    id: "elvis-self-rental-mileage",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-21",
    titleKey: "announcements.elvis-self-rental-mileage.title",
    descriptionKey: "announcements.elvis-self-rental-mileage.description",
    icon: ReservationsIcon,
    href: "/dashboard/stammkundenmiete",
  },
  {
    id: "elvis-qr-bill-text",
    publisher: "pixmatic",
    category: "fix",
    date: "2026-12-21",
    titleKey: "announcements.elvis-qr-bill-text.title",
    descriptionKey: "announcements.elvis-qr-bill-text.description",
    icon: WalletIcon,
    href: "/dashboard/invoices",
  },
  {
    id: "elvis-copy-link",
    publisher: "pixmatic",
    category: "fix",
    date: "2026-12-20",
    titleKey: "announcements.elvis-copy-link.title",
    descriptionKey: "announcements.elvis-copy-link.description",
    icon: CopyIcon,
    href: "/dashboard/stammkundenmiete",
  },
  {
    id: "elvis-privacy-link",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-20",
    titleKey: "announcements.elvis-privacy-link.title",
    descriptionKey: "announcements.elvis-privacy-link.description",
    icon: ShieldCheckIcon,
  },
  {
    id: "elvis-iphone-header",
    publisher: "pixmatic",
    category: "fix",
    date: "2026-12-20",
    titleKey: "announcements.elvis-iphone-header.title",
    descriptionKey: "announcements.elvis-iphone-header.description",
    icon: LayoutIcon,
  },
  {
    id: V3_RELEASE.id,
    date: V3_RELEASE.at.slice(0, 10),
    category: "improvement",
    titleKey: "announcements.a-calmer-dashboard.title",
    descriptionKey: "announcements.a-calmer-dashboard.description",
    href: "/dashboard",
    icon: LayoutIcon,
  },
  {
    id: "elvis-site-menu",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-19",
    titleKey: "announcements.elvis-site-menu.title",
    descriptionKey: "announcements.elvis-site-menu.description",
    icon: GlobeIcon,
  },
  {
    id: "elvis-mobile-lists",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-19",
    titleKey: "announcements.elvis-mobile-lists.title",
    descriptionKey: "announcements.elvis-mobile-lists.description",
    href: "/dashboard/invoices",
    icon: LayoutIcon,
  },
  {
    id: "elvis-self-rental-name",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-19",
    titleKey: "announcements.elvis-self-rental-name.title",
    descriptionKey: "announcements.elvis-self-rental-name.description",
    href: "/dashboard/stammkundenmiete",
    icon: ReservationsIcon,
  },
  {
    id: "elvis-unpaid-filter",
    publisher: "pixmatic",
    category: "feature",
    date: "2026-12-19",
    titleKey: "announcements.elvis-unpaid-filter.title",
    descriptionKey: "announcements.elvis-unpaid-filter.description",
    href: "/dashboard/reservations?view=list&payment=unpaid",
    icon: ReservationsIcon,
  },
  {
    id: "elvis-invoice-download",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-19",
    titleKey: "announcements.elvis-invoice-download.title",
    descriptionKey: "announcements.elvis-invoice-download.description",
    href: "/dashboard/invoices",
    icon: DownloadIcon,
  },
  {
    id: "elvis-twint-labels",
    publisher: "pixmatic",
    category: "fix",
    date: "2026-12-19",
    titleKey: "announcements.elvis-twint-labels.title",
    descriptionKey: "announcements.elvis-twint-labels.description",
    href: "/dashboard/analytics/sales",
    icon: WalletIcon,
  },
  {
    id: "elvis-resend-confirmations",
    publisher: "pixmatic",
    category: "feature",
    date: "2026-12-18",
    titleKey: "announcements.elvis-resend-confirmations.title",
    descriptionKey: "announcements.elvis-resend-confirmations.description",
    href: "/dashboard/reservations",
    icon: MailIcon,
  },
  {
    id: "elvis-security-fixes",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-18",
    titleKey: "announcements.elvis-security-fixes.title",
    descriptionKey: "announcements.elvis-security-fixes.description",
    icon: ShieldCheckIcon,
  },
  {
    id: "elvis-inspection-photo-retention",
    publisher: "pixmatic",
    category: "improvement",
    date: "2026-12-18",
    titleKey: "announcements.elvis-inspection-photo-retention.title",
    descriptionKey: "announcements.elvis-inspection-photo-retention.description",
    icon: CameraIcon,
  },
  {
    id: "elvis-reservation-origin",
    publisher: "pixmatic",
    category: "feature",
    date: "2026-12-18",
    titleKey: "announcements.elvis-reservation-origin.title",
    descriptionKey: "announcements.elvis-reservation-origin.description",
    href: "/dashboard/reservations",
    icon: GlobeIcon,
  },
  {
    id: "customer-custom-fields",
    category: "feature",
    date: "2026-09-30",
    titleKey: "announcements.customer-custom-fields.title",
    descriptionKey: "announcements.customer-custom-fields.description",
    href: "/dashboard/settings/customer-fields",
    icon: UsersIcon,
  },
  {
    id: "optional-password",
    category: "feature",
    date: "2026-09-29",
    titleKey: "announcements.optional-password.title",
    descriptionKey: "announcements.optional-password.description",
    href: "/dashboard/account",
    icon: KeyIcon,
  },
  {
    id: "storefront-redesign",
    category: "feature",
    date: "2026-09-15",
    titleKey: "announcements.storefront-redesign.title",
    descriptionKey: "announcements.storefront-redesign.description",
    href: "/online-store",
    media: {
      type: "video",
      src: "/videos/whats-new/storefront-redesign.mp4",
      posterSrc: "/images/whats-new/storefront-redesign.webp",
    },
    icon: LayoutIcon,
  },
  {
    id: "fixed-pricing",
    category: "feature",
    date: "2026-08-27",
    titleKey: "announcements.fixed-pricing.title",
    descriptionKey: "announcements.fixed-pricing.description",
    featureId: "fixed-pricing",
    href: "/dashboard/products",
    media: {
      type: "video",
      src: "/videos/whats-new/fixed-pricing.mp4",
      posterSrc: "/images/whats-new/fixed-pricing.webp",
    },
    icon: TagIcon,
  },
  {
    id: "consumable-stock",
    category: "feature",
    date: "2026-08-27",
    titleKey: "announcements.consumable-stock.title",
    descriptionKey: "announcements.consumable-stock.description",
    featureId: "consumable-stock",
    href: "/dashboard/products",
    media: {
      type: "video",
      src: "/videos/whats-new/consumable-stock.mp4",
      posterSrc: "/images/whats-new/consumable-stock.webp",
    },
    icon: PackageIcon,
  },
  {
    id: "required-accessories",
    category: "feature",
    date: "2026-08-27",
    titleKey: "announcements.required-accessories.title",
    descriptionKey: "announcements.required-accessories.description",
    featureId: "required-accessories",
    href: "/dashboard/products",
    media: {
      type: "video",
      src: "/videos/whats-new/required-accessories.mp4",
      posterSrc: "/images/whats-new/required-accessories.webp",
    },
    icon: PuzzleIcon,
  },
  {
    id: "product-image-ai",
    category: "feature",
    date: "2026-08-04",
    titleKey: "announcements.product-image-ai.title",
    descriptionKey: "announcements.product-image-ai.description",
    featureId: "product-image-ai",
    href: "/dashboard/products",
    media: {
      type: "video",
      src: "/videos/whats-new/product-image-ai.mp4",
      posterSrc: "/images/whats-new/product-image-ai.webp",
    },
    icon: AccentSparklesIcon,
  },
  {
    id: "sidebar-simplified",
    category: "improvement",
    date: "2026-08-04",
    titleKey: "announcements.sidebar-simplified.title",
    descriptionKey: "announcements.sidebar-simplified.description",
    media: {
      type: "video",
      src: "/videos/whats-new/sidebar-simplified.mp4",
      posterSrc: "/images/whats-new/sidebar-simplified.webp",
    },
    icon: PanelLeftIcon,
  },
  {
    id: "navigation-refresh",
    category: "feature",
    date: "2026-08-03",
    titleKey: "announcements.navigation-refresh.title",
    descriptionKey: "announcements.navigation-refresh.description",
    featureId: "navigation-refresh",
    // The form itself: on a phone the settings root is now a menu.
    href: "/dashboard/settings/company",
    media: {
      type: "video",
      src: "/videos/whats-new/navigation-refresh.mp4",
      posterSrc: "/images/whats-new/navigation-refresh.webp",
    },
    icon: SearchIcon,
  },
  {
    id: "product-variants",
    category: "improvement",
    date: "2026-07-31",
    titleKey: "announcements.product-variants.title",
    descriptionKey: "announcements.product-variants.description",
    featureId: "product-variants",
    href: "/dashboard/products",
    media: {
      type: "video",
      src: "/videos/whats-new/product-variants.mp4",
      posterSrc: "/images/whats-new/product-variants.webp",
    },
    icon: LayersIcon,
  },
  {
    id: "product-detail-hub",
    category: "feature",
    date: "2026-07-31",
    titleKey: "announcements.product-detail-hub.title",
    descriptionKey: "announcements.product-detail-hub.description",
    featureId: "product-detail-hub",
    href: "/dashboard/products",
    media: {
      type: "video",
      src: "/videos/whats-new/product-detail-hub.mp4",
      posterSrc: "/images/whats-new/product-detail-hub.webp",
    },
    icon: LayoutIcon,
  },
  {
    id: "reservations-unified-views",
    category: "feature",
    date: "2026-07-30",
    titleKey: "announcements.reservations-unified-views.title",
    descriptionKey: "announcements.reservations-unified-views.description",
    featureId: "reservations-unified-views",
    href: "/dashboard/reservations",
    media: {
      type: "video",
      src: "/videos/whats-new/reservations-unified-views.mp4",
      posterSrc: "/images/whats-new/reservations-unified-views.webp",
    },
    icon: ReservationsIcon,
  },
  {
    id: "product-creation-flow-redesign",
    category: "improvement",
    date: "2026-07-29",
    titleKey: "announcements.product-creation-flow-redesign.title",
    descriptionKey: "announcements.product-creation-flow-redesign.description",
    featureId: "product-creation-flow-redesign",
    href: "/dashboard/products/new",
    icon: ProductIcon,
  },
  {
    id: "reservation-creation-simplified",
    category: "improvement",
    date: "2026-07-28",
    titleKey: "announcements.reservation-creation-simplified.title",
    descriptionKey: "announcements.reservation-creation-simplified.description",
    featureId: "reservation-creation-simplified",
    href: "/dashboard/reservations/new",
    media: {
      type: "video",
      src: "/videos/whats-new/reservation-creation-simplified.mp4",
      posterSrc: "/images/whats-new/reservation-creation-simplified.webp",
    },
    icon: CalendarPlusIcon,
  },
  {
    id: "keyboard-shortcuts",
    category: "feature",
    date: "2026-07-27",
    titleKey: "announcements.keyboard-shortcuts.title",
    descriptionKey: "announcements.keyboard-shortcuts.description",
    featureId: "keyboard-shortcuts",
    href: "/dashboard/account",
    icon: KeyboardIcon,
  },
];

/** `undefined` for an unknown id — the detail route turns that into a 404. */
export const findWhatsNewAnnouncement = (announcementId: string) =>
  WHATS_NEW_ANNOUNCEMENTS.find((announcement) => announcement.id === announcementId);
