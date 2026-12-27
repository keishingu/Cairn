// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { ProfileAttributeColor, ProjectTagDto } from '@cairn/shared'
import { fetchWithAuth } from '@/lib/fetch-with-auth'
import { projectQueryKeys } from './use-projects'

const API = '/api/projects/tags'

async function request(url: string, init: RequestInit | undefined, fallback: string) {
  const response = await (init ? fetchWithAuth(url, init) : fetchWithAuth(url))
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(body?.error ?? fallback)
  }
  return response
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

// 名前・色の変更と削除は、プロジェクト側の表示にも及ぶ
function invalidateTags(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: projectQueryKeys.tags })
  void queryClient.invalidateQueries({ queryKey: projectQueryKeys.all })
}

export function useProjectTags() {
  return useQuery<ProjectTagDto[]>({
    queryKey: projectQueryKeys.tags,
    queryFn: async () => {
      const response = await request(API, undefined, 'タグを取得できませんでした')
      return response.json() as Promise<ProjectTagDto[]>
    },
  })
}

export function useCreateProjectTag() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { name: string; color: ProfileAttributeColor }) => {
      await request(API, jsonInit('POST', input), 'タグを追加できませんでした')
    },
    onSuccess: () => invalidateTags(queryClient),
  })
}

export function useUpdateProjectTag(tagId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { name: string; color: ProfileAttributeColor }) => {
      await request(`${API}/${tagId}`, jsonInit('PATCH', input), 'タグを更新できませんでした')
    },
    onSuccess: () => invalidateTags(queryClient),
  })
}

export function useDeleteProjectTag(tagId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await request(`${API}/${tagId}`, { method: 'DELETE' }, 'タグを削除できませんでした')
    },
    onSuccess: () => invalidateTags(queryClient),
  })
}
