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

  const [existingUser] = await getUser(invitation.data.email);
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
