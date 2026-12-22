// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

export async function getInviteInfo(token: string) {
  const { db } = await import('@cairn/db')
  const { workspaceInvites, workspaces, profiles, projects } = await import('@cairn/db')
  const { eq, and, or, isNull, gt } = await import('drizzle-orm')

  const now = new Date()

  const [invite] = await db
    .select({
      role: workspaceInvites.role,
      expiresAt: workspaceInvites.expiresAt,
      maxUses: workspaceInvites.maxUses,
      useCount: workspaceInvites.useCount,
      projectId: workspaceInvites.projectId,
      workspaceName: workspaces.name,
      createdByName: profiles.displayName,
    })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaceInvites.workspaceId, workspaces.id))
    .innerJoin(profiles, eq(workspaceInvites.createdBy, profiles.id))
    .where(
      and(
        eq(workspaceInvites.token, token),
        or(isNull(workspaceInvites.expiresAt), gt(workspaceInvites.expiresAt, now)),
      )
    )
    .limit(1)

  if (!invite) {
    return { status: 404, error: 'Invalid or expired invite' } as const
  }

  if (invite.maxUses !== null && invite.useCount >= invite.maxUses) {
    return { status: 410, error: 'Invite link has reached its usage limit' } as const
  }

  let projectName: string | null = null
  if (invite.projectId) {
    const [project] = await db
      .select({ title: projects.title })
      .from(projects)
      .where(eq(projects.id, invite.projectId))
      .limit(1)
    projectName = project?.title ?? null
  }

  return {
    status: 200,
    info: {
      workspaceName: invite.workspaceName,
      createdByName: invite.createdByName,
      role: invite.role,
      expiresAt: invite.expiresAt?.toISOString() ?? null,
      projectName,
    },
  } as const
}
