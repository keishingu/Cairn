// Copyright 2026 Cairn Contributors
// SPDX-License-Identifier: Apache-2.0

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { ProfileAttributeColor, ProjectTagDto } from '@cairn/shared'
import { useT } from '@/components/locale-provider'
import { fetchWithAuth } from '@/lib/fetch-with-auth'
import { projectQueryKeys } from './use-projects'

const API = '/api/projects/tags'

type Translate = ReturnType<typeof useT>

// API のエラー文は日本語固定、通信エラーはブラウザの英文なので、どちらも表示言語の文言へ置き換える
async function request(t: Translate, url: string, init: RequestInit | undefined, fallback: string) {
  const response = await (init ? fetchWithAuth(url, init) : fetchWithAuth(url)).catch(() => null)
  if (!response?.ok) {
    throw new Error(t(response?.status === 409 ? 'A tag with this name already exists' : fallback))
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
  const t = useT()
  return useQuery<ProjectTagDto[]>({
    queryKey: projectQueryKeys.tags,
    queryFn: async () => {
      const response = await request(t, API, undefined, 'Could not load tags')
      return response.json() as Promise<ProjectTagDto[]>
    },
  })
}

export function useCreateProjectTag() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { name: string; color: ProfileAttributeColor }) => {
      await request(t, API, jsonInit('POST', input), 'Could not add')
    },
    onSuccess: () => invalidateTags(queryClient),
  })
}

export function useUpdateProjectTag(tagId: string) {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { name: string; color: ProfileAttributeColor }) => {
      await request(t, `${API}/${tagId}`, jsonInit('PATCH', input), 'Could not update')
    },
    onSuccess: () => invalidateTags(queryClient),
  })
}

export function useDeleteProjectTag(tagId: string) {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await request(t, `${API}/${tagId}`, { method: 'DELETE' }, 'Could not delete')
    },
    onSuccess: () => invalidateTags(queryClient),
  })
}
