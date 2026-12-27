import React from 'react'
import {
  CHAT_LIST_SECTION_SORTS,
  CHAT_LIST_SORT_LABELS,
  DEFAULT_CHAT_LIST_SORTS,
  FEATURE_FLAGS,
  type ChatListSection,
  type ChatListSort,
  chatUnreadDisplay,
  latestMessageAt,
  sortChatList,
  workspaceChannelDeleteCopy,
} from '@cairn/shared'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useProjectChannels } from '../../../hooks/use-projects'
import { useOfflineRead } from '../../../hooks/use-offline-read'
import { useHoldOtaReload } from '../../../hooks/use-ota-foreground-update'
import { OfflineBanner } from '../../../components/offline-banner'
import { oldestSyncedAt } from '../../../lib/offline-cache'
import type { ProjectChannelDto } from '../../../hooks/use-projects'
import {
  useCreateWorkspaceChannel,
  useCreateWorkspaceDm,
  useCreateChannelThread,
  useDeleteWorkspaceChannel,
  usePatchProjectMilestone,
  useRenameWorkspaceChannel,
  useSetWorkspaceChannelArchived,
  useWorkspaceChannels,
  useWorkspaceDms,
  useWorkspaceMembers,
} from '../../../hooks/use-chat-channels'
import type { DmChannelDto, WorkspaceChannelDto } from '../../../hooks/use-chat-channels'
import type { ThemePalette } from '../../../lib/theme'
import { formatChannelPeriod } from '../../../lib/channel-period'
import { haptics } from '../../../lib/haptics'
import { firstParam } from '../../../lib/quick-actions'
import { useAppAppearance } from '../../../components/appearance-provider'
import { NotificationButton } from '../../../components/native-app-header'
import { WorkspaceSwitcherButton } from '../../../components/workspace-switcher-button'
import { useMe } from '../../../hooks/use-account'
import { useChatListSorts } from '../../../hooks/use-chat-list-sort'
import { usePinnedProjectIds, useTogglePinProject } from '../../../hooks/use-pinned-projects'
import { useT } from '../../../components/locale-provider'
import { UserAvatar } from '../../../components/user-avatar'

type ChannelItemProps = {
  channel: ProjectChannelDto
  milestone?: boolean
  /** ピン留め中。並び順に関係なく先頭に固定されている理由を示す */
  pinned?: boolean
  onOpenActions?: () => void
}

function ChannelItem({ channel, milestone = false, pinned = false, onOpenActions }: ChannelItemProps) {
  const t = useT()
  const router = useRouter()
  const { palette } = useAppAppearance()
  const period = formatChannelPeriod(
    channel.startDate,
    channel.endDate,
    channel.startTime,
    channel.endTime,
  )
  const unread = chatUnreadDisplay(channel)
  return (
    <TouchableOpacity
      style={[
        styles.channelRow,
        milestone && styles.threadRow,
        { borderBottomColor: palette.divider },
      ]}
      onPress={() =>
        router.push({
          pathname: '/chats/[channelId]',
          params: {
            channelId: channel.channelId,
            channelName: milestone ? channel.channelName : channel.projectTitle,
            channelType: 'project',
            projectId: channel.projectId,
          },
        })
      }
      {...(onOpenActions
        ? {
            onLongPress: () => {
              haptics.longPressMenu()
              onOpenActions()
            },
            delayLongPress: 350,
            accessibilityHint: t('Long-press for the menu'),
          }
        : {})}
      activeOpacity={0.7}
    >
      <View
        style={[
          styles.channelIcon,
          milestone ? { backgroundColor: palette.card2 } : { backgroundColor: palette.accentSoft },
        ]}
      >
        <Text
          style={[
            styles.channelIconText,
            { color: milestone ? palette.text3 : palette.accentText },
          ]}
        >
          {milestone ? '┗' : '#'}
        </Text>
      </View>
      <View style={styles.channelCopy}>
        <Text style={[styles.channelName, unread.unread && styles.channelNameUnread, { color: unread.unread ? palette.text : channel.milestoneCompleted ? palette.text3 : palette.text2 }]} numberOfLines={1}>
          {milestone ? channel.channelName : channel.projectTitle}
        </Text>
        {period && (
          <Text style={[styles.projectTitle, { color: palette.text3 }]} numberOfLines={1}>
            {period}
          </Text>
        )}
      </View>
      {pinned && (
        <Ionicons name="pin" size={14} color={palette.text4} accessibilityLabel={t('Pinned')} />
      )}
      {unread.badgeCount > 0 && <UnreadBadge count={unread.badgeCount} palette={palette} />}
      <Ionicons name="chevron-forward" size={16} color={palette.text4} />
    </TouchableOpacity>
  )
}

function WorkspaceChannelItem({
  channel,
  thread = false,
  onOpenActions,
}: {
  channel: WorkspaceChannelDto
  thread?: boolean
  onOpenActions?: () => void
}) {
  const t = useT()
  const router = useRouter()
  const { palette } = useAppAppearance()
  const privateChannel = channel.isPrivate
  const unread = chatUnreadDisplay(channel)
  return (
    <TouchableOpacity
      style={[
        styles.channelRow,
        thread && styles.threadRow,
        { borderBottomColor: palette.divider },
      ]}
      onPress={() =>
        router.push({
          pathname: '/chats/[channelId]',
          params: {
            channelId: channel.id,
            channelName: channel.name ?? t('Channels'),
            channelType: 'workspace',
            isPrivate: channel.isPrivate ? '1' : '0',
          },
        })
      }
      {...(onOpenActions
        ? {
            onLongPress: () => {
              haptics.longPressMenu()
              onOpenActions()
            },
            delayLongPress: 350,
            accessibilityHint: t('Long-press for the menu'),
          }
        : {})}
      activeOpacity={0.7}
    >
      <View
        style={[
          styles.channelIcon,
          { backgroundColor: privateChannel ? palette.card2 : palette.accentSoft },
        ]}
      >
        {thread ? (
          <Text style={[styles.channelIconText, { color: palette.text3 }]}>┗</Text>
        ) : privateChannel ? (
          <Ionicons name="lock-closed-outline" size={17} color={palette.text3} />
        ) : (
          <Text style={[styles.channelIconText, { color: palette.accentText }]}>#</Text>
        )}
      </View>
      <Text
        style={[styles.channelName, unread.unread && styles.channelNameUnread, styles.rowLabel, { color: unread.unread ? palette.text : thread && channel.archived ? palette.text3 : palette.text2 }]}
        numberOfLines={1}
      >
        {channel.name ?? t('Untitled channel')}
      </Text>
      {unread.badgeCount > 0 && <UnreadBadge count={unread.badgeCount} palette={palette} />}
      <Ionicons name="chevron-forward" size={16} color={palette.text4} />
    </TouchableOpacity>
  )
}

function DirectMessageItem({ channel }: { channel: DmChannelDto }) {
  const router = useRouter()
  const { palette } = useAppAppearance()
  const unread = chatUnreadDisplay(channel, { directMessage: true })
  return (
    <TouchableOpacity
      style={[styles.channelRow, { borderBottomColor: palette.divider }]}
      onPress={() =>
        router.push({
          pathname: '/chats/[channelId]',
          params: {
            channelId: channel.id,
            channelName: channel.participantName,
            channelType: 'dm',
          },
        })
      }
      activeOpacity={0.7}
    >
      <UserAvatar name={channel.participantName} url={channel.participantAvatarUrl} size={36} />
      <Text
        style={[styles.channelName, unread.unread && styles.channelNameUnread, styles.rowLabel, { color: unread.unread ? palette.text : palette.text2 }]}
        numberOfLines={1}
      >
        {channel.participantName}
      </Text>
      {unread.badgeCount > 0 && <UnreadBadge count={unread.badgeCount} palette={palette} />}
      <Ionicons name="chevron-forward" size={16} color={palette.text4} />
    </TouchableOpacity>
  )
}

function UnreadBadge({ count, palette }: { count: number; palette: ThemePalette }) {
  return (
    <View style={[styles.badge, { backgroundColor: palette.accent }]}>
      <Text style={[styles.badgeText, { color: palette.onAccent }]}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  )
}

const NO_PINNED_PROJECTS: ReadonlySet<string> = new Set()

type RowActionTarget =
  | { type: 'project'; channel: ProjectChannelDto }
  | { type: 'milestone'; channel: ProjectChannelDto }
  | { type: 'workspace'; channel: WorkspaceChannelDto }

export default function ChatsScreen() {
  const t = useT()
  const router = useRouter()
  const navigation = useNavigation()
  const projectChannelsQuery = useProjectChannels()
  const { isFetching: isFetchingProjectChannels, refetch: refetchProjectChannels } =
    projectChannelsQuery
  const workspaceChannelsQuery = useWorkspaceChannels()
  const dmsQuery = useWorkspaceDms()
  const projectChannelsRead = useOfflineRead(
    { type: 'channel-list', kind: 'project' },
    projectChannelsQuery,
  )
  const workspaceChannelsRead = useOfflineRead(
    { type: 'channel-list', kind: 'workspace' },
    workspaceChannelsQuery,
  )
  const dmsRead = useOfflineRead({ type: 'channel-list', kind: 'dm' }, dmsQuery, FEATURE_FLAGS.dm)
  const channels = projectChannelsRead.data
  const workspaceChannels = workspaceChannelsRead.data
  const dms = dmsRead.data
  const membersQuery = useWorkspaceMembers()
  const createChannel = useCreateWorkspaceChannel()
  const createDm = useCreateWorkspaceDm()
  const createThread = useCreateChannelThread()
  const renameChannel = useRenameWorkspaceChannel()
  const deleteChannel = useDeleteWorkspaceChannel()
  const setChannelArchivedMutation = useSetWorkspaceChannelArchived()
  const patchMilestone = usePatchProjectMilestone()
  const meQuery = useMe()
  const me = meQuery.data
  const insets = useSafeAreaInsets()
  const { palette } = useAppAppearance()
  const [createMode, setCreateMode] = React.useState<'menu' | 'channel' | 'dm' | 'thread' | 'rename' | null>(
    null,
  )
  const [channelName, setChannelName] = React.useState('')
  const [privateChannel, setPrivateChannel] = React.useState(false)
  const [createError, setCreateError] = React.useState<string | null>(null)
  // チャンネル・スレッドの作成や名前の変更の入力はメモリにしか無い。開いている間は前面復帰時の更新の適用（再読み込み）を止める
  useHoldOtaReload(createMode !== null && createMode !== 'menu')
  const [rowActionTarget, setRowActionTarget] = React.useState<RowActionTarget | null>(null)
  const [threadParent, setThreadParent] = React.useState<WorkspaceChannelDto | null>(null)
  const [renamingChannel, setRenamingChannel] = React.useState<WorkspaceChannelDto | null>(null)
  const [expandedCompletedProjects, setExpandedCompletedProjects] = React.useState<Set<string>>(
    () => new Set(),
  )
  const [expandedArchivedThreads, setExpandedArchivedThreads] = React.useState<Set<string>>(
    () => new Set(),
  )
  const [showArchivedProjects, setShowArchivedProjects] = React.useState(false)
  const [chatListSorts, setChatListSort] = useChatListSorts()
  // 並び替えシートを開いているセクション（見出しのボタンから開く）
  const [sortSheetSection, setSortSheetSection] = React.useState<ChatListSection | null>(null)
  // サイドバー（WebView）のピン留めと同じデータ。取得に失敗したら一覧の上に出し、黙って未ピン扱いにしない
  const pinnedProjectsQuery = usePinnedProjectIds()
  const pinnedProjectIds = pinnedProjectsQuery.data ?? NO_PINNED_PROJECTS
  const togglePinProject = useTogglePinProject()
  const [showArchivedChannels, setShowArchivedChannels] = React.useState(false)
  const canCreateAdminResources = me?.wsRole === 'owner' || me?.wsRole === 'admin'
  const canManageChildChats = me?.wsRole != null && me.wsRole !== 'guest' && me.wsRole !== 'viewer'
  // 閲覧のみ（viewer）は DM も作れない（API が拒否する）
  const canCreateAnyChat = canCreateAdminResources || (FEATURE_FLAGS.dm && me?.wsRole !== 'viewer')

  // ホーム画面のクイックアクション「DM を送る」。開いたら params を消し、戻ってきたときに開き直さない
  const { dm: dmRequest, open: dmRequestKey } = useLocalSearchParams<{
    dm?: string | string[]
    open?: string | string[]
  }>()
  React.useEffect(() => {
    if (firstParam(dmRequest) !== '1' || !FEATURE_FLAGS.dm) return
    setCreateError(null)
    setCreateMode('dm')
    router.setParams({ dm: undefined, open: undefined })
  }, [dmRequest, dmRequestKey, router])

  React.useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      void Promise.all([
        refetchProjectChannels(),
        workspaceChannelsQuery.refetch(),
        dmsQuery.refetch(),
        // ピン留めは Realtime で届かないため、一覧に戻るたびに取り直す（WebView のサイドバーや別端末での変更）
        pinnedProjectsQuery.refetch(),
      ])
    })
    return unsubscribe
  }, [dmsQuery.refetch, navigation, pinnedProjectsQuery.refetch, refetchProjectChannels, workspaceChannelsQuery.refetch])
  // Web の ChannelList と同じく、通常チャンネルの直下に未完了マイルストーンを並べる。
  // 並び順は Web と同じ共通ロジック。ピン留めしたプロジェクトは先頭に固定する
  const { projectGroups, archivedProjects } = React.useMemo(() => {
    const active = (channels ?? []).filter((channel) => !channel.archived)
    const groups = active
      .filter((channel) => channel.milestoneId === null)
      .map((channel) => {
        const milestones = active.filter(
          (candidate) => candidate.projectId === channel.projectId && candidate.milestoneId !== null,
        )
        return {
          channel,
          activeMilestones: milestones.filter((candidate) => candidate.milestoneCompleted !== true),
          completedMilestones: milestones.filter((candidate) => candidate.milestoneCompleted === true),
          lastMessageAt: latestMessageAt(
            [channel, ...milestones].map((candidate) => candidate.lastMessageAt ?? null),
          ),
        }
      })
    return {
      projectGroups: sortChatList(groups, chatListSorts.projects, {
        name: (group) => group.channel.projectTitle,
        lastMessageAt: (group) => group.lastMessageAt,
        startDate: (group) => group.channel.startDate,
        pinned: (group) => pinnedProjectIds.has(group.channel.projectId),
      }),
      archivedProjects: (channels ?? []).filter(
        (channel) => channel.archived && channel.milestoneId === null,
      ),
    }
  }, [channels, chatListSorts.projects, pinnedProjectIds])
  // Web の ChannelList と同じく、アーカイブしたスレッドは親チャンネルの下に（既定は畳んで）並べ、
  // アーカイブ済みチャンネルは配下スレッドごと専用の欄に分ける。
  const { workspaceChannelGroups, archivedChannels } = React.useMemo(() => {
    const allChannels = workspaceChannels ?? []
    const parents = allChannels.filter((channel) => channel.parentChannelId == null)
    const groups = parents
      .filter((channel) => channel.archived !== true)
      .map((channel) => {
        const children = allChannels.filter((candidate) => candidate.parentChannelId === channel.id)
        return {
          channel,
          threads: children.filter((candidate) => candidate.archived !== true),
          archivedThreads: children.filter((candidate) => candidate.archived === true),
          lastMessageAt: latestMessageAt(
            [channel, ...children].map((candidate) => candidate.lastMessageAt ?? null),
          ),
        }
      })
    return {
      workspaceChannelGroups: sortChatList(groups, chatListSorts.channels, {
        name: (group) => group.channel.name ?? '',
        lastMessageAt: (group) => group.lastMessageAt,
      }),
      archivedChannels: parents.filter((channel) => channel.archived === true),
    }
  }, [workspaceChannels, chatListSorts.channels])
  const sortedDms = React.useMemo(
    () =>
      sortChatList(dms ?? [], chatListSorts.dms, {
        name: (dm) => dm.participantName,
        lastMessageAt: (dm) => dm.lastMessageAt ?? null,
      }),
    [dms, chatListSorts.dms],
  )

  const openChatTool = (path: string, title: string) => {
    router.push({ pathname: '/(app)/chat-tools', params: { path, title } })
  }

  const openCreateProject = () =>
    openChatTool('/chats?nativeAux=1&panel=create-project', t('Create project'))

  const openCreateMilestone = (channel: ProjectChannelDto) =>
    openChatTool(
      `/chats?nativeAux=1&panel=create-milestone&projectId=${encodeURIComponent(channel.projectId)}&projectTitle=${encodeURIComponent(channel.projectTitle)}`,
      t('Create milestone'),
    )

  const openEditMilestone = (channel: ProjectChannelDto) => {
    if (!channel.milestoneId) return
    openChatTool(
      `/chats?nativeAux=1&panel=edit-milestone&milestoneId=${encodeURIComponent(channel.milestoneId)}`,
      t('Edit milestone'),
    )
  }

  const toggleCompletedMilestones = (projectId: string) => {
    setExpandedCompletedProjects((current) => {
      const next = new Set(current)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  const toggleArchivedThreads = (channelId: string) => {
    setExpandedArchivedThreads((current) => {
      const next = new Set(current)
      if (next.has(channelId)) next.delete(channelId)
      else next.add(channelId)
      return next
    })
  }

  const renderThread = (thread: WorkspaceChannelDto) => (
    <WorkspaceChannelItem
      key={thread.id}
      channel={thread}
      thread
      {...(canManageChildChats
        ? { onOpenActions: () => setRowActionTarget({ type: 'workspace', channel: thread }) }
        : {})}
    />
  )

  const openRenameChannel = (channel: WorkspaceChannelDto) => {
    setRenamingChannel(channel)
    setRowActionTarget(null)
    setChannelName(channel.name ?? '')
    setCreateError(null)
    setCreateMode('rename')
  }

  const confirmDeleteChannel = (channel: WorkspaceChannelDto) => {
    const isThread = channel.parentChannelId != null
    const childThreadCount = (workspaceChannels ?? []).filter(
      (candidate) => candidate.parentChannelId === channel.id,
    ).length
    const copy = workspaceChannelDeleteCopy({
      name: channel.name,
      isThread,
      childThreadCount,
    })
    setRowActionTarget(null)
    Alert.alert(copy.title, copy.message, [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Delete it'),
        style: 'destructive',
        onPress: () => {
          deleteChannel.mutate(channel.id, {
            onError: (mutationError) =>
              Alert.alert(
                t('Could not delete it'),
                mutationError instanceof Error ? mutationError.message : t('Please try again.'),
              ),
          })
        },
      },
    ])
  }

  const setChannelArchived = (channel: WorkspaceChannelDto, archived: boolean) => {
    if (setChannelArchivedMutation.isPending) return
    setRowActionTarget(null)
    setChannelArchivedMutation.mutate(
      { channelId: channel.id, archived },
      {
        onError: (mutationError) =>
          Alert.alert(
            t('Could not update the archive'),
            mutationError instanceof Error ? mutationError.message : t('Please try again.'),
          ),
      },
    )
  }

  const setMilestoneCompleted = (channel: ProjectChannelDto, completed: boolean) => {
    if (!channel.milestoneId || patchMilestone.isPending) return
    if (!channel.milestoneUpdatedAt) {
      void refetchProjectChannels()
      setRowActionTarget(null)
      Alert.alert(t('Could not update the milestone'), t('This milestone was updated by someone else. Reload to continue.'))
      return
    }
    setRowActionTarget(null)
    patchMilestone.mutate(
      { projectId: channel.projectId, milestoneId: channel.milestoneId, completed, expectedUpdatedAt: channel.milestoneUpdatedAt },
      {
        onError: (mutationError) =>
          Alert.alert(
            t('Could not update the milestone'),
            mutationError instanceof Error && mutationError.message === 'milestone_conflict'
              ? t('This milestone was updated by someone else. Reload to continue.')
              : mutationError instanceof Error ? mutationError.message : t('Please try again.'),
          ),
      },
    )
  }

  const showingCachedLists =
    projectChannelsRead.stale || workspaceChannelsRead.stale || dmsRead.stale
  const listsSyncedAt = oldestSyncedAt([projectChannelsRead, workspaceChannelsRead, dmsRead])
  // 圏外の起動では /api/me を取れないため、キャッシュを見せるときはアカウント情報を待たない
  if (
    projectChannelsRead.loading ||
    workspaceChannelsRead.loading ||
    dmsRead.loading ||
    (meQuery.isLoading && !showingCachedLists)
  ) {
    return (
      <View style={[styles.center, { backgroundColor: palette.bg }]}>
        <ActivityIndicator size="large" color={palette.accent} />
      </View>
    )
  }

  const isRetrying =
    isFetchingProjectChannels ||
    workspaceChannelsQuery.isFetching ||
    dmsQuery.isFetching ||
    meQuery.isFetching
  const retryLists = () =>
    void Promise.all([
      refetchProjectChannels(),
      workspaceChannelsQuery.refetch(),
      dmsQuery.refetch(),
      meQuery.refetch(),
    ])
  const fetchError =
    projectChannelsRead.error ??
    workspaceChannelsRead.error ??
    dmsRead.error ??
    (me || showingCachedLists ? null : meQuery.error)
  if (fetchError) {
    return (
      <View style={[styles.center, { backgroundColor: palette.bg }]}>
        <Text style={[styles.errorText, { color: palette.redText }]}>{fetchError.message}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Reload chats')}
          disabled={isRetrying}
          onPress={retryLists}
          style={[styles.memberRetry, { borderColor: palette.border }]}
        >
          {isRetrying ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <Text style={[styles.memberRetryText, { color: palette.accentText }]}>{t('Retry')}</Text>
          )}
        </Pressable>
      </View>
    )
  }

  return (
    <View style={[styles.container, { backgroundColor: palette.bg, paddingTop: insets.top }]}>
      <View
        style={[
          styles.header,
          { backgroundColor: palette.card, borderBottomColor: palette.border },
        ]}
      >
        <WorkspaceSwitcherButton />
        <Text style={[styles.heading, { color: palette.text }]}>{t('Chats')}</Text>
        <View style={styles.headerActions}>
          <NotificationButton style={styles.headerAction} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Bookmarks')}
            style={styles.headerAction}
            onPress={() =>
              router.push({
                pathname: '/(app)/chat-tools',
                params: {
                  path: '/chats?nativeAux=1&panel=bookmarks',
                  title: t('Bookmarks'),
                },
              })
            }
          >
            <Ionicons name="bookmark-outline" size={18} color={palette.text3} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Search all channels')}
            style={styles.headerAction}
            onPress={() =>
              router.push({
                pathname: '/(app)/chat-tools',
                params: {
                  path: '/chats?nativeAux=1&panel=global-search',
                  title: t('Search all channels'),
                },
              })
            }
          >
            <Ionicons name="search-outline" size={19} color={palette.text3} />
          </Pressable>
          {canCreateAnyChat && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Create chat')}
              style={[styles.headerAction, { backgroundColor: palette.card2 }]}
              onPress={() => {
                setCreateError(null)
                setCreateMode('menu')
              }}
            >
              <Ionicons name="add" size={20} color={palette.accent} />
            </Pressable>
          )}
        </View>
      </View>
      {showingCachedLists && listsSyncedAt !== null && (
        <OfflineBanner syncedAt={listsSyncedAt} retrying={isRetrying} onRetry={retryLists} />
      )}
      {/* 圏外のキャッシュ表示中はオフラインバナーが状況を示すため、ピン留めの通信エラーは重ねて出さない */}
      {pinnedProjectsQuery.error && !showingCachedLists && (
        <Text style={[styles.pinnedError, { color: palette.redText }]}>
          {pinnedProjectsQuery.error.message}
        </Text>
      )}
      <FlatList
        data={projectGroups}
        keyExtractor={({ channel }) => channel.channelId}
        renderItem={({ item }) => (
          <View>
            <ChannelItem
              channel={item.channel}
              pinned={pinnedProjectIds.has(item.channel.projectId)}
              // ピン留めはゲストも使えるため、プロジェクトの長押しメニューは全員に出す
              onOpenActions={() =>
                setRowActionTarget({
                  type: 'project',
                  channel: item.channel,
                })
              }
            />
            {item.activeMilestones.map((milestone) => (
              <ChannelItem
                key={milestone.channelId}
                channel={milestone}
                milestone
                {...(canManageChildChats
                  ? {
                      onOpenActions: () =>
                        setRowActionTarget({ type: 'milestone', channel: milestone }),
                    }
                  : {})}
              />
            ))}
            {item.completedMilestones.length > 0 && (
              <NestedCollapsibleHeading
                title={t('Completed')}
                accessibleTitle={t('Completed milestones in {name}', { name: item.channel.projectTitle })}
                count={item.completedMilestones.length}
                unreadBadgeCount={item.completedMilestones.reduce(
                  (sum, milestone) => sum + chatUnreadDisplay(milestone).badgeCount,
                  0,
                )}
                expanded={expandedCompletedProjects.has(item.channel.projectId)}
                onPress={() => toggleCompletedMilestones(item.channel.projectId)}
                palette={palette}
              />
            )}
            {expandedCompletedProjects.has(item.channel.projectId) &&
              item.completedMilestones.map((milestone) => (
                <ChannelItem
                  key={milestone.channelId}
                  channel={milestone}
                  milestone
                  {...(canManageChildChats
                    ? {
                        onOpenActions: () =>
                          setRowActionTarget({ type: 'milestone', channel: milestone }),
                      }
                    : {})}
                />
              ))}
          </View>
        )}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <>
            <SectionHeading
              title={t('Projects')}
              section="projects"
              sort={chatListSorts.projects}
              onOpenSort={setSortSheetSection}
              palette={palette}
            />
          </>
        }
        ListFooterComponent={
          <>
            {archivedProjects.length > 0 && (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('Archived projects')}
                  accessibilityState={{ expanded: showArchivedProjects }}
                  onPress={() => setShowArchivedProjects((current) => !current)}
                  style={styles.collapsibleHeading}
                >
                  <Ionicons
                    name={showArchivedProjects ? 'chevron-down' : 'chevron-forward'}
                    size={14}
                    color={palette.text4}
                  />
                  <Text style={[styles.sectionTitleText, { color: palette.text4 }]}>{t('Archived projects')}</Text>
                  <Text style={[styles.sectionCount, { color: palette.text4 }]}>
                    {archivedProjects.length}
                  </Text>
                </Pressable>
                {showArchivedProjects &&
                  archivedProjects.map((channel) => (
                    <ChannelItem key={channel.channelId} channel={channel} />
                  ))}
              </>
            )}
            <SectionHeading
              title={t('Channels')}
              section="channels"
              sort={chatListSorts.channels}
              onOpenSort={setSortSheetSection}
              palette={palette}
            />
            {workspaceChannelGroups.map(({ channel, threads, archivedThreads }) => (
              <React.Fragment key={channel.id}>
                <WorkspaceChannelItem
                  channel={channel}
                  {...(canManageChildChats
                    ? {
                        onOpenActions: () =>
                          setRowActionTarget({
                            type: 'workspace',
                            channel,
                          }),
                      }
                    : {})}
                />
                {threads.map(renderThread)}
                {archivedThreads.length > 0 && (
                  <NestedCollapsibleHeading
                    title={t('Archived')}
                    accessibleTitle={t('Archived threads in {name}', {
                      name: channel.name ?? t('Untitled channel'),
                    })}
                    count={archivedThreads.length}
                    expanded={expandedArchivedThreads.has(channel.id)}
                    onPress={() => toggleArchivedThreads(channel.id)}
                    palette={palette}
                  />
                )}
                {expandedArchivedThreads.has(channel.id) && archivedThreads.map(renderThread)}
              </React.Fragment>
            ))}
            {archivedChannels.length > 0 && (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('Archived channels')}
                  accessibilityState={{ expanded: showArchivedChannels }}
                  onPress={() => setShowArchivedChannels((current) => !current)}
                  style={styles.collapsibleHeading}
                >
                  <Ionicons
                    name={showArchivedChannels ? 'chevron-down' : 'chevron-forward'}
                    size={14}
                    color={palette.text4}
                  />
                  <Text style={[styles.sectionTitleText, { color: palette.text4 }]}>{t('Archived channels')}</Text>
                  <Text style={[styles.sectionCount, { color: palette.text4 }]}>
                    {archivedChannels.length}
                  </Text>
                </Pressable>
                {showArchivedChannels &&
                  archivedChannels.map((channel) => (
                    <WorkspaceChannelItem
                      key={channel.id}
                      channel={channel}
                      {...(canManageChildChats
                        ? {
                            onOpenActions: () =>
                              setRowActionTarget({ type: 'workspace', channel }),
                          }
                        : {})}
                    />
                  ))}
              </>
            )}
            {FEATURE_FLAGS.dm && (
              <>
                <SectionHeading
                  title={t('Direct messages')}
                  section="dms"
                  sort={chatListSorts.dms}
                  onOpenSort={setSortSheetSection}
                  palette={palette}
                />
                {sortedDms.map((channel) => (
                  <DirectMessageItem key={channel.id} channel={channel} />
                ))}
              </>
            )}
            <Text style={[styles.sectionTitle, { color: palette.text4 }]}>{t('Apps')}</Text>
            <TouchableOpacity
              style={[styles.channelRow, { borderBottomColor: palette.divider }]}
              onPress={() => router.push('/(app)/ai')}
              activeOpacity={0.7}
            >
              <View style={[styles.channelIcon, { backgroundColor: palette.accentSoft }]}>
                <Text style={[styles.channelIconText, { color: palette.accentText }]}>✨</Text>
              </View>
              <Text style={[styles.channelName, styles.rowLabel, { color: palette.text }]}>{t('AI assistant')}</Text>
              <Ionicons name="chevron-forward" size={16} color={palette.text4} />
            </TouchableOpacity>
          </>
        }
        ListEmptyComponent={
          <Text style={[styles.empty, { color: palette.text4 }]}>{t('No project channels')}</Text>
        }
      />

      <Modal
        transparent
        visible={createMode !== null}
        animationType="fade"
        onRequestClose={() => setCreateMode(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setCreateMode(null)} />
        <View
          style={[
            styles.createSheet,
            {
              backgroundColor: palette.card,
              borderColor: palette.border,
              paddingBottom: insets.bottom + 14,
            },
          ]}
        >
          <View style={[styles.sheetGrip, { backgroundColor: palette.border }]} />
          <View style={styles.createHeader}>
            {createMode !== 'menu' && createMode !== 'rename' && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Back to the create menu')}
                onPress={() => {
                  setCreateError(null)
                  setCreateMode('menu')
                }}
                hitSlop={8}
              >
                <Ionicons name="chevron-back" size={22} color={palette.text2} />
              </Pressable>
            )}
            <Text style={[styles.createTitle, { color: palette.text }]}>
              {createMode === 'channel'
                ? t('Create channel')
                : createMode === 'thread'
                  ? t('Create thread')
                  : createMode === 'rename'
                    ? renamingChannel?.parentChannelId
                      ? t('Rename thread')
                      : t('Rename channel')
                    : createMode === 'dm'
                      ? t('Start a DM')
                      : t('New chat')}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Close the create screen')}
              onPress={() => setCreateMode(null)}
              hitSlop={8}
            >
              <Ionicons name="close" size={22} color={palette.text3} />
            </Pressable>
          </View>

          {createError && (
            <Text style={[styles.createError, { color: palette.redText }]}>{createError}</Text>
          )}

          {createMode === 'menu' && (
            <>
              {canCreateAdminResources && (
                <>
                  <CreateMenuButton
                    icon="folder-open-outline"
                    label={t('Create project')}
                    palette={palette}
                    onPress={() => {
                      setCreateMode(null)
                      openCreateProject()
                    }}
                  />
                  <CreateMenuButton
                    icon="chatbubbles-outline"
                    label={t('Create channel')}
                    palette={palette}
                    onPress={() => setCreateMode('channel')}
                  />
                </>
              )}
              {FEATURE_FLAGS.dm && (
                <CreateMenuButton
                  icon="person-add-outline"
                  label={t('Start a direct message')}
                  palette={palette}
                  onPress={() => setCreateMode('dm')}
                />
              )}
            </>
          )}

          {createMode === 'channel' && (
            <View style={styles.channelForm}>
              <TextInput
                autoFocus
                value={channelName}
                onChangeText={(value) => {
                  setChannelName(value)
                  setCreateError(null)
                }}
                placeholder={t('Channel name')}
                placeholderTextColor={palette.text4}
                style={[
                  styles.channelInput,
                  {
                    color: palette.text,
                    backgroundColor: palette.card2,
                    borderColor: palette.border,
                  },
                ]}
              />
              <View style={styles.privateRow}>
                <View style={styles.privateCopy}>
                  <Text style={[styles.privateTitle, { color: palette.text }]}>{t('Invite-only channel')}</Text>
                  <Text style={[styles.privateDescription, { color: palette.text3 }]}>{t('Only invited members can join')}</Text>
                </View>
                <Switch
                  value={privateChannel}
                  onValueChange={setPrivateChannel}
                  trackColor={{ true: palette.accent }}
                />
              </View>
              <Pressable
                disabled={!channelName.trim() || createChannel.isPending}
                style={[
                  styles.createSubmit,
                  {
                    backgroundColor: palette.accent,
                    opacity: !channelName.trim() || createChannel.isPending ? 0.45 : 1,
                  },
                ]}
                onPress={() => {
                  createChannel.mutate(
                    { name: channelName.trim(), isPrivate: privateChannel },
                    {
                      onSuccess: (channel) => {
                        setCreateMode(null)
                        setChannelName('')
                        setPrivateChannel(false)
                        router.push({
                          pathname: '/chats/[channelId]',
                          params: {
                            channelId: channel.id,
                            channelName: channel.name ?? t('Channels'),
                            channelType: 'workspace',
                            isPrivate: channel.isPrivate ? '1' : '0',
                          },
                        })
                      },
                      onError: (error) =>
                        setCreateError(
                          error instanceof Error ? error.message : t('Could not create the channel'),
                        ),
                    },
                  )
                }}
              >
                {createChannel.isPending ? (
                  <ActivityIndicator size="small" color={palette.onAccent} />
                ) : (
                  <Text style={[styles.createSubmitText, { color: palette.onAccent }]}>{t('Create entry')}</Text>
                )}
              </Pressable>
            </View>
          )}

          {createMode === 'thread' && threadParent && (
            <View style={styles.channelForm}>
              <Text style={[styles.formContext, { color: palette.text3 }]}>
                # {threadParent.name}
              </Text>
              <TextInput
                autoFocus
                value={channelName}
                maxLength={60}
                onChangeText={(value) => {
                  setChannelName(value)
                  setCreateError(null)
                }}
                placeholder={t('Thread name')}
                placeholderTextColor={palette.text4}
                style={[
                  styles.channelInput,
                  {
                    color: palette.text,
                    backgroundColor: palette.card2,
                    borderColor: palette.border,
                  },
                ]}
              />
              <Pressable
                disabled={!channelName.trim() || createThread.isPending}
                style={[
                  styles.createSubmit,
                  {
                    backgroundColor: palette.accent,
                    opacity: !channelName.trim() || createThread.isPending ? 0.45 : 1,
                  },
                ]}
                onPress={() => {
                  createThread.mutate(
                    { channelId: threadParent.id, name: channelName.trim() },
                    {
                      onSuccess: ({ id }) => {
                        const name = channelName.trim()
                        setCreateMode(null)
                        setThreadParent(null)
                        setChannelName('')
                        router.push({
                          pathname: '/chats/[channelId]',
                          params: {
                            channelId: id,
                            channelName: name,
                            channelType: 'workspace',
                            isPrivate: threadParent.isPrivate ? '1' : '0',
                          },
                        })
                      },
                      onError: (mutationError) =>
                        setCreateError(
                          mutationError instanceof Error
                            ? mutationError.message
                            : t('Could not create the thread'),
                        ),
                    },
                  )
                }}
              >
                {createThread.isPending ? (
                  <ActivityIndicator size="small" color={palette.onAccent} />
                ) : (
                  <Text style={[styles.createSubmitText, { color: palette.onAccent }]}>{t('Create entry')}</Text>
                )}
              </Pressable>
            </View>
          )}

          {createMode === 'rename' && renamingChannel && (
            <View style={styles.channelForm}>
              <TextInput
                autoFocus
                value={channelName}
                maxLength={60}
                onChangeText={(value) => {
                  setChannelName(value)
                  setCreateError(null)
                }}
                placeholder={renamingChannel.parentChannelId ? t('Thread name') : t('Channel name')}
                placeholderTextColor={palette.text4}
                style={[
                  styles.channelInput,
                  {
                    color: palette.text,
                    backgroundColor: palette.card2,
                    borderColor: palette.border,
                  },
                ]}
              />
              <Pressable
                disabled={!channelName.trim() || renameChannel.isPending}
                style={[
                  styles.createSubmit,
                  {
                    backgroundColor: palette.accent,
                    opacity: !channelName.trim() || renameChannel.isPending ? 0.45 : 1,
                  },
                ]}
                onPress={() => {
                  const target = renamingChannel
                  renameChannel.mutate(
                    { channelId: target.id, name: channelName.trim() },
                    {
                      onSuccess: () => {
                        setCreateMode(null)
                        setRenamingChannel(null)
                        setChannelName('')
                      },
                      onError: (mutationError) =>
                        setCreateError(
                          mutationError instanceof Error
                            ? mutationError.message
                            : t('Could not rename'),
                        ),
                    },
                  )
                }}
              >
                {renameChannel.isPending ? (
                  <ActivityIndicator size="small" color={palette.onAccent} />
                ) : (
                  <Text style={[styles.createSubmitText, { color: palette.onAccent }]}>{t('Save entry')}</Text>
                )}
              </Pressable>
            </View>
          )}

          {createMode === 'dm' && (
            <ScrollView style={styles.memberList}>
              {membersQuery.isLoading && <ActivityIndicator size="small" color={palette.accent} />}
              {membersQuery.error ? (
                <View style={styles.memberError}>
                  <Text style={[styles.memberErrorText, { color: palette.redText }]}>
                    {membersQuery.error.message}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('Reload members')}
                    disabled={membersQuery.isFetching}
                    onPress={() => void membersQuery.refetch()}
                    style={[styles.memberRetry, { borderColor: palette.border }]}
                  >
                    {membersQuery.isFetching ? (
                      <ActivityIndicator size="small" color={palette.accent} />
                    ) : (
                      <Text style={[styles.memberRetryText, { color: palette.accentText }]}>{t('Retry')}</Text>
                    )}
                  </Pressable>
                </View>
              ) : (
                (membersQuery.data ?? [])
                  .filter((member) => member.userId !== me?.id)
                  .map((member) => (
                    <Pressable
                      key={member.userId}
                      disabled={createDm.isPending}
                      style={[styles.memberRow, { borderTopColor: palette.divider }]}
                      onPress={() =>
                        createDm.mutate(member.userId, {
                          onSuccess: ({ id }) => {
                            setCreateMode(null)
                            router.push({
                              pathname: '/chats/[channelId]',
                              params: {
                                channelId: id,
                                channelName: member.displayName,
                                channelType: 'dm',
                              },
                            })
                          },
                          onError: (error) =>
                            setCreateError(
                              error instanceof Error ? error.message : t('Could not start the DM'),
                            ),
                        })
                      }
                    >
                      <UserAvatar name={member.displayName} url={member.avatarUrl} size={36} />
                      <View style={styles.memberCopy}>
                        <Text style={[styles.memberName, { color: palette.text }]}>
                          {member.displayName}
                        </Text>
                        {member.email && (
                          <Text style={[styles.memberEmail, { color: palette.text3 }]}>
                            {member.email}
                          </Text>
                        )}
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={palette.text4} />
                    </Pressable>
                  ))
              )}
            </ScrollView>
          )}
        </View>
      </Modal>

      <Modal
        transparent
        visible={sortSheetSection !== null}
        animationType="fade"
        onRequestClose={() => setSortSheetSection(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSortSheetSection(null)} />
        <View
          accessibilityRole="menu"
          style={[
            styles.actionSheet,
            {
              backgroundColor: palette.card,
              borderColor: palette.border,
              paddingBottom: insets.bottom + 12,
            },
          ]}
        >
          <View style={[styles.sheetGrip, { backgroundColor: palette.border }]} />
          {sortSheetSection !== null && CHAT_LIST_SECTION_SORTS[sortSheetSection].map((option) => (
            <Pressable
              key={option}
              accessibilityRole="menuitem"
              accessibilityState={{ checked: chatListSorts[sortSheetSection] === option }}
              style={[styles.actionSheetButton, { borderTopColor: palette.divider }]}
              onPress={() => {
                setChatListSort(sortSheetSection, option)
                setSortSheetSection(null)
              }}
            >
              <Ionicons
                name="checkmark"
                size={19}
                color={chatListSorts[sortSheetSection] === option ? palette.accent : 'transparent'}
              />
              <Text style={[styles.actionSheetLabel, { color: palette.text }]}>
                {t(CHAT_LIST_SORT_LABELS[option])}
              </Text>
            </Pressable>
          ))}
        </View>
      </Modal>

      <Modal
        transparent
        visible={rowActionTarget !== null}
        animationType="fade"
        onRequestClose={() => setRowActionTarget(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setRowActionTarget(null)} />
        <View
          style={[
            styles.actionSheet,
            {
              backgroundColor: palette.card,
              borderColor: palette.border,
              paddingBottom: insets.bottom + 12,
            },
          ]}
        >
          <View style={[styles.sheetGrip, { backgroundColor: palette.border }]} />
          {rowActionTarget?.type === 'project' && (
            <>
              <ActionSheetButton
                icon={pinnedProjectIds.has(rowActionTarget.channel.projectId) ? 'pin' : 'pin-outline'}
                label={pinnedProjectIds.has(rowActionTarget.channel.projectId) ? t('Unpin') : t('Pin')}
                palette={palette}
                onPress={() => {
                  const projectId = rowActionTarget.channel.projectId
                  const pinned = !pinnedProjectIds.has(projectId)
                  setRowActionTarget(null)
                  togglePinProject.mutate(
                    { projectId, pinned },
                    {
                      onError: (mutationError) =>
                        Alert.alert(t('Could not update the pin'), mutationError.message),
                    },
                  )
                }}
              />
              {canManageChildChats && (
                <ActionSheetButton
                  icon="flag-outline"
                  label={t('Create milestone')}
                  palette={palette}
                  onPress={() => {
                    const channel = rowActionTarget.channel
                    setRowActionTarget(null)
                    openCreateMilestone(channel)
                  }}
                />
              )}
            </>
          )}
          {rowActionTarget?.type === 'milestone' && (
            <>
              {rowActionTarget.channel.milestoneCompleted !== true && (
                <ActionSheetButton
                  icon="create-outline"
                  label={t('Edit')}
                  palette={palette}
                  onPress={() => {
                    const channel = rowActionTarget.channel
                    setRowActionTarget(null)
                    openEditMilestone(channel)
                  }}
                />
              )}
              <ActionSheetButton
                icon={
                  rowActionTarget.channel.milestoneCompleted
                    ? 'refresh-outline'
                    : 'checkmark-circle-outline'
                }
                label={rowActionTarget.channel.milestoneCompleted ? t('Mark incomplete') : t('Mark complete')}
                palette={palette}
                onPress={() =>
                  setMilestoneCompleted(
                    rowActionTarget.channel,
                    rowActionTarget.channel.milestoneCompleted !== true,
                  )
                }
              />
            </>
          )}
          {rowActionTarget?.type === 'workspace' && (
            <>
              {canManageChildChats && rowActionTarget.channel.parentChannelId == null && rowActionTarget.channel.archived !== true && (
                <ActionSheetButton
                  icon="chatbubble-ellipses-outline"
                  label={t('Create thread')}
                  palette={palette}
                  onPress={() => {
                    setThreadParent(rowActionTarget.channel)
                    setRowActionTarget(null)
                    setChannelName('')
                    setCreateError(null)
                    setCreateMode('thread')
                  }}
                />
              )}
              {canManageChildChats && (rowActionTarget.channel.parentChannelId != null || canCreateAdminResources) && (
                <>
                  <ActionSheetButton
                    icon="create-outline"
                    label={t('Rename')}
                    palette={palette}
                    onPress={() => openRenameChannel(rowActionTarget.channel)}
                  />
                  <ActionSheetButton
                    icon={rowActionTarget.channel.archived ? 'refresh-outline' : 'archive-outline'}
                    label={rowActionTarget.channel.archived ? t('Unarchive') : t('Archive')}
                    palette={palette}
                    onPress={() =>
                      setChannelArchived(rowActionTarget.channel, rowActionTarget.channel.archived !== true)
                    }
                  />
                  <ActionSheetButton
                    icon="trash-outline"
                    label={t('Delete')}
                    palette={palette}
                    danger
                    onPress={() => confirmDeleteChannel(rowActionTarget.channel)}
                  />
                </>
              )}
            </>
          )}
        </View>
      </Modal>
    </View>
  )
}

/** セクション見出し。右端の並び替えボタンでそのセクションの並び順を選ぶ */
function SectionHeading({
  title,
  section,
  sort,
  onOpenSort,
  palette,
}: {
  title: string
  section: ChatListSection
  sort: ChatListSort
  onOpenSort: (section: ChatListSection) => void
  palette: ThemePalette
}) {
  const t = useT()
  const customized = sort !== DEFAULT_CHAT_LIST_SORTS[section]
  return (
    <View style={styles.sectionHeading}>
      <Text style={[styles.sectionTitleText, styles.rowLabel, { color: palette.text4 }]}>{title}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Sort {title}', { title })}
        accessibilityValue={{ text: t(CHAT_LIST_SORT_LABELS[sort]) }}
        hitSlop={8}
        style={styles.sectionSortButton}
        onPress={() => onOpenSort(section)}
      >
        <Ionicons name="filter-outline" size={16} color={customized ? palette.accent : palette.text4} />
      </Pressable>
    </View>
  )
}

/** 親の行の下に置く折りたたみの見出し（完了済みマイルストーン・アーカイブ済みスレッド） */
function NestedCollapsibleHeading({
  title,
  accessibleTitle,
  count,
  unreadBadgeCount = 0,
  expanded,
  onPress,
  palette,
}: {
  title: string
  accessibleTitle: string
  count: number
  /** 中の会話の件数バッジの合計。畳んでいる間だけ見出しに出し、開いたら各行のバッジに任せる */
  unreadBadgeCount?: number
  expanded: boolean
  onPress: () => void
  palette: ThemePalette
}) {
  const t = useT()
  const hiddenUnreadCount = expanded ? 0 : unreadBadgeCount
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${accessibleTitle} ${count}${hiddenUnreadCount > 0 ? ` ${t('{count} unread', { count: hiddenUnreadCount })}` : ''}`}
      accessibilityState={{ expanded }}
      onPress={onPress}
      style={[styles.nestedHeading, { borderBottomColor: palette.divider }]}
    >
      <View style={styles.nestedHeadingIcon}>
        <Ionicons name={expanded ? 'chevron-down' : 'chevron-forward'} size={14} color={palette.text4} />
      </View>
      <Text style={[styles.nestedHeadingText, { color: palette.text3 }]}>{title}</Text>
      <Text style={[styles.nestedHeadingText, styles.rowLabel, { color: palette.text4 }]}>{count}</Text>
      {hiddenUnreadCount > 0 && <UnreadBadge count={hiddenUnreadCount} palette={palette} />}
    </Pressable>
  )
}

function ActionSheetButton({
  icon,
  label,
  palette,
  onPress,
  danger = false,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name']
  label: string
  palette: ThemePalette
  onPress: () => void
  danger?: boolean
}) {
  const color = danger ? palette.redText : palette.text
  return (
    <Pressable
      accessibilityRole="button"
      style={[styles.actionSheetButton, { borderTopColor: palette.divider }]}
      onPress={onPress}
    >
      <Ionicons name={icon} size={19} color={danger ? palette.redText : palette.text2} />
      <Text style={[styles.actionSheetLabel, { color }]}>{label}</Text>
    </Pressable>
  )
}

function CreateMenuButton({
  icon,
  label,
  palette,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name']
  label: string
  palette: ThemePalette
  onPress: () => void
}) {
  return (
    <Pressable
      style={[styles.createMenuButton, { borderTopColor: palette.divider }]}
      onPress={onPress}
    >
      <Ionicons name={icon} size={20} color={palette.accent} />
      <Text style={[styles.createMenuLabel, { color: palette.text }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={palette.text4} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  heading: { fontSize: 17, fontWeight: '700' },
  headerActions: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 1 },
  headerAction: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: { paddingTop: 8, paddingBottom: 16 },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  collapsibleHeading: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 16,
  },
  nestedHeading: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 34,
    paddingRight: 16,
    borderBottomWidth: 1,
  },
  nestedHeadingIcon: { width: 36, marginRight: 4, alignItems: 'center' },
  nestedHeadingText: { fontSize: 13, fontWeight: '500' },
  sectionTitleText: { fontSize: 11, fontWeight: '700', letterSpacing: 1.1 },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 12,
    paddingVertical: 4,
  },
  sectionSortButton: { padding: 4, borderRadius: 6 },
  sectionCount: { fontSize: 11, fontWeight: '600' },
  channelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderBottomWidth: 1,
  },
  threadRow: { paddingLeft: 34 },
  channelIcon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  channelIconText: { fontSize: 18, fontWeight: '600' },
  channelCopy: { flex: 1, minWidth: 0, gap: 2 },
  rowLabel: { flex: 1 },
  // 通常は標準の太さと一段暗い色（text2）。新着があるときだけ太字＋明るい色にして、件数バッジなしでも気づけるようにする（Web と同じ）
  channelName: { fontSize: 15, fontWeight: '400' },
  channelNameUnread: { fontWeight: '800' },
  pinnedError: { fontSize: 12.5, paddingHorizontal: 16, paddingVertical: 8 },
  projectTitle: { fontSize: 12 },
  badge: {
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  badgeText: { fontSize: 11, fontWeight: '700' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  errorText: { fontSize: 14, textAlign: 'center', padding: 24 },
  empty: { textAlign: 'center', marginTop: 48 },
  modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.42)' },
  createSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '78%',
    borderTopWidth: 1,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingTop: 8,
    paddingHorizontal: 14,
  },
  sheetGrip: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, marginBottom: 7 },
  createHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  createTitle: { flex: 1, fontSize: 16, fontWeight: '700' },
  createError: { fontSize: 12, marginBottom: 8 },
  formContext: { fontSize: 12.5, fontWeight: '600' },
  createMenuButton: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
  },
  createMenuLabel: { flex: 1, fontSize: 15, fontWeight: '600' },
  channelForm: { gap: 14, paddingTop: 6 },
  channelInput: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  privateRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  privateCopy: { flex: 1 },
  privateTitle: { fontSize: 14, fontWeight: '600' },
  privateDescription: { fontSize: 11.5, marginTop: 2 },
  createSubmit: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  createSubmitText: { fontSize: 14, fontWeight: '700' },
  memberList: { maxHeight: 430 },
  memberError: { alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 24 },
  memberErrorText: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  memberRetry: {
    minWidth: 88,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 14,
  },
  memberRetryText: { fontSize: 13, fontWeight: '700' },
  memberRow: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
  },
  memberCopy: { flex: 1, minWidth: 0 },
  memberName: { fontSize: 14, fontWeight: '600' },
  memberEmail: { fontSize: 11.5, marginTop: 2 },
  actionSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: 1,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingTop: 8,
    paddingHorizontal: 12,
  },
  actionSheetButton: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
  },
  actionSheetLabel: { fontSize: 15, fontWeight: '600' },
})
