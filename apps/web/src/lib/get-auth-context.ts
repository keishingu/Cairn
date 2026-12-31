// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server'
import type { User } from '@supabase/supabase-js'
import { headers, cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { checkAccessToken, verifyAccessToken } from './auth-jwt'
import { isCrossOriginRequest } from './request-origin'
import type { WorkspaceRole } from './access/membership'
import { readHostCookie } from '@cairn/shared'
import { WORKSPACE_COOKIE } from './workspace-cookie'
import {
  API_TOKEN_PREFIX,
  ApiTokenError,
  apiTokenAllows,
  isApiTokenAccessEnabled,
  verifyApiToken,
  type ApiTokenScope,
} from './api-tokens'
import { OAUTH_ACCESS_TOKEN_PREFIX } from './mcp-oauth'
import { getVerifiedMcpRequest } from './mcp-request-context'

export { WORKSPACE_COOKIE } from './workspace-cookie'

// 所属とセッションの再照合を省略してよい時間。非活性化・退出・ログアウトの遮断は最大この秒数遅れる。
// 毎回 DB を待つと、Fluid のプロビジョンドメモリが I/O 待ちのあいだ課金され続ける。
export const MEMBERSHIP_RECHECK_TTL_MS = 30_000
// cookie が無いリクエストが、どの workspace を候補にするかのヒント。再照合の省略には使わない。
const MEMBERSHIP_HINT_TTL_MS = 5 * 60 * 1000

function isElevatedRole(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin'
}

const workspaceCache = new Map<
  string,
  { workspaceId: string; role: WorkspaceRole; freshUntil: number; hintExpiresAt: number }
>()

export interface AuthContext {
  userId: string
  workspaceId: string
  // 再照合した active membership のロール。ルート側はこれを使い、
  // requireWorkspace* / getWorkspaceRole の二重照会を避ける（P2）。
  role: WorkspaceRole
}

type AuthResult =
  | { ctx: AuthContext; error: null }
  | { ctx: null; error: ReturnType<typeof NextResponse.json> }

type UserResult =
  | { userId: string; user: User; error: null }
  | { userId: null; user: null; error: ReturnType<typeof NextResponse.json> }

/**
 * Authorization ヘッダの Bearer トークン、なければ Cookie セッションを
 * JWT ローカル検証（可能な場合）して認証済みユーザー ID とセッション ID を返す。
 * Cookie はブラウザが自動で送るため、別サイトのページからのリクエストは認証しない（CSRF 対策）。
 */
async function getAuthenticatedSession(
  requestHeaders: Headers,
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<{ userId: string; sessionId: string } | null> {
  const authorization = requestHeaders.get('Authorization')
  const bearerToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined
  if (!bearerToken && isCrossOriginRequest(requestHeaders)) return null
  const { userId, sessionId } = await checkAccessToken(supabase.auth, bearerToken)
  // セッション ID が無いとログアウト済みかを確かめられないため、認証しない
  return userId && sessionId ? { userId, sessionId } : null
}

/**
 * ワークスペース所属を問わずユーザー認証だけを行う（招待受け入れ等で使用）。
 * Authサーバーへ再照合し、アカウント削除後も有効期限内のJWTだけで操作できないようにする。
 * getUser() の戻り値からは外部アプリのトークン（client_id 付き）を見分けられないため、
 * Bearer・Cookie のどちらの経路でも先に verifyAccessToken で検証してから再照合する。
 */
export async function getAuthUser(authorization?: string | null): Promise<UserResult> {
  const supabase = await createClient()
  const requestHeaders = await headers()
  const header = authorization ?? requestHeaders.get('Authorization')
  const bearerToken = header?.startsWith('Bearer ') ? header.slice(7) : undefined

  const verifiedUserId =
    !bearerToken && isCrossOriginRequest(requestHeaders)
      ? null
      : await verifyAccessToken(supabase.auth, bearerToken)
  if (!verifiedUserId) {
    return { userId: null, user: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }

  const { data: { user }, error } = await supabase.auth.getUser(bearerToken)
  if (error || !user) {
    return { userId: null, user: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  return { userId: user.id, user, error: null }
}

export const VIEWER_WRITE_FORBIDDEN_MESSAGE = '閲覧専用メンバーはこの操作を実行できません'

export interface AuthContextOptions {
  allowApiToken?: boolean
  requiredApiTokenScope?: ApiTokenScope
  // 閲覧専用（viewer）にも通す。GET と、既読・個人設定など本人にしか影響しない操作だけが付ける。
  // 既定は拒否なので、書き込みルートを足したときに付け忘れても viewer は書き込めない。
  allowViewer?: boolean
}

export async function getAuthContext(options?: AuthContextOptions): Promise<AuthResult> {
  const result = await resolveAuthContext(options)
  if (result.ctx?.role === 'viewer' && !options?.allowViewer) {
    return {
      ctx: null,
      error: NextResponse.json({ error: VIEWER_WRITE_FORBIDDEN_MESSAGE }, { status: 403 }),
    }
  }
  return result
}

function sessionEnded(): AuthResult {
  return { ctx: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
}

async function resolveAuthContext(options?: AuthContextOptions): Promise<AuthResult> {
  const supabase = await createClient()
  const headersList = await headers()
  const authorization = headersList.get('Authorization')

  const bearerToken = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null
  if (bearerToken?.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
    const verified = getVerifiedMcpRequest()
    if (
      !options?.allowApiToken ||
      !verified ||
      verified.rawToken !== bearerToken ||
      verified.expiresAt <= new Date()
    ) {
      return { ctx: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
    }
    if (!apiTokenAllows(verified.scope, options.requiredApiTokenScope ?? 'read')) {
      return {
        ctx: null,
        error: NextResponse.json(
          { error: 'OAuth token does not have the required scope' },
          { status: 403 },
        ),
      }
    }
    return {
      ctx: {
        userId: verified.userId,
        workspaceId: verified.workspaceId,
        role: verified.role,
      },
      error: null,
    }
  }

  if (bearerToken?.startsWith(API_TOKEN_PREFIX)) {
    if (!options?.allowApiToken || !isApiTokenAccessEnabled()) {
      return { ctx: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
    }
    try {
      const verified = await verifyApiToken(bearerToken, {
        requiredScope: options.requiredApiTokenScope ?? 'read',
      })
      return {
        ctx: {
          userId: verified.userId,
          workspaceId: verified.workspaceId,
          role: verified.role,
        },
        error: null,
      }
    } catch (error) {
      if (error instanceof ApiTokenError) {
        return {
          ctx: null,
          error: NextResponse.json({ error: error.message }, { status: error.status }),
        }
      }
      console.error('[getAuthContext] API token verification failed:', error)
      return {
        ctx: null,
        error: NextResponse.json({ error: 'Internal server error' }, { status: 500 }),
      }
    }
  }

  const session = await getAuthenticatedSession(headersList, supabase)
  if (!session) {
    return { ctx: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  const { userId, sessionId } = session

  const cookieStore = await cookies()
  const requestedWorkspaceId = headersList.get('X-Cairn-Workspace-Id')
  const preferredWorkspaceId =
    requestedWorkspaceId ?? readHostCookie((name) => cookieStore.get(name)?.value, WORKSPACE_COOKIE) ?? null

  // freshUntil 以内は active membership の再照合を省略する（最大 MEMBERSHIP_RECHECK_TTL_MS の遮断遅延）。
  // それを過ぎたあとも hintExpiresAt までは、cookie が無いときの候補 workspace にだけ使う。
  // ログアウト済みのセッションが、同じ人の別セッションの照合結果で通らないよう、セッションごとに分ける。
  const cacheKey = preferredWorkspaceId ? `${sessionId}:${preferredWorkspaceId}` : sessionId
  const now = Date.now()
  const cached = workspaceCache.get(cacheKey)
  // owner / admin は管理操作の判定に ctx.role が使われるため、降格をすぐ効かせるよう毎回再照合する。
  // 省略するのは member / viewer / guest だけ（昇格の反映が遅れるのは権限が狭い側なので許容する）。
  if (cached && cached.freshUntil > now && !isElevatedRole(cached.role)) {
    return {
      ctx: { userId, workspaceId: cached.workspaceId, role: cached.role },
      error: null,
    }
  }
  const cachedWorkspaceId = cached && cached.hintExpiresAt > now ? cached.workspaceId : null

  try {
    const { db } = await import('@cairn/db')
    const { activeWorkspaceMembers } = await import('@cairn/db')
    const { eq, and, sql } = await import('drizzle-orm')

    // JWT はログアウト後も期限まで署名検証を通るため、Supabase Auth にセッションが残っているかを確かめる
    const sessionActive = sql<boolean>`exists (
      select 1 from auth.sessions s
      where s.id = ${sessionId}::uuid
        and s.user_id = ${userId}::uuid
        and (s.not_after is null or s.not_after > now())
    )`

    // role とセッションの有効性も同じクエリで取得する（1 往復のまま。ルート側の二重照会を無くすため）
    const findActiveMembership = async (workspaceId?: string) => {
      const conditions = [eq(activeWorkspaceMembers.userId, userId)]
      if (workspaceId) conditions.push(eq(activeWorkspaceMembers.workspaceId, workspaceId))
      const [row] = await db
        .select({
          workspaceId: activeWorkspaceMembers.workspaceId,
          role: activeWorkspaceMembers.role,
          sessionActive,
        })
        .from(activeWorkspaceMembers)
        .where(and(...conditions))
        .limit(1)
      return row ?? null
    }

    // TTL を過ぎた候補は active membership として引き直す。無効なら他の active 所属へ落とす。
    const workspaceCandidate = preferredWorkspaceId ?? cachedWorkspaceId
    if (workspaceCandidate) {
      const preferred = await findActiveMembership(workspaceCandidate)
      if (preferred && !preferred.sessionActive) return sessionEnded()
      if (preferred) {
        workspaceCache.set(cacheKey, {
          workspaceId: preferred.workspaceId,
          role: preferred.role,
          freshUntil: Date.now() + MEMBERSHIP_RECHECK_TTL_MS,
          hintExpiresAt: Date.now() + MEMBERSHIP_HINT_TTL_MS,
        })
        return {
          ctx: { userId, workspaceId: preferred.workspaceId, role: preferred.role },
          error: null,
        }
      }
      // 候補が無効（非活性化・退出済み等）→ active 所属へフォールバック
    }

    const member = await findActiveMembership()
    if (!member) {
      return {
        ctx: null,
        error: NextResponse.json({ error: 'No workspace found' }, { status: 403 }),
      }
    }

    if (!member.sessionActive) return sessionEnded()

    // cookie が無い bearer-only request が別 request の cookie 選択を継承しないよう、
    // cookie の有無で cache key を分けて書く
    workspaceCache.set(cacheKey, {
      workspaceId: member.workspaceId,
      role: member.role,
      freshUntil: Date.now() + MEMBERSHIP_RECHECK_TTL_MS,
      hintExpiresAt: Date.now() + MEMBERSHIP_HINT_TTL_MS,
    })
    return { ctx: { userId, workspaceId: member.workspaceId, role: member.role }, error: null }
  } catch (err) {
    console.error('[getAuthContext] DB query failed:', err)
    return {
      ctx: null,
      error: NextResponse.json({ error: 'Internal server error' }, { status: 500 }),
    }
  }
}
