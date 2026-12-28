import {
  db,
  lockStoreRow,
  markStore,
  storeInvitations,
  storeMembers,
  users,
  type Transaction,
} from "@louez/db";
import type { MemberRole } from "@louez/utils";
import { and, count, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { elvisTeamErrors, teamErrors, type TeamMember } from "../contracts/team";
import type { ApiPorts } from "../platform/ports";
import { normalizeEmail } from "./team";

/**
 * Elvis: was das Team in elvis.9 konnte und v3 nicht kennt -- Rollen
 * wechseln (owner/admin/member), Menuerechte je Mitglied setzen, ein Konto
 * mit Startpasswort direkt anlegen (Wanderungen 0086/0090). Nur ueber die
 * Dashboard-Sitzung erreichbar (routers/dashboard/team.ts, `actors:
 * ["session"]`); die Rechte prueft der Aufrufer dort.
 */

const memberColumns = {
  id: storeMembers.id,
  userId: storeMembers.userId,
  name: users.name,
  email: users.email,
  imageUrl: users.image,
  role: storeMembers.role,
  menuPermissions: storeMembers.menuPermissions,
  joinedAt: storeMembers.createdAt,
};

type Executor = Transaction | typeof db;

async function readMember(executor: Executor, storeId: string, id: string): Promise<TeamMember> {
  const [member] = await executor
    .select(memberColumns)
    .from(storeMembers)
    .innerJoin(users, eq(users.id, storeMembers.userId))
    .where(and(eq(storeMembers.id, id), eq(storeMembers.storeId, storeId)))
    .limit(1);
  if (!member) throw teamErrors.memberNotFound(id);
  return member;
}

/**
 * Eine Rolle wechseln. Niemand aendert die eigene Rolle; der Laden behaelt
 * immer mindestens einen Inhaber.
 */
export async function setMemberRole(
  caller: { storeId: string; userId: string },
  input: { id: string; role: Exclude<MemberRole, "platform_admin"> },
): Promise<TeamMember> {
  return db.transaction(async (tx) => {
    await lockStoreRow(tx, caller.storeId);
    const member = await readMember(tx, caller.storeId, input.id);
    if (member.role === input.role) return member;
    if (member.userId === caller.userId) throw elvisTeamErrors.cannotChangeOwnRole(input.id);
    if (member.role === "owner") {
      const [owners] = await tx
        .select({ count: count() })
        .from(storeMembers)
        .where(and(eq(storeMembers.storeId, caller.storeId), eq(storeMembers.role, "owner")));
      if ((owners?.count ?? 0) <= 1) throw elvisTeamErrors.mustKeepOwner(input.id);
    }
    await tx
      .update(storeMembers)
      .set({ role: input.role, updatedAt: new Date() })
      .where(and(eq(storeMembers.id, input.id), eq(storeMembers.storeId, caller.storeId)));
    // Die Abrechnungs-Momentaufnahme fuehrt die Inhaber (wie team.ts beim
    // Beitritt eines Inhabers): wird jemand Inhaber oder hoert auf, es zu sein,
    // in derselben Transaktion markieren.
    if (member.role === "owner" || input.role === "owner") await markStore(tx, caller.storeId);
    return readMember(tx, caller.storeId, input.id);
  });
}

/** Die Menuerechte eines Mitglieds setzen (nur Rolle `member`). */
export async function setMemberMenus(
  caller: { storeId: string },
  input: { id: string; menus: readonly string[] },
): Promise<TeamMember> {
  return db.transaction(async (tx) => {
    await lockStoreRow(tx, caller.storeId);
    const member = await readMember(tx, caller.storeId, input.id);
    if (member.role !== "member") throw elvisTeamErrors.menusOnlyForMembers(input.id);
    await tx
      .update(storeMembers)
      .set({ menuPermissions: [...new Set(input.menus)], updatedAt: new Date() })
      .where(and(eq(storeMembers.id, input.id), eq(storeMembers.storeId, caller.storeId)));
    return readMember(tx, caller.storeId, input.id);
  });
}

/** Wie ein Konto angelegt wird: Better Auth in der App, im Test ersetzt. */
export type SignUpEmail = (body: { name: string; email: string; password: string }) => Promise<{ userId: string }>;

async function defaultSignUp(body: { name: string; email: string; password: string }) {
  const { authInstance } = await import("@louez/auth");
  const result = await authInstance.api.signUpEmail({ body });
  return { userId: result.user.id };
}

/**
 * Ein Teammitglied direkt mit Konto anlegen, wie elvis.9: hat die Adresse
 * schon ein Konto, wird es sofort Mitglied; sonst entsteht ein Konto mit dem
 * Startpasswort des Inhabers. Eine kurzlebige Einladung oeffnet dafuer die
 * Registrierungssperre der Einzelinstallation (packages/auth, `user.create`)
 * und wird danach als angenommen verbucht.
 */
export async function createMemberAccount(
  caller: { storeId: string; userId: string; ports: Pick<ApiPorts, "team"> },
  input: { email: string; name: string; password: string },
  signUp: SignUpEmail = defaultSignUp,
): Promise<{ outcome: "created" | "added"; member: TeamMember }> {
  const email = normalizeEmail(input.email);
  await assertSeat(caller);

  const existing = await db.query.users.findFirst({
    where: eq(users.email, email),
    columns: { id: true },
  });
  if (existing) {
    const id = await db.transaction(async (tx) => {
      await lockStoreRow(tx, caller.storeId);
      const [already] = await tx
        .select({ id: storeMembers.id })
        .from(storeMembers)
        .where(and(eq(storeMembers.storeId, caller.storeId), eq(storeMembers.userId, existing.id)))
        .limit(1);
      if (already) throw teamErrors.alreadyMember(email);
      const memberId = nanoid();
      await tx.insert(storeMembers).values({
        id: memberId,
        storeId: caller.storeId,
        userId: existing.id,
        role: "member",
        addedBy: caller.userId,
      });
      return memberId;
    });
    return { outcome: "added", member: await readMember(db, caller.storeId, id) };
  }

  // Eine aeltere offene Einladung der Adresse weicht der neuen.
  await db
    .update(storeInvitations)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(storeInvitations.storeId, caller.storeId),
        eq(storeInvitations.email, email),
        eq(storeInvitations.status, "pending"),
      ),
    );
  const invitationId = nanoid();
  await db.insert(storeInvitations).values({
    id: invitationId,
    storeId: caller.storeId,
    email,
    role: "member",
    token: nanoid(32),
    invitedBy: caller.userId,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  let userId: string;
  try {
    ({ userId } = await signUp({ name: input.name, email, password: input.password }));
  } catch (error) {
    await db.delete(storeInvitations).where(eq(storeInvitations.id, invitationId));
    console.error("Elvis: team account creation failed:", error);
    throw elvisTeamErrors.accountCreationFailed();
  }

  const memberId = nanoid();
  await db.transaction(async (tx) => {
    await lockStoreRow(tx, caller.storeId);
    await tx
      .update(storeInvitations)
      .set({ status: "accepted", acceptedAt: new Date() })
      .where(eq(storeInvitations.id, invitationId));
    await tx.insert(storeMembers).values({
      id: memberId,
      storeId: caller.storeId,
      userId,
      role: "member",
      addedBy: caller.userId,
    });
  });
  return { outcome: "created", member: await readMember(db, caller.storeId, memberId) };
}

async function assertSeat(caller: { storeId: string; ports: Pick<ApiPorts, "team"> }) {
  const [[row], limit] = await Promise.all([
    db
      .select({ count: count() })
      .from(storeMembers)
      .where(and(eq(storeMembers.storeId, caller.storeId), eq(storeMembers.role, "member"))),
    caller.ports.team ? caller.ports.team.collaboratorLimit(caller.storeId) : Promise.resolve(null),
  ]);
  const current = row?.count ?? 0;
  if (limit !== null && current >= limit) {
    throw teamErrors.limitReached({ current, limit, canAddMember: false });
  }
}
