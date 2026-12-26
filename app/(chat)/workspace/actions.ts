"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspaceRole } from "@/lib/auth/workspace";
import {
  addWorkspaceMember,
  createWorkspaceInvitation,
  getUser,
  getWorkspaceForUser,
  updateWorkspaceMemberRole,
  updateWorkspaceName,
} from "@/lib/db/queries";
import { withRequestTenantAction } from "@/lib/db/request-tenant";
import { getLang } from "@/lib/i18n";
import {
  acceptInvitation,
  dispatchInvitation,
  invitationConsentRequired,
  invitationMailEnabled,
} from "@/lib/workspace/invitation-mail";
import { WORKSPACE_NAME_MAX, WORKSPACE_NAME_MIN } from "@/lib/workspace-name";

const workspaceNameSchema = z
  .string()
  .trim()
  .min(WORKSPACE_NAME_MIN)
  .max(WORKSPACE_NAME_MAX);
const invitationSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["admin", "member"]),
});

// The form records the workspace rendered to the user. Membership and role still
// come from the authenticated server context; the form can only confirm, never
// select, the target of a mutation. A stale explicit cookie must not fall back.
async function requireDisplayedAdminWorkspace(formData: FormData) {
  const context = await requireWorkspaceRole("admin");
  if (!context) {
    return null;
  }
  const displayed = formData.getAll("displayedOrganizationId");
  const selected = (await cookies()).get("active-workspace")?.value;
  if (
    displayed.length !== 1 ||
    displayed[0] !== context.organizationId ||
    (selected !== undefined && selected !== context.organizationId)
  ) {
    redirect("/workspace?workspaceAction=selection-changed");
  }
  return context;
}

async function renameWorkspaceImpl(formData: FormData) {
  const context = await requireDisplayedAdminWorkspace(formData);
  const name = workspaceNameSchema.safeParse(formData.get("name"));

  if (!context || !name.success) {
    return;
  }

  await updateWorkspaceName({
    organizationId: context.organizationId,
    name: name.data,
  });
  revalidatePath("/workspace");
}

async function inviteWorkspaceMemberImpl(formData: FormData) {
  const context = await requireDisplayedAdminWorkspace(formData);
  const invitation = invitationSchema.safeParse({
    email: formData.get("email"),
    role: formData.get("role"),
  });

  if (!context || !invitation.success) {
    return;
  }

  const [existingUser] = invitationConsentRequired()
    ? []
    : await getUser(invitation.data.email);
  if (existingUser) {
    await addWorkspaceMember({
      organizationId: context.organizationId,
      userId: existingUser.id,
      role: invitation.data.role,
    });
    revalidatePath("/workspace");
    return;
  }

  await createWorkspaceInvitation({
    organizationId: context.organizationId,
    invitedBy: context.user.id,
    ...invitation.data,
  });
  revalidatePath("/workspace");
}

async function switchWorkspaceImpl(formData: FormData) {
  const context = await requireWorkspaceRole("member");
  const organizationId = formData.get("organizationId");
  if (!context || typeof organizationId !== "string") {
    return;
  }

  const workspace = await getWorkspaceForUser(context.user.id, organizationId);
  if (!workspace) {
    return;
  }

  const cookieStore = await cookies();
  cookieStore.set("active-workspace", workspace.id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  redirect("/workspace");
}

async function changeWorkspaceMemberRoleImpl(formData: FormData) {
  const context = await requireDisplayedAdminWorkspace(formData);
  const userId = formData.get("userId");
  const role = formData.get("role");

  if (
    !context ||
    typeof userId !== "string" ||
    (role !== "admin" && role !== "member")
  ) {
    return;
  }

  await updateWorkspaceMemberRole({
    organizationId: context.organizationId,
    userId,
    role,
  });
  revalidatePath("/workspace");
}

// Tenant-scoped actions: each mutation runs inside the caller's tenant transaction.
export const renameWorkspace = withRequestTenantAction(renameWorkspaceImpl);
export const inviteWorkspaceMember = withRequestTenantAction(
  inviteWorkspaceMemberImpl
);
export const switchWorkspace = withRequestTenantAction(switchWorkspaceImpl);
export const changeWorkspaceMemberRole = withRequestTenantAction(
  changeWorkspaceMemberRoleImpl
);

// The database claim commits before the external mail operation.
export async function sendWorkspaceInvitation(formData: FormData) {
  const context = await requireDisplayedAdminWorkspace(formData);
  if (
    context?.role !== "owner" ||
    context.user.type !== "regular" ||
    !invitationMailEnabled()
  ) {
    return;
  }
  const revision = z
    .object({
      invitationId: z.string().uuid(),
      role: z.enum(["admin", "member"]),
      expiresAt: z.string().datetime(),
    })
    .safeParse({
      invitationId: formData.get("invitationId"),
      role: formData.get("role"),
      expiresAt: formData.get("expiresAt"),
    });
  if (!revision.success) {
    return;
  }
  const result = await dispatchInvitation({
    ...revision.data,
    organizationId: context.organizationId,
    userId: context.user.id,
    lang: await getLang(),
  }).catch(() => "unconfirmed");
  redirect(`/workspace?workspaceAction=${result}`);
}

export async function acceptWorkspaceInvitation(formData: FormData) {
  const context = await requireWorkspaceRole("member");
  const receipt = z.string().uuid().safeParse(formData.get("receipt"));
  if (
    context?.user.type !== "regular" ||
    !receipt.success ||
    !invitationMailEnabled()
  ) {
    return;
  }
  const accepted = await acceptInvitation(context.user.id, receipt.data).catch(
    () => false
  );
  revalidatePath("/workspace");
  redirect(
    accepted
      ? "/workspace?workspaceAction=joined"
      : "/workspace?workspaceAction=unavailable"
  );
}
