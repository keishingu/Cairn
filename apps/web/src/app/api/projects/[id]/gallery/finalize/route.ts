// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import { postProjectUpdateMessage } from '@/lib/chat/post-project-update-message'
import { projectUpdateChange } from '@/lib/chat/project-update-message'
import { getAuthContext } from '@/lib/get-auth-context'
import { resolveUploadEntitlements } from '@/lib/billing/entitlements'
import {
  assertOriginalStorageAllowed,
  ORIGINAL_UPLOAD_ENTITLEMENT_ERROR,
} from '@/lib/billing/original-storage'
import { requireProjectAccess } from '@/lib/permissions'
import { recordStorageUsageDelta } from '@/lib/billing/storage-usage'
import { GALLERY_BUCKET, GALLERY_ORIGINALS_BUCKET } from '@/lib/gallery-upload'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { CONTENT_MISMATCH_ERROR, readStorageObjectHead, verifiedMimeType } from '@/lib/attachments/verify-content'

type RouteContext = { params: Promise<{ id: string }> }

interface FinalizeBody {
  uploadId?: unknown
  takenAt?: unknown
  latitude?: unknown
  longitude?: unknown
}

interface StorageObject {
  size: number
}

async function readStorageObject(
  bucket: string,
  storagePath: string,
): Promise<StorageObject | null> {
  const slash = storagePath.lastIndexOf('/')
  const folder = storagePath.slice(0, slash)
  const objectName = storagePath.slice(slash + 1)
  const supabase = createServiceRoleClient()
  const { data, error } = await supabase.storage.from(bucket).list(folder, { search: objectName })
  if (error) throw error
  const object = data?.find((item) => item.name === objectName)
  const size = object?.metadata?.['size']
  return typeof size === 'number' ? { size } : null
}

export async function POST(req: Request, { params }: RouteContext) {
  const { id: projectId } = await params
  const { ctx, error } = await getAuthContext()
  if (error) return error

  let body: FinalizeBody
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 })
  }

  if (typeof body.uploadId !== 'string') {
    return NextResponse.json({ error: 'アップロード確定情報が不正です' }, { status: 400 })
  }

  // 型検証後にローカル定数へ固定する。transaction のクロージャ内でも型を安全に保つため。
  const uploadId = body.uploadId

  try {
    const { db, files, galleryItems, projects, uploadRequests } = await import('@cairn/db')
    const { and, eq } = await import('drizzle-orm')
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.workspaceId, ctx.workspaceId)))
      .limit(1)
    if (!project) return new NextResponse(null, { status: 404 })

    const forbidden = await requireProjectAccess(ctx.workspaceId, ctx.userId, projectId, ctx.role)
    if (forbidden) return forbidden

    const [request] = await db
      .select({
        id: uploadRequests.id,
        fileName: uploadRequests.fileName,
        derivedMimeType: uploadRequests.derivedMimeType,
        originalMimeType: uploadRequests.originalMimeType,
        derivedStoragePath: uploadRequests.derivedStoragePath,
        originalStoragePath: uploadRequests.originalStoragePath,
        expiresAt: uploadRequests.expiresAt,
        finalizedAt: uploadRequests.finalizedAt,
        fileId: uploadRequests.fileId,
      })
      .from(uploadRequests)
      .where(
        and(
          eq(uploadRequests.id, uploadId),
          eq(uploadRequests.workspaceId, ctx.workspaceId),
          eq(uploadRequests.projectId, projectId),
          eq(uploadRequests.requestedBy, ctx.userId),
        ),
      )
      .limit(1)
    if (!request) {
      return NextResponse.json(
        { error: 'アップロードの有効期限が切れたか、見つかりません' },
        { status: 404 },
      )
    }

    const derivedStoragePath = request.derivedStoragePath
    const originalStoragePath = request.originalStoragePath
    const fileName = request.fileName
    const derivedMimeType = request.derivedMimeType
    const originalMimeType = request.originalMimeType

    const toResponse = async (fileId: string, status: 200 | 201) => {
      const [item] = await db
        .select({
          id: galleryItems.id,
          takenAt: galleryItems.takenAt,
          createdAt: galleryItems.createdAt,
        })
        .from(galleryItems)
        .where(eq(galleryItems.fileId, fileId))
        .limit(1)
      if (!item) {
        return NextResponse.json(
          { error: '確定済みアップロードの情報が見つかりません' },
          { status: 409 },
        )
      }
      const supabase = createServiceRoleClient()
      const {
        data: { publicUrl },
      } = supabase.storage.from(GALLERY_BUCKET).getPublicUrl(derivedStoragePath)
      return NextResponse.json(
        {
          id: item.id,
          fileId,
          publicUrl,
          takenAt: item.takenAt?.toISOString() ?? null,
          createdAt: item.createdAt.toISOString(),
        },
        { status },
      )
    }

    if (request.finalizedAt && request.fileId) return toResponse(request.fileId, 200)

    if (request.expiresAt <= new Date()) {
      const supabase = createServiceRoleClient()
      const [{ error: derivedError }, originalResult] = await Promise.all([
        supabase.storage.from(GALLERY_BUCKET).remove([derivedStoragePath]),
        originalStoragePath
          ? supabase.storage.from(GALLERY_ORIGINALS_BUCKET).remove([originalStoragePath])
          : Promise.resolve({ error: null }),
      ])
      if (derivedError || originalResult.error) {
        console.error('[/api/projects/[id]/gallery/finalize] expired upload cleanup failed:', {
          derivedError,
          originalError: originalResult.error,
        })
        return NextResponse.json(
          { error: '期限切れアップロードの削除に失敗しました' },
          { status: 500 },
        )
      }
      await db.delete(uploadRequests).where(eq(uploadRequests.id, request.id))
      return NextResponse.json({ error: 'アップロードURLの有効期限が切れました' }, { status: 410 })
    }

    // 署名付きURLの発行後に残高・購読状態が変わる可能性があるため、原本を登録する直前にも再確認する。
    if (originalStoragePath) {
      const entitlements = await resolveUploadEntitlements(ctx.workspaceId, ctx.userId)
      if (!entitlements.rights.canUploadOriginal) {
        return NextResponse.json(
          { error: 'オリジナルを保存するには、残高のある有効な支援が必要です' },
          { status: 403 },
        )
      }
    }

    const [derived, original] = await Promise.all([
      readStorageObject(GALLERY_BUCKET, derivedStoragePath),
      originalStoragePath
        ? readStorageObject(GALLERY_ORIGINALS_BUCKET, originalStoragePath)
        : Promise.resolve(null),
    ])
    if (!derived || (originalStoragePath && !original)) {
      return NextResponse.json(
        { error: 'アップロードされたファイルが見つかりません' },
        { status: 400 },
      )
    }

    // 中身が画像でないものは、誰でも URL で開けるギャラリーに残さない
    const supabase = createServiceRoleClient()
    const [derivedHead, originalHead] = await Promise.all([
      readStorageObjectHead(supabase, GALLERY_BUCKET, derivedStoragePath),
      originalStoragePath
        ? readStorageObjectHead(supabase, GALLERY_ORIGINALS_BUCKET, originalStoragePath)
        : Promise.resolve(null),
    ])
    if (
      !verifiedMimeType(derivedHead, derivedMimeType) ||
      (originalHead && !verifiedMimeType(originalHead, originalMimeType ?? derivedMimeType))
    ) {
      const removals = await Promise.all([
        supabase.storage.from(GALLERY_BUCKET).remove([derivedStoragePath]),
        originalStoragePath
          ? supabase.storage.from(GALLERY_ORIGINALS_BUCKET).remove([originalStoragePath])
          : Promise.resolve({ error: null }),
      ])
      const removeError = removals.find((result) => result.error)?.error
      if (removeError) throw removeError
      return NextResponse.json({ error: CONTENT_MISMATCH_ERROR }, { status: 400 })
    }

    const takenAt = typeof body.takenAt === 'string' ? new Date(body.takenAt) : null
    const latitude = typeof body.latitude === 'string' ? body.latitude : null
    const longitude = typeof body.longitude === 'string' ? body.longitude : null
    const finalized = await (async () => {
      try {
        return await db.transaction(async (tx) => {
          const [lockedRequest] = await tx
            .select({
              id: uploadRequests.id,
              fileName: uploadRequests.fileName,
              derivedMimeType: uploadRequests.derivedMimeType,
              originalMimeType: uploadRequests.originalMimeType,
              derivedStoragePath: uploadRequests.derivedStoragePath,
              originalStoragePath: uploadRequests.originalStoragePath,
              expiresAt: uploadRequests.expiresAt,
              finalizedAt: uploadRequests.finalizedAt,
              fileId: uploadRequests.fileId,
            })
            .from(uploadRequests)
            .where(
              and(
                eq(uploadRequests.id, uploadId),
                eq(uploadRequests.workspaceId, ctx.workspaceId),
                eq(uploadRequests.projectId, projectId),
                eq(uploadRequests.requestedBy, ctx.userId),
              ),
            )
            .for('update')
            .limit(1)
          if (!lockedRequest) throw new Error('upload request disappeared before finalization')
          if (lockedRequest.finalizedAt && lockedRequest.fileId) {
            return { fileId: lockedRequest.fileId, reused: true }
          }
          if (lockedRequest.expiresAt <= new Date()) {
            throw new Error('upload request expired before finalization')
          }

          if (originalStoragePath) {
            // 原本を登録する直前に、精算後の残高・支援状態を同じトランザクションで再確認する
            await assertOriginalStorageAllowed(tx, ctx.workspaceId, ctx.userId)
          }

          const [file] = await tx
            .insert(files)
            .values({
              workspaceId: ctx.workspaceId,
              projectId,
              uploadedBy: ctx.userId,
              storagePath: originalStoragePath,
              derivedStoragePath,
              fileName,
              mimeType: originalMimeType ?? derivedMimeType,
              derivedMimeType,
              fileSize: original?.size ?? null,
              derivedFileSize: derived.size,
              fileType: 'image',
            })
            .returning()
          if (!file) throw new Error('files insert returned no rows')

          const [item] = await tx
            .insert(galleryItems)
            .values({
              projectId,
              uploadedBy: ctx.userId,
              fileId: file.id,
              takenAt,
              latitude,
              longitude,
            })
            .returning()
          if (!item) throw new Error('gallery_items insert returned no rows')

          await recordStorageUsageDelta(
            ctx.workspaceId,
            {
              originalBytes: original?.size ?? 0,
              derivedBytes: derived.size,
            },
            tx,
          )
          await tx
            .update(uploadRequests)
            .set({ fileId: file.id, finalizedAt: new Date() })
            .where(eq(uploadRequests.id, lockedRequest.id))
          return { fileId: file.id, reused: false }
        })
      } catch (transactionError) {
        const supabase = createServiceRoleClient()
        await Promise.all([
          supabase.storage.from(GALLERY_BUCKET).remove([derivedStoragePath]),
          originalStoragePath
            ? supabase.storage.from(GALLERY_ORIGINALS_BUCKET).remove([originalStoragePath])
            : undefined,
        ])
        throw transactionError
      }
    })()

    // 再送で既に確定済みだった場合は、同じ写真を二度知らせない
    if (!finalized.reused) {
      await postProjectUpdateMessage({
        projectId,
        actorId: ctx.userId,
        changes: [projectUpdateChange.galleryAdded()],
      })
    }

    return toResponse(finalized.fileId, finalized.reused ? 200 : 201)
  } catch (err) {
    if (err instanceof Error && err.message === ORIGINAL_UPLOAD_ENTITLEMENT_ERROR) {
      return NextResponse.json(
        { error: 'オリジナルを保存するには、残高のある有効な支援が必要です' },
        { status: 403 },
      )
    }
    console.error('[/api/projects/[id]/gallery/finalize POST]', err)
    return NextResponse.json({ error: 'アップロードの確定に失敗しました' }, { status: 500 })
  }
}
