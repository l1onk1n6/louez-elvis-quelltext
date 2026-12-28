"use client";

import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { useQuery } from "@tanstack/react-query";

import { FilePlus, Lock, PackagePlus, Plus, Share2, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge, Drawer, DrawerPopup, DrawerTitle, useSidebar } from "@louez/ui";
import {
  CustomersLineIcon,
  HomeLineIcon,
  MenuLineIcon,
  ReservationsLineIcon,
} from "@louez/ui/icons";
import { cn } from "@louez/utils";

import { aiCreditsAlert } from "@/components/dashboard/ai-credits/util.ai-credits";
import { RESERVATIONS_NAV_HREF } from "@/components/dashboard/util.navigation-active";
import { UpgradeModal } from "@/components/dashboard/upgrade-modal";
import { useReservationPolling } from "@/contexts/reservation-polling-context";
import { useStoreShare } from "@/contexts/store-share-context";
import { useSaveBarVisible } from "@/hooks/use-save-bar";
import { useMobileTabBarHidden } from "@/hooks/use-mobile-tab-bar-hidden";
import { aiCreditsQueries } from "@/lib/queries/ai-credits.queries";

import type { LimitStatus } from "@/lib/plan-limits";

/**
 * The phone's version of the sidebar: the three places one goes back to all
 * day, the create button, and "Menu" for the rest. "Menu" opens the sidebar
 * itself (as a bottom sheet), so every entry, badge and nudge it carries stays
 * one tap away without a second copy to keep in sync.
 *
 * It is hidden from `md` up with CSS rather than `useIsMobile`, so the first
 * paint is already right. The `data-mobile-tabbar` attribute switches on
 * `--dashboard-tabbar-h` (globals.css), which the fixed bottom bars of the
 * dashboard use to sit above it.
 */

const TABS = [
  { key: "home", href: "/dashboard", icon: HomeLineIcon },
  // The last view used, like the sidebar entry (see RESERVATIONS_NAV_HREF).
  { key: "reservations", href: RESERVATIONS_NAV_HREF, icon: ReservationsLineIcon },
  { key: "customers", href: "/dashboard/customers", icon: CustomersLineIcon },
] as const;

const isActivePath = (pathname: string, href: string) =>
  href === "/dashboard"
    ? pathname === "/dashboard"
    : pathname === href || pathname.startsWith(`${href}/`);

/**
 * Each tab speaks the desktop sidebar's language: a line icon in stone at
 * rest, and the tab that is yours draws its icon and label in Outremer over a
 * stone pill that glides between tabs. Flat: no glow, no tinted shadow.
 */
const tabClassName = cn(
  "relative z-10 flex h-full min-w-0 flex-col items-center justify-center gap-xs",
  "corner-full",
  "outline-hidden",
  "focus-visible:ring-ring focus-visible:ring-2",
  "text-muted-foreground data-active:text-primary-ink transition-[color,scale] duration-200 ease-lagon motion-safe:active:scale-[0.94]",
);

const TabIcon = ({ icon: Icon }: { icon: ComponentType<{ className?: string }> }) => (
  <Icon className="size-5 shrink-0" />
);

const TabLabel = ({ active, children }: { active: boolean; children: ReactNode }) => (
  <span
    data-tab-label=""
    className={cn(
      "max-w-full",
      "truncate text-body-xs leading-none font-medium tracking-s",
      "transition-colors duration-200",
      active ? "text-primary-ink" : "text-muted-foreground",
    )}
  >
    {children}
  </span>
);

/** Grid column of each slot (the + sits in column 2). */
const SLOT_INDEX = { home: 0, reservations: 1, customers: 3, menu: 4 } as const;

/**
 * Elvis (elvis.15): room the pill leaves around the active tab's icon and
 * label, the room "Startseite" has in its column on a 390-px phone. A label
 * that fills its column ("Reservierungen", truncated) had none and sat off
 * centre: the pill now widens to keep the room, centred on what is drawn, never
 * narrower than the column and never into the +'s notch (NOTCH_CLEAR_X from the
 * island's middle; the notch is a 34-px circle, the pill's corners 26 px).
 */
const PILL_ROOM_X = 10;
const NOTCH_CLEAR_X = 32;

/** Left and right of the label's drawn text, ellipsis included when truncated. */
const drawnTextExtent = (label: HTMLElement): { left: number; right: number } | null => {
  const box = label.getBoundingClientRect();
  const text = label.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE || box.width === 0) return null;
  const range = document.createRange();
  range.selectNodeContents(text);
  const full = range.getBoundingClientRect();
  if (full.right <= box.right + 0.5) return { left: full.left, right: full.right };
  // Truncated: the characters that fit with the ellipsis, then the ellipsis.
  const cs = getComputedStyle(label);
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return { left: box.left, right: box.right };
  ctx.font = cs.font;
  const spacing = parseFloat(cs.letterSpacing) || 0;
  const ellipsis = ctx.measureText("\u2026").width + spacing;
  const length = text.textContent?.length ?? 0;
  let right = box.left;
  for (let i = 0; i < length; i += 1) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const charRight = range.getBoundingClientRect().right;
    if (charRight + ellipsis > box.right + 0.5) break;
    right = charRight;
  }
  return { left: box.left, right: Math.min(box.right, right + ellipsis) };
};

export const MobileTabBar = ({
  reservationLimits,
  visibleMenuItems = null,
}: {
  reservationLimits: LimitStatus;
  /** Elvis: Menuerechte des Mitglieds; null = alles. */
  visibleMenuItems?: readonly string[] | null;
}) => {
  const t = useTranslations("dashboard");
  const pathname = usePathname();
  const router = useRouter();
  const { openMobile, setOpenMobile } = useSidebar();
  const { pendingCount } = useReservationPolling();
  const share = useStoreShare();
  const [createOpen, setCreateOpen] = useState(false);
  // Unsaved changes are saved or dropped before going elsewhere: the save bar
  // takes the island's place instead of piling on top of it.
  // A page whose own action bar is the useful one hides the island the same way.
  const pageHidesTabBar = useMobileTabBarHidden();
  const saveBarVisible = useSaveBarVisible() || pageHidesTabBar;
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const isAtReservationLimit = reservationLimits.isAtLimit;
  // The sidebar's "credits running low" dot, relayed on Menu (which opens it).
  const creditsAlert = aiCreditsAlert(useQuery(aiCreditsQueries.balance()).data) !== null;

  // Any page that is not one of the three tabs lives in "Menu": lighting it
  // up tells you where you are now that there is no breadcrumb of tabs.
  const onTab = TABS.some((tab) => isActivePath(pathname, tab.href));
  const menuActive = openMobile || !onTab;
  const activeKey = menuActive
    ? "menu"
    : (TABS.find((tab) => isActivePath(pathname, tab.href))?.key ?? "home");
  const activeIndex = SLOT_INDEX[activeKey];

  // Elvis (elvis.15): the pill measured on the active tab (see PILL_ROOM_X).
  // Until measured (first paint) it keeps the column it always had.
  const pillLayerRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef<Partial<Record<keyof typeof SLOT_INDEX, HTMLElement | null>>>({});
  const [pillBox, setPillBox] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const layer = pillLayerRef.current;
      const tab = tabRefs.current[activeKey];
      if (!layer || !tab) return;
      const base = layer.getBoundingClientRect();
      const box = tab.getBoundingClientRect();
      if (base.width === 0 || box.width === 0) return;
      // Icon and label: their union, the label clipped to the tab like its text.
      let contentLeft = Infinity;
      let contentRight = -Infinity;
      for (const el of tab.querySelectorAll<HTMLElement>("svg, [data-tab-label]")) {
        const r = el.hasAttribute("data-tab-label") ? drawnTextExtent(el) : el.getBoundingClientRect();
        if (!r || r.right <= r.left) continue;
        contentLeft = Math.min(contentLeft, Math.max(r.left, box.left));
        contentRight = Math.max(contentRight, Math.min(r.right, box.right));
      }
      // The moving box keeps its px-xxs inset: the visible pill is that much narrower.
      const inset = parseFloat(getComputedStyle(layer.firstElementChild ?? layer).paddingLeft) || 0;
      const column = base.width / 5;
      const content = contentRight > contentLeft ? contentRight - contentLeft : 0;
      const center = (contentRight > contentLeft ? (contentLeft + contentRight) / 2 : box.left + box.width / 2) - base.left;
      // Half the visible pill: the room around the content, at least the
      // column's, and short of the notch on either side of the island's middle.
      const middle = base.width / 2;
      const toNotch = center < middle ? middle - NOTCH_CLEAR_X - center : center - (middle + NOTCH_CLEAR_X);
      const half = Math.min(Math.max(column / 2 - inset, content / 2 + PILL_ROOM_X), Math.max(toNotch, column / 2 - inset));
      const width = 2 * (half + inset);
      setPillBox({ left: center - width / 2, width });
    };
    measure();
    // The label's width depends on the web font: measure again once it is in.
    let live = true;
    void document.fonts?.ready.then(() => live && measure());
    window.addEventListener("resize", measure);
    return () => {
      live = false;
      window.removeEventListener("resize", measure);
    };
  }, [activeKey, saveBarVisible]);

  const handleCreateReservation = () => {
    setCreateOpen(false);
    if (isAtReservationLimit) {
      setShowUpgradeModal(true);
      return;
    }
    router.push("/dashboard/reservations/new?source=dashboard_header");
  };

  // The sheet's choices: white pills with the hairline on the stone sheet.
  const createItem =
    "flex min-h-12 w-full items-center gap-l corner-full bg-card px-xl text-left text-body-m font-medium shadow-hairline outline-hidden transition-colors focus-visible:ring-ring focus-visible:ring-2 active:bg-accent [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";

  return (
    <>
      {/* The page fades out at the foot of the screen, under the island. A
          fixed layer of its own, filled with the page's ground and faded by a
          mask (not a gradient): Safari (iOS 26) paints the strip under its
          floating toolbar with the `background-color` of the fixed element
          on the screen's bottom edge, so a transparent one leaves it grey. */}
      {!saveBarVisible && (
        <span
          aria-hidden
          className="bg-background pointer-events-none fixed inset-x-0 bottom-0 z-30 h-(--dashboard-tabbar-h) [mask-image:linear-gradient(to_top,#000,rgb(0_0_0/0.9)_55%,transparent)] md:hidden"
        />
      )}
      {/* A floating island, fixed above the screen's edge: the page scrolls
          on under it. The + sits in a notch cut into the island's top edge. */}
      <nav
        // Without the attribute `--dashboard-tabbar-h` falls back to 0, so the
        // save bar and the page's bottom padding drop to the screen's edge.
        data-mobile-tabbar={saveBarVisible ? undefined : ""}
        hidden={saveBarVisible}
        aria-label={t("navigation.menu")}
        className={cn(
          "fixed inset-x-(--space-l) bottom-[max(env(safe-area-inset-bottom,0px),10px)] z-30 h-16",
          "md:hidden",
        )}
      >
        <div className="relative h-16 w-full">
          {/* The island: a white pill, notched for the +. Its edge is the
              hairline of the back office's white pills plus the soft neutral
              lift of what floats, drawn as drop-shadows on a wrapper so they
              follow the notch (a box-shadow would ignore the mask). */}
          <div
            aria-hidden
            className="absolute inset-0 [filter:drop-shadow(0_0_0.5px_oklch(0_0_0/0.32))_drop-shadow(0_8px_20px_oklch(0_0_0/0.08))] dark:[filter:drop-shadow(0_0_0.5px_oklch(1_0_0/0.32))_drop-shadow(0_8px_20px_oklch(0_0_0/0.5))]"
          >
            <div className="bg-card size-full corner-full [mask-image:radial-gradient(circle_34px_at_50%_6px,transparent_33.5px,#000_34px)] [-webkit-mask-image:radial-gradient(circle_34px_at_50%_6px,transparent_33.5px,#000_34px)]" />
          </div>

          <div className="relative grid h-full grid-cols-5 items-stretch px-s py-s">
            {/* The current tab's stone pill, gliding from tab to tab. */}
            <span ref={pillLayerRef} aria-hidden className="pointer-events-none absolute inset-1.5">
              <span
                className={cn(
                  "absolute inset-y-0 left-0",
                  "px-xxs",
                  pillBox ? "transition-[transform,width]" : "w-1/5 transition-transform",
                  "ease-lagon duration-300",
                  "motion-reduce:transition-none",
                )}
                style={
                  pillBox
                    ? { width: pillBox.width, transform: `translateX(${pillBox.left}px)` }
                    : { transform: `translateX(${activeIndex * 100}%)` }
                }
              >
                <span className="bg-muted block size-full corner-full" />
              </span>
            </span>

            {TABS.slice(0, 2).filter((tab) => visibleMenuItems === null || visibleMenuItems.includes(tab.key)).map((tab) => {
              const active = activeKey === tab.key;
              return (
                <Link
                  key={tab.key}
                  ref={(el) => {
                    tabRefs.current[tab.key] = el;
                  }}
                  href={tab.href}
                  aria-current={isActivePath(pathname, tab.href) ? "page" : undefined}
                  data-active={active || undefined}
                  className={tabClassName}
                >
                  <span className="relative">
                    <TabIcon icon={tab.icon} />
                    {tab.key === "reservations" && pendingCount > 0 && (
                      <Badge
                        size="count"
                        variant="notification"
                        className="absolute -top-1.5 left-[calc(100%-7px)]"
                      >
                        {pendingCount}
                        <span className="sr-only">
                          {t("sidebar.pendingRequests", { count: pendingCount })}
                        </span>
                      </Badge>
                    )}
                  </span>
                  <TabLabel active={active}>{t(`navigation.${tab.key}`)}</TabLabel>
                </Link>
              );
            })}

            {/* The notch's column: the + floats above it. */}
            <span aria-hidden />

            {TABS.slice(2).filter((tab) => visibleMenuItems === null || visibleMenuItems.includes(tab.key)).map((tab) => {
              const active = activeKey === tab.key;
              return (
                <Link
                  key={tab.key}
                  ref={(el) => {
                    tabRefs.current[tab.key] = el;
                  }}
                  href={tab.href}
                  aria-current={isActivePath(pathname, tab.href) ? "page" : undefined}
                  data-active={active || undefined}
                  className={tabClassName}
                >
                  <TabIcon icon={tab.icon} />
                  <TabLabel active={active}>{t(`navigation.${tab.key}`)}</TabLabel>
                </Link>
              );
            })}

            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={openMobile}
              ref={(el) => {
                tabRefs.current.menu = el;
              }}
              data-active={menuActive || undefined}
              onClick={() => setOpenMobile(true)}
              className={tabClassName}
            >
              <span className="relative">
                <TabIcon icon={MenuLineIcon} />
                {creditsAlert && (
                  <Badge
                    aria-hidden
                    dot
                    size="count"
                    variant="notification"
                    className="absolute -top-0.5 -right-0.5"
                  />
                )}
              </span>
              <TabLabel active={menuActive}>{t("navigation.menu")}</TabLabel>
              {creditsAlert && <span className="sr-only">{t("sidebar.aiCreditsLow")}</span>}
            </button>
          </div>

          {/* The notch is filled with the page's ground, so the page never
              shows through around the +: it reads as a clean cut-out. */}
          <span
            aria-hidden
            className="bg-background absolute -top-[27px] left-1/2 size-[68px] -translate-x-1/2 corner-full"
          />

          {/* The desktop "Nouvelle réservation" button, resting in the notch:
              the main action's ink disc, flat, with the soft neutral lift of
              what floats. */}
          <button
            type="button"
            aria-label={t("headerMenu.create")}
            aria-haspopup="dialog"
            aria-expanded={createOpen}
            onClick={() => setCreateOpen(true)}
            className="bg-primary text-primary-foreground hover:bg-primary-hover shadow-raised focus-visible:ring-ring focus-visible:ring-offset-background ease-lagon absolute -top-5 left-1/2 flex size-[54px] -translate-x-1/2 items-center justify-center corner-full outline-hidden transition-[background-color,scale] duration-200 focus-visible:ring-2 focus-visible:ring-offset-2 motion-safe:active:scale-[0.94]"
          >
            <Plus
              className={cn(
                "ease-lagon size-6 transition-transform duration-300",
                createOpen && "rotate-45",
              )}
              strokeWidth={2}
            />
          </button>
        </div>
      </nav>

      {/* The ⌄ menu of the desktop "Nouvelle réservation" button, same entries
          in the same order, as a sheet a thumb can reach. */}
      <Drawer open={createOpen} onOpenChange={setCreateOpen} position="bottom">
        <DrawerPopup
          showHandle={false}
          className="bg-sidebar after:bg-sidebar corner-t-xl edge-t-none px-l pt-m pb-[calc(env(safe-area-inset-bottom,0px)+--spacing(6))] md:hidden"
        >
          <span aria-hidden className="bg-border mx-auto mb-l h-1.5 w-9 corner-full" />
          <DrawerTitle className="px-s pb-m text-body-m font-heavy">
            {t("headerMenu.create")}
          </DrawerTitle>
          <div className="grid gap-xs">
            <button
              type="button"
              onClick={handleCreateReservation}
              className={cn(
                createItem,
                // The main action: the ink pill, as in the desktop header.
                !isAtReservationLimit &&
                  "bg-primary text-primary-foreground active:bg-primary-hover shadow-none [&>svg]:text-primary-foreground",
              )}
            >
              {isAtReservationLimit ? <Lock /> : <Plus />}
              {t("sidebar.newReservation")}
            </button>
            {/* Elvis (elvis.15): die freie Rechnung, mit demselben Menuerecht wie die Seite. */}
            {(visibleMenuItems === null || visibleMenuItems.includes("invoices")) && (
              <Link
                href="/dashboard/invoices/new"
                onClick={() => setCreateOpen(false)}
                className={createItem}
              >
                <FilePlus />
                {t("invoices.newInvoice")}
              </Link>
            )}
            <Link
              href="/dashboard/products/new"
              onClick={() => setCreateOpen(false)}
              className={createItem}
            >
              <PackagePlus />
              {t("headerMenu.newProduct")}
            </Link>
            <Link
              href="/dashboard/customers/new"
              onClick={() => setCreateOpen(false)}
              className={createItem}
            >
              <UserPlus />
              {t("headerMenu.newCustomer")}
            </Link>
            {share.url && (
              <>
                <span aria-hidden className="bg-border mx-m my-xs h-px" />
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    share.open();
                  }}
                  className={createItem}
                >
                  <Share2 />
                  {t("headerMenu.shareStore")}
                </button>
              </>
            )}
          </div>
        </DrawerPopup>
      </Drawer>

      <UpgradeModal
        open={showUpgradeModal}
        onOpenChange={setShowUpgradeModal}
        limitType="reservations"
        currentCount={reservationLimits.current}
        limit={reservationLimits.limit || 10}
      />
    </>
  );
};
