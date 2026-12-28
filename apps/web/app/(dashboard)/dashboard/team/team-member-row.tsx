"use client";

import { useState } from "react";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { MoreHorizontal, UserMinusIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import type { TeamMember } from "@louez/api/contracts/team";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogIcon,
  AlertDialogTitle,
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  toastManager,
} from "@louez/ui";
import { MEMBER_NEVER_MENUS, TEAM_MENU_KEYS, type TeamMenuKey } from "@louez/utils";

import { UserAvatar } from "@/components/dashboard/shared/user-avatar";
import { orpc } from "@/lib/orpc/react";

import { TeamRow } from "./team-row";
import { teamErrorKey } from "./util.team-errors";

interface TeamMemberRowProps {
  member: TeamMember;
  isCurrentUser?: boolean;
  canManageMembers: boolean;
  /** Elvis: Rollen wechseln (owner, admin). */
  canManageRoles?: boolean;
  /** Elvis: Menuerechte setzen (owner, admin). */
  canManageMenu?: boolean;
  readOnly?: boolean;
}

export const TeamMemberRow = ({
  member,
  isCurrentUser = false,
  canManageMembers,
  canManageRoles = false,
  canManageMenu = false,
  readOnly = false,
}: TeamMemberRowProps) => {
  const t = useTranslations("dashboard.team");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const tNavigation = useTranslations("dashboard.navigation");
  const isOwner = member.role === "owner";
  const isAdmin = member.role === "admin";
  const displayName = member.name || member.email;
  // The server refuses both anyway; the menu only offers what can succeed.
  const canRemove = canManageMembers && !isOwner && !isCurrentUser;
  // Elvis: Rollen und Menuerechte (owner/admin), nie an sich selbst.
  const canChangeRole = canManageRoles && !isCurrentUser;
  const canConfigureMenus = canManageMenu && member.role === "member";
  const [menuEditorOpen, setMenuEditorOpen] = useState(false);
  const [selectedMenus, setSelectedMenus] = useState<string[]>(
    member.menuPermissions ?? ["home", "reservations"],
  );
  const menuKeys = TEAM_MENU_KEYS.filter((key) => !MEMBER_NEVER_MENUS.includes(key));
  const menuLabel = (key: TeamMenuKey) =>
    t.has(`menu.${key}`) ? t(`menu.${key}`) : tNavigation.has(key) ? tNavigation(key) : key;
  const showError = (error: unknown) => {
    const { scope, key } = teamErrorKey(error);
    toastManager.add({
      title: scope === "team" && t.has(key) ? t(key) : tErrors("generic"),
      type: "error",
    });
  };
  const roleMutation = useMutation(
    orpc.dashboard.team.setMemberRole.mutationOptions({
      onSuccess: () => {
        toastManager.add({ title: t("roleUpdated"), type: "success" });
        router.refresh();
      },
      onError: showError,
    }),
  );
  const menusMutation = useMutation(
    orpc.dashboard.team.setMemberMenus.mutationOptions({
      onSuccess: () => {
        setMenuEditorOpen(false);
        toastManager.add({ title: t("menuPermissionsSaved"), type: "success" });
        router.refresh();
      },
      onError: showError,
    }),
  );

  const removeMutation = useMutation(
    orpc.dashboard.team.removeMember.mutationOptions({
      onSuccess: () => {
        setConfirmOpen(false);
        toastManager.add({ title: t("memberRemoved"), type: "success" });
        router.refresh();
      },
      onError: (error) => {
        const { scope, key } = teamErrorKey(error);
        toastManager.add({
          title: scope === "team" && t.has(key) ? t(key) : tErrors("generic"),
          type: "error",
        });
      },
    }),
  );

  const joinedOn = t("addedOn", {
    date: format.dateTime(new Date(member.joinedAt), {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
  });

  return (
    <>
      <TeamRow
        avatar={<UserAvatar src={member.imageUrl} seed={member.userId} size={36} />}
        title={
          <>
            {displayName}
            {isCurrentUser && (
              <span className="text-muted-foreground font-regular"> · {t("you")}</span>
            )}
          </>
        }
        meta={
          <>
            {member.name && (
              <>
                {/* Own line on a narrow card; joined by a dot on a wide one. */}
                <span className="max-w-full truncate max-@md/team:basis-full">{member.email}</span>
                <span aria-hidden className="hidden @md/team:inline">
                  ·
                </span>
              </>
            )}
            <span>{joinedOn}</span>
          </>
        }
        status={
          isOwner || isAdmin ? (
            <Badge variant="progress" className="text-body-s">
              {t(isOwner ? "ownerBadge" : "adminBadge")}
            </Badge>
          ) : (
            <Badge variant="tertiary" className="text-body-s">
              {t("memberBadge")}
            </Badge>
          )
        }
        menu={
          (canRemove || canChangeRole || canConfigureMenus) && (
            <DropdownMenu modal={readOnly ? false : undefined}>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={
                      readOnly ||
                      removeMutation.isPending ||
                      roleMutation.isPending ||
                      menusMutation.isPending
                    }
                    aria-label={t("actionsFor", { name: displayName })}
                  />
                }
              >
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canConfigureMenus && (
                  <DropdownMenuItem onClick={() => !readOnly && setMenuEditorOpen((open) => !open)}>
                    {t("configureMenus")}
                  </DropdownMenuItem>
                )}
                {canChangeRole &&
                  (["member", "admin", "owner"] as const)
                    .filter((role) => role !== member.role)
                    .map((role) => (
                      <DropdownMenuItem
                        key={role}
                        onClick={() => !readOnly && roleMutation.mutate({ id: member.id, role })}
                      >
                        {t(
                          role === "member"
                            ? "memberBadge"
                            : role === "admin"
                              ? "adminBadge"
                              : "ownerBadge",
                        )}
                      </DropdownMenuItem>
                    ))}
                {canRemove && (canChangeRole || canConfigureMenus) && <DropdownMenuSeparator />}
                {canRemove && (
                  <DropdownMenuItem
                    className="text-destructive"
                    onClick={() => !readOnly && setConfirmOpen(true)}
                  >
                    {t("removeMember")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      />

      {menuEditorOpen && canConfigureMenus && (
        <div className="bg-muted mx-xl mb-l p-l corner-l sm:mx-xxl">
          <p className="mb-s text-body-m font-medium">{t("menuPermissionsTitle")}</p>
          <div className="grid gap-s sm:grid-cols-2">
            {menuKeys.map((key) => (
              <label key={key} className="flex items-center gap-s text-body-m">
                <Checkbox
                  checked={selectedMenus.includes(key)}
                  onCheckedChange={(checked) =>
                    setSelectedMenus((current) =>
                      checked === true
                        ? [...new Set([...current, key])]
                        : current.filter((item) => item !== key),
                    )
                  }
                  disabled={readOnly || menusMutation.isPending}
                />
                {menuLabel(key)}
              </label>
            ))}
          </div>
          <div className="mt-l flex justify-end gap-s">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setMenuEditorOpen(false)}
              disabled={menusMutation.isPending}
            >
              {t("cancel")}
            </Button>
            <Button
              size="sm"
              isPending={menusMutation.isPending}
              disabled={readOnly}
              onClick={() =>
                menusMutation.mutate({
                  id: member.id,
                  menus: selectedMenus.filter((key): key is TeamMenuKey =>
                    (TEAM_MENU_KEYS as readonly string[]).includes(key),
                  ),
                })
              }
            >
              {t("saveMenuPermissions")}
            </Button>
          </div>
        </div>
      )}

      {canRemove && (
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogIcon tone="destructive">
                <UserMinusIcon />
              </AlertDialogIcon>
              <AlertDialogTitle>{t("removeConfirmTitle", { name: displayName })}</AlertDialogTitle>
              <AlertDialogDescription>{t("removeConfirmDescription")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter variant="stacked">
              <AlertDialogClose render={<Button type="button" variant="ghost" size="lg" />}>
                {tCommon("cancel")}
              </AlertDialogClose>
              <Button
                type="button"
                variant="destructive"
                size="xl"
                isPending={removeMutation.isPending}
                onClick={() => removeMutation.mutate({ id: member.id })}
              >
                {t("removeMember")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
};
