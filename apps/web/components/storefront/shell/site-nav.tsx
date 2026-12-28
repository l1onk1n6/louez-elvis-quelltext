"use client";

import { ChevronDownIcon, MenuIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  Sheet,
  SheetClose,
  SheetPanel,
  SheetPopup,
  SheetTitle,
  SheetTrigger,
  buttonVariants,
} from "@louez/ui";
import { cn } from "@louez/utils";

import {
  isSiteNavGroup,
  type ResolvedSiteNav,
  type ResolvedSiteNavEntry,
} from "@/lib/storefront/site-nav";

const linkClassName =
  "flex h-10 items-center rounded-full px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

interface SiteNavProps {
  nav: ResolvedSiteNav;
}

/**
 * The website's menu bar, from `lg` up: entries side by side, the vehicles as
 * a drop-down, then the primary "book now" button. The links leave this host
 * for the website, so they are plain anchors.
 */
export const SiteNavDesktop = ({ nav }: SiteNavProps) => {
  const t = useTranslations("storefront.header");

  return (
    <nav
      aria-label={t("menu")}
      data-slot="store-header-site-nav"
      className="hidden items-center gap-0.5 lg:order-2 lg:ms-2 lg:flex"
    >
      {nav.items.map((item) =>
        isSiteNavGroup(item) ? (
          <Menu key={item.id}>
            <MenuTrigger className={cn(linkClassName, "gap-1")}>
              {t(`siteNav.${item.labelKey}`)}
              <ChevronDownIcon aria-hidden className="size-4 text-muted-foreground" />
            </MenuTrigger>
            <MenuPopup align="start" sideOffset={8} className="min-w-48 rounded-2xl">
              {item.children.map((child) => (
                <MenuItem
                  key={child.id}
                  className="min-h-10 px-3 sm:min-h-10"
                  render={<a href={child.href} />}
                >
                  {t(`siteNav.${child.labelKey}`)}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        ) : (
          <a key={item.id} href={item.href} className={linkClassName}>
            {t(`siteNav.${item.labelKey}`)}
          </a>
        ),
      )}
      <a
        href={nav.cta.href}
        className={cn(buttonVariants({ size: "lg" }), "ms-2 rounded-full px-5")}
      >
        {t(`siteNav.${nav.cta.labelKey}`)}
      </a>
    </nav>
  );
};

const MobileLink = ({
  entry,
  nested = false,
}: {
  entry: ResolvedSiteNavEntry;
  nested?: boolean;
}) => {
  const t = useTranslations("storefront.header");

  return (
    <SheetClose
      render={
        <a
          href={entry.href}
          className={cn(
            "flex min-h-12 items-center rounded-xl px-3 text-base font-medium text-foreground hover:bg-muted",
            nested && "ms-4 text-muted-foreground",
          )}
        />
      }
    >
      {t(`siteNav.${entry.labelKey}`)}
    </SheetClose>
  );
};

/** The same entries as a list in a side sheet, below `lg`. */
export const SiteNavMobile = ({ nav }: SiteNavProps) => {
  const t = useTranslations("storefront.header");

  return (
    <Sheet>
      <SheetTrigger
        aria-label={t("menu")}
        className="flex size-12 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:hidden"
      >
        <MenuIcon aria-hidden className="size-5" />
      </SheetTrigger>
      <SheetPopup side="left">
        <div className="px-6 pt-6 pb-2">
          <SheetTitle>{t("menu")}</SheetTitle>
        </div>
        <SheetPanel>
          <nav aria-label={t("menu")} className="flex flex-col gap-1">
            {nav.items.map((item) =>
              isSiteNavGroup(item) ? (
                <div key={item.id} className="flex flex-col gap-1">
                  <p className="px-3 pt-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    {t(`siteNav.${item.labelKey}`)}
                  </p>
                  {item.children.map((child) => (
                    <MobileLink key={child.id} entry={child} nested />
                  ))}
                </div>
              ) : (
                <MobileLink key={item.id} entry={item} />
              ),
            )}
            <a
              href={nav.cta.href}
              className={cn(buttonVariants({ size: "xl" }), "mt-4 w-full rounded-full")}
            >
              {t(`siteNav.${nav.cta.labelKey}`)}
            </a>
          </nav>
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
};
