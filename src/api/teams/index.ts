// filepath: src/api/teams/index.ts
import { Hono } from 'hono'
import { drizzle } from 'drizzle-orm/d1'
import {
  atBats,
  attendances,
  baseAdvances,
  baseballBoardRooms,
  carpoolLiveLocations,
  eventCarpoolRiders,
  eventCarpools,
  eventCarpoolSettings,
  eventEquipments,
  events,
  galleryAlbums,
  galleryPhotos,
  lineupTemplates,
  matches,
  matchLineups,
  matchLiveReports,
  matchScorebookSnapshots,
  matchUmpirePlans,
  matchUndoHistories,
  memberCars,
  organizationMembers,
  organizations,
  parentChildRelations,
  pitches,
  playerConditionPeriods,
  players,
  playLogs,
  relatedTeams,
  teamDocuments,
  teamEquipments,
  teamFaqs,
  teamFeeEvents,
  teamFeeRecords,
  teamGroupMembers,
  teamGroups,
  teamLinks,
  teamMembers,
  teamNoticeReads,
  teamNotices,
  teamRoleSettings,
  teamRules,
  teams,
  teamSpecialEventResponses,
  teamSpecialEvents,
  teamUmpireProfiles,
  tournaments,
  umpireDispatchRecords,
  venues,
} from '@/db/schema'
import { desc, eq, and, inArray, sql } from 'drizzle-orm'
import { ensureAllSchemasOnce } from '@/lib/db-helper'
import { parsePlayerProfileDetails } from '@/lib/liff/player-profile-schema'
import { propagateOrgWideMembersToNewSquad } from '@/lib/liff/org-member-sync'
import { sortMultiOrgTeamsForSwitcher } from '@/lib/liff/squad-sort'
import {
  deleteR2UrlsSafely,
  validateScopedImageAssetUrl,
} from '@/lib/r2-cleanup'
import { purgeR2EdgeCacheKeys } from '@/lib/r2-edge-cache'
import {
  invalidateCallerTeamAccessBurstCache,
  resolveCallerTeamAccess,
} from '@/lib/team-access'
import type { WorkerEnv } from '@/types/api'

// 🌟 members.ts から各ハンドラー関数をインポート
import { 
  handleJoinTeam, 
  handleSearchTeam, 
  handleGetMembers, 
  handlePutRoleSettings, 
  handlePatchMemberRole, 
  handleRemoveMember,
  handleCreateMember,
  handleUpdateMemberInfo,
  handleMergeMembers,
  handleGetJoinRequests,
  handleActionJoinRequest
} from './members'

// 他の子ルーターのインポート
import playersApp from './players'
import statsApp from './stats'
import lineupsApp from './lineups'
import groupsApp from './groups' // 👥 新規：親子グループ管理ルート

const app = new Hono<{ Bindings: WorkerEnv }>()

async function purgeAllTeamAssetsAndRows(
  db: ReturnType<typeof drizzle>,
  bucket: R2Bucket | undefined,
  teamId: string
): Promise<void> {
  const safeRun = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
    } catch {
      // Optional table may not exist in older local DBs
    }
  }

  const [
    teamRow,
    teamPlayerRows,
    noticeRows,
    docRows,
    ruleRows,
    linkRows,
    photoRows,
    matchRows,
    specialEventRows,
    feeEventRows,
  ] = await Promise.all([
    db
      .select({ scorebookLegendUrl: teams.scorebookLegendUrl })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get()
      .catch(() => undefined),
    db
      .select({
        profileImageUrl: players.profileImageUrl,
        profileDetails: players.profileDetails,
      })
      .from(players)
      .where(eq(players.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({ imageUrl: teamNotices.imageUrl, pdfUrl: teamNotices.pdfUrl })
      .from(teamNotices)
      .where(eq(teamNotices.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({ fileUrl: teamDocuments.fileUrl })
      .from(teamDocuments)
      .where(eq(teamDocuments.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({ imageUrl: teamRules.imageUrl, pdfUrl: teamRules.pdfUrl })
      .from(teamRules)
      .where(eq(teamRules.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({ imageUrl: teamLinks.imageUrl })
      .from(teamLinks)
      .where(eq(teamLinks.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({
        thumbKey: galleryPhotos.thumbKey,
        webKey: galleryPhotos.webKey,
        originalKey: galleryPhotos.originalKey,
      })
      .from(galleryPhotos)
      .where(eq(galleryPhotos.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({ paymentConfigJson: teamSpecialEvents.paymentConfigJson })
      .from(teamSpecialEvents)
      .where(eq(teamSpecialEvents.teamId, teamId))
      .all()
      .catch(() => []),
    db
      .select({ paypayConfigJson: teamFeeEvents.paypayConfigJson })
      .from(teamFeeEvents)
      .where(eq(teamFeeEvents.teamId, teamId))
      .all()
      .catch(() => []),
  ])

  const matchIds = matchRows.map((m) => m.id)
  const snapshotUrls: Array<string | null | undefined> = []
  const CHUNK_SIZE = 80
  for (let i = 0; i < matchIds.length; i += CHUNK_SIZE) {
    const chunk = matchIds.slice(i, i + CHUNK_SIZE)
    const snaps = await db
      .select({
        topImageUrl: matchScorebookSnapshots.topImageUrl,
        bottomImageUrl: matchScorebookSnapshots.bottomImageUrl,
      })
      .from(matchScorebookSnapshots)
      .where(inArray(matchScorebookSnapshots.matchId, chunk))
      .all()
      .catch(() => [])
    for (const s of snaps) {
      snapshotUrls.push(s.topImageUrl, s.bottomImageUrl)
    }
  }

  const r2Urls: Array<string | null | undefined> = [
    teamRow?.scorebookLegendUrl,
    ...snapshotUrls,
  ]
  for (const p of teamPlayerRows) {
    r2Urls.push(p.profileImageUrl)
    const details = parsePlayerProfileDetails(p.profileDetails)
    if (details.actionImageUrl) r2Urls.push(details.actionImageUrl)
  }
  for (const n of noticeRows) r2Urls.push(n.imageUrl, n.pdfUrl)
  for (const d of docRows) r2Urls.push(d.fileUrl)
  for (const r of ruleRows) r2Urls.push(r.imageUrl, r.pdfUrl)
  for (const l of linkRows) r2Urls.push(l.imageUrl)
  for (const se of specialEventRows) {
    if (!se.paymentConfigJson) continue
    try {
      const parsed = JSON.parse(se.paymentConfigJson) as { paypayQrImageUrl?: unknown }
      if (typeof parsed?.paypayQrImageUrl === 'string' && parsed.paypayQrImageUrl.trim()) {
        r2Urls.push(parsed.paypayQrImageUrl.trim())
      }
    } catch {
      // ignore invalid json
    }
  }
  for (const fe of feeEventRows) {
    if (!fe.paypayConfigJson) continue
    try {
      const parsed = JSON.parse(fe.paypayConfigJson) as { paypayQrImageUrl?: unknown }
      if (typeof parsed?.paypayQrImageUrl === 'string' && parsed.paypayQrImageUrl.trim()) {
        r2Urls.push(parsed.paypayQrImageUrl.trim())
      }
    } catch {
      // ignore invalid json
    }
  }

  await deleteR2UrlsSafely(bucket, r2Urls)

  if (bucket && photoRows.length > 0) {
    const rawKeys = new Set<string>()
    for (const ph of photoRows) {
      for (const k of [ph.thumbKey, ph.webKey, ph.originalKey]) {
        if (k && !k.includes('..')) rawKeys.add(k)
      }
    }
    const keyList = Array.from(rawKeys)
    for (let i = 0; i < keyList.length; i += 500) {
      const slice = keyList.slice(i, i + 500)
      await bucket.delete(slice).catch(async () => {
        for (const singleKey of slice) {
          await bucket.delete(singleKey).catch(() => null)
        }
      })
    }
    await purgeR2EdgeCacheKeys(keyList)
  }

  // 子テーブルを依存順（孫 → 子 → 親）に完全削除
  await safeRun(() => db.delete(teamNoticeReads).where(eq(teamNoticeReads.teamId, teamId)))
  await safeRun(() => db.delete(teamNotices).where(eq(teamNotices.teamId, teamId)))
  await safeRun(() => db.delete(teamFeeRecords).where(eq(teamFeeRecords.teamId, teamId)))
  await safeRun(() => db.delete(teamFeeEvents).where(eq(teamFeeEvents.teamId, teamId)))
  await safeRun(() => db.delete(teamUmpireProfiles).where(eq(teamUmpireProfiles.teamId, teamId)))
  await safeRun(() => db.delete(matchUmpirePlans).where(eq(matchUmpirePlans.teamId, teamId)))
  await safeRun(() => db.delete(umpireDispatchRecords).where(eq(umpireDispatchRecords.teamId, teamId)))
  await safeRun(() => db.delete(teamSpecialEventResponses).where(eq(teamSpecialEventResponses.teamId, teamId)))
  await safeRun(() => db.delete(teamSpecialEvents).where(eq(teamSpecialEvents.teamId, teamId)))
  await safeRun(() => db.delete(baseballBoardRooms).where(eq(baseballBoardRooms.teamId, teamId)))

  await safeRun(() =>
    db.run(sql`DELETE FROM event_equipments WHERE event_id IN (SELECT id FROM events WHERE team_id = ${teamId}) OR equipment_id IN (SELECT id FROM team_equipments WHERE team_id = ${teamId})`)
  )
  await safeRun(() => db.delete(teamEquipments).where(eq(teamEquipments.teamId, teamId)))
  await safeRun(() => db.delete(carpoolLiveLocations).where(eq(carpoolLiveLocations.teamId, teamId)))
  await safeRun(() =>
    db.run(sql`DELETE FROM event_carpool_riders WHERE carpool_id IN (SELECT id FROM event_carpools WHERE event_id IN (SELECT id FROM events WHERE team_id = ${teamId}))`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM event_carpool_settings WHERE event_id IN (SELECT id FROM events WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM event_carpools WHERE event_id IN (SELECT id FROM events WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM attendances WHERE event_id IN (SELECT id FROM events WHERE team_id = ${teamId})`)
  )
  await safeRun(() => db.delete(events).where(eq(events.teamId, teamId)))

  await safeRun(() => db.delete(galleryPhotos).where(eq(galleryPhotos.teamId, teamId)))
  await safeRun(() => db.delete(galleryAlbums).where(eq(galleryAlbums.teamId, teamId)))
  await safeRun(() => db.delete(playerConditionPeriods).where(eq(playerConditionPeriods.teamId, teamId)))
  await safeRun(() => db.delete(parentChildRelations).where(eq(parentChildRelations.teamId, teamId)))
  await safeRun(() => db.delete(memberCars).where(eq(memberCars.teamId, teamId)))
  await safeRun(() =>
    db.run(sql`DELETE FROM team_group_members WHERE group_id IN (SELECT id FROM team_groups WHERE team_id = ${teamId})`)
  )
  await safeRun(() => db.delete(teamGroups).where(eq(teamGroups.teamId, teamId)))
  await safeRun(() => db.delete(teamDocuments).where(eq(teamDocuments.teamId, teamId)))
  await safeRun(() => db.delete(teamRules).where(eq(teamRules.teamId, teamId)))
  await safeRun(() => db.delete(teamLinks).where(eq(teamLinks.teamId, teamId)))
  await safeRun(() => db.delete(relatedTeams).where(eq(relatedTeams.teamId, teamId)))
  await safeRun(() => db.delete(teamFaqs).where(eq(teamFaqs.teamId, teamId)))

  await safeRun(() => db.delete(matchLiveReports).where(eq(matchLiveReports.teamId, teamId)))
  await safeRun(() =>
    db.run(sql`DELETE FROM match_live_reports WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM match_scorebook_snapshots WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM match_undo_histories WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM play_logs WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM base_advances WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM pitches WHERE at_bat_id IN (SELECT id FROM at_bats WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId}))`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM at_bats WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId})`)
  )
  await safeRun(() =>
    db.run(sql`DELETE FROM match_lineups WHERE match_id IN (SELECT id FROM matches WHERE team_id = ${teamId})`)
  )
  await safeRun(() => db.delete(matches).where(eq(matches.teamId, teamId)))
  await safeRun(() => db.delete(venues).where(eq(venues.teamId, teamId)))
  await safeRun(() => db.delete(tournaments).where(eq(tournaments.teamId, teamId)))
  await safeRun(() => db.delete(lineupTemplates).where(eq(lineupTemplates.teamId, teamId)))
  await safeRun(() => db.delete(players).where(eq(players.teamId, teamId)))
  await safeRun(() => db.delete(teamRoleSettings).where(eq(teamRoleSettings.teamId, teamId)))
  await safeRun(() => db.delete(teamMembers).where(eq(teamMembers.teamId, teamId)))

  void atBats
  void attendances
  void baseAdvances
  void eventCarpoolRiders
  void eventCarpools
  void eventCarpoolSettings
  void eventEquipments
  void matchLineups
  void matchUndoHistories
  void pitches
  void playLogs
  void teamGroupMembers
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 🌟 メンバー・申請関連のルーティングテーブル (Honoが100%誤認しない登録方式)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
app.post('/join', handleJoinTeam)
app.get('/search/:id', handleSearchTeam)
app.get('/:id/requests', handleGetJoinRequests) // 📩 参加申請一覧取得
app.patch('/:id/requests/:memberId', handleActionJoinRequest) // 📩 参加申請の承認・却下
app.get('/:id/members', handleGetMembers)
app.post('/:id/members/merge', handleMergeMembers) // 🔗 メンバー統合（マージ）
app.post('/:id/members', handleCreateMember) // 💡 新規：アカウントなしメンバー登録
app.patch('/:id/members/:memberId/info', handleUpdateMemberInfo) // 💡 新規：メンバー情報更新 & アカウント紐付け
app.put('/:id/roles/settings', handlePutRoleSettings)
app.patch('/:id/members/:memberId', handlePatchMemberRole)
app.delete('/:id/members/:memberId', handleRemoveMember)

// 既存の子ルーターをマウント
app.route('/', playersApp)
app.route('/', statsApp)
app.route('/', lineupsApp)
app.route('/', groupsApp) // 👥 新規マウント：親子グループ管理ルート

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// チーム本体の基本CRUD
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** 所属チーム一覧取得（承認済みメンバー・創設者・組織OWNER・SYSTEM_ADMINのみ） */
app.get('/', async (c) => {
  await ensureAllSchemasOnce(c.env.DB)
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  const db = drizzle(c.env.DB)
  const allTeamRows = await db.select({
    id: teams.id,
    organizationId: teams.organizationId,
    name: teams.name,
    orgName: organizations.name,
    description: organizations.description,
    category: organizations.category,
    homeGround: teams.homeGround,
    managerName: teams.managerName,
    year: teams.year,
    tier: teams.tier,
    teamType: teams.teamType,
    sortOrder: teams.sortOrder,
    createdAt: teams.createdAt,
    createdBy: teams.createdBy,
    logoImageUrl: organizations.logoImageUrl,
    scorebookLegendUrl: teams.scorebookLegendUrl,
  })
    .from(teams)
    .leftJoin(organizations, eq(teams.organizationId, organizations.id))
    .orderBy(desc(teams.createdAt))
    .all()

  const candidateSet = new Set(access.candidateUserIds)
  const authorized = sortMultiOrgTeamsForSwitcher(
    allTeamRows.filter((t) => access.isSystemAdmin || access.activeTeamIds.has(t.id))
  )
    .map((t) => {
      const grant = access.teamRoles.get(t.id)
      const isFounder = Boolean(t.createdBy && candidateSet.has(t.createdBy))
      return {
        id: t.id,
        name: t.name,
        orgName: t.orgName,
        description: t.description,
        category: t.category,
        homeGround: t.homeGround,
        managerName: t.managerName,
        year: t.year,
        tier: t.tier,
        teamType: t.teamType,
        myRole: grant?.role || (access.canManageTeamId(t.id) ? 'manager' : 'member'),
        isFounder,
        logoImageUrl: t.logoImageUrl,
        scorebookLegendUrl: t.scorebookLegendUrl,
      }
    })

  return c.json(authorized)
})

/** 新規チーム作成（指定された organizationId の管理権限を厳格検証） */
app.post('/', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  const body = await c.req.json<{
    name?: string
    role?: string
    organizationId?: string | null
    year?: number
    tier?: string | null
    teamType?: 'regular' | 'practice'
  }>()
  const teamName = (body.name || '').trim()
  if (!teamName) {
    return c.json({ success: false, error: 'チーム名は必須です' }, 400)
  }

  const db = drizzle(c.env.DB)

  try {
    let targetOrgId = body.organizationId ? body.organizationId.trim() : null
    if (targetOrgId && !access.isSystemAdmin) {
      const candidateIds = access.candidateUserIds.length > 0 ? access.candidateUserIds : [access.sessionUser.id]
      const [orgMember, managedSquadInOrg] = await Promise.all([
        db.select({ role: organizationMembers.role })
          .from(organizationMembers)
          .where(and(
            eq(organizationMembers.organizationId, targetOrgId),
            inArray(organizationMembers.userId, candidateIds)
          ))
          .get(),
        db.select({ id: teams.id })
          .from(teams)
          .where(eq(teams.organizationId, targetOrgId))
          .all(),
      ])
      const orgRole = (orgMember?.role || '').toUpperCase()
      const isOrgAdmin = orgRole === 'OWNER' || orgRole === 'ADMIN'
      const managesExistingSquad = managedSquadInOrg.some((sq) => access.canManageTeamId(sq.id))
      if (!isOrgAdmin && !managesExistingSquad) {
        return c.json({ success: false, error: '指定されたクラブにチームを追加する権限がありません' }, 403)
      }
    }

    if (!targetOrgId) {
      if (!access.isSystemAdmin) {
        return c.json(
          {
            success: false,
            error:
              "現在、新規チームの作成は招待制（システム管理者限定）となっています。",
          },
          403
        );
      }
      targetOrgId = crypto.randomUUID()
      await db.insert(organizations).values({
        id: targetOrgId,
        name: teamName,
        category: 'other',
      })
      await db.insert(organizationMembers).values({
        id: crypto.randomUUID(),
        organizationId: targetOrgId,
        userId: access.sessionUser.id,
        role: 'OWNER',
        status: 'active',
      })
    }

    const ALLOWED_INITIAL_ROLES = new Set(['admin', 'manager', 'coach', 'scorer', 'umpire', 'staff'])
    const initialRole = body.role && ALLOWED_INITIAL_ROLES.has(body.role) ? body.role : 'manager'
    const teamId = crypto.randomUUID()
    await db.insert(teams).values({
      id: teamId,
      organizationId: targetOrgId,
      name: teamName,
      year: body.year || new Date().getFullYear(),
      tier: body.tier || null,
      teamType: body.teamType === 'practice' ? 'practice' : 'regular',
      createdBy: access.sessionUser.id,
    })
    await db.insert(teamMembers).values({
      id: crypto.randomUUID(),
      teamId,
      userId: access.sessionUser.id,
      role: initialRole,
      status: 'active',
    })
    if (body.organizationId) {
      try {
        await propagateOrgWideMembersToNewSquad(db, {
          organizationId: targetOrgId,
          newTeamId: teamId,
          alreadyAddedUserIds: new Set<string>([access.sessionUser.id]),
        })
      } catch (syncErr) {
        console.warn('[POST /api/teams] org-wide member propagation warning:', syncErr)
      }
    }
    invalidateCallerTeamAccessBurstCache()
    return c.json({ success: true, teamId })
  } catch {
    return c.json({ success: false, error: 'Failed to create team' }, 500)
  }
})

/** チーム基本情報の更新 */
app.patch('/:id', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  const teamId = c.req.param('id')
  const body = await c.req.json<{
    name?: string
    year?: number
    tier?: string | null
    teamType?: 'regular' | 'practice'
    managerName?: string | null
    homeGround?: string | null
    scorebookLegendUrl?: string | null
    logoImageUrl?: string | null
    description?: string | null
  }>()
  const db = drizzle(c.env.DB)

  try {
    if (!access.canManageTeamId(teamId)) return c.json({ error: '権限がありません' }, 403)

    const existingTeam = await db
      .select({
        organizationId: teams.organizationId,
        name: teams.name,
        scorebookLegendUrl: teams.scorebookLegendUrl,
      })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get()
    if (!existingTeam) return c.json({ error: 'Team not found' }, 404)

    const replacedLegendUrls: Array<string | null | undefined> = []
    const replacedLogoUrls: Array<string | null | undefined> = []
    const safeCallerUid = (access.primaryUserId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
    const callerTeamUploadPrefixes = safeCallerUid ? [`teams/${safeCallerUid}-`] : []

    const updatePayload: Partial<typeof teams.$inferInsert> = {};
    if (body.name !== undefined) updatePayload.name = body.name;
    if (body.year !== undefined) updatePayload.year = body.year;
    if (body.tier !== undefined) updatePayload.tier = body.tier;
    if (body.teamType !== undefined) updatePayload.teamType = body.teamType;
    if (body.managerName !== undefined) updatePayload.managerName = body.managerName;
    if (body.homeGround !== undefined) updatePayload.homeGround = body.homeGround;
    if (body.scorebookLegendUrl !== undefined) {
      const legendCheck = validateScopedImageAssetUrl(body.scorebookLegendUrl, {
        allowedR2KeyPrefixes: [`teams/legend-${teamId}-`, ...callerTeamUploadPrefixes],
        allowDataImage: true,
      });
      if (!legendCheck.ok) {
        return c.json({ success: false, error: legendCheck.error }, 400);
      }
      updatePayload.scorebookLegendUrl = legendCheck.url;
      if (
        existingTeam.scorebookLegendUrl &&
        existingTeam.scorebookLegendUrl !== legendCheck.url
      ) {
        replacedLegendUrls.push(existingTeam.scorebookLegendUrl);
      }
    }

    if (Object.keys(updatePayload).length > 0) {
      await db.update(teams).set(updatePayload).where(eq(teams.id, teamId));
    }

    let resolvedOrgIdForCleanup: string | null = existingTeam.organizationId || null;
    if (body.logoImageUrl !== undefined || body.description !== undefined) {
      let orgId = existingTeam.organizationId;
      let prevLogoUrl: string | null = null;

      if (orgId) {
        const existingOrg = await db
          .select({ logoImageUrl: organizations.logoImageUrl })
          .from(organizations)
          .where(eq(organizations.id, orgId))
          .get();
        prevLogoUrl = existingOrg?.logoImageUrl || null;
      } else {
        // 🌟 組織情報がない場合は、その場で自動生成して紐付ける
        orgId = crypto.randomUUID();
        await db.insert(organizations).values({
          id: orgId,
          name: existingTeam.name,
          category: 'other',
        });
        await db.update(teams).set({ organizationId: orgId }).where(eq(teams.id, teamId));
      }
      resolvedOrgIdForCleanup = orgId;

      const safeOrgKey = orgId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      let validatedLogoUrl: string | null | undefined = undefined;
      if (body.logoImageUrl !== undefined) {
        const logoCheck = validateScopedImageAssetUrl(body.logoImageUrl, {
          allowedR2KeyPrefixes: [
            `teams/logo-${safeOrgKey}-`,
            `teams/logo-${orgId}-`,
            ...callerTeamUploadPrefixes,
          ],
          allowDataImage: true,
        });
        if (!logoCheck.ok) {
          return c.json({ success: false, error: logoCheck.error }, 400);
        }
        validatedLogoUrl = logoCheck.url;
        if (prevLogoUrl && prevLogoUrl !== validatedLogoUrl) {
          replacedLogoUrls.push(prevLogoUrl);
        }
      }

      await db.update(organizations).set({
        logoImageUrl: validatedLogoUrl,
        description: body.description !== undefined ? body.description : undefined
      }).where(eq(organizations.id, orgId))
    }

    if (replacedLegendUrls.length > 0) {
      await deleteR2UrlsSafely(c.env.BUCKET, replacedLegendUrls, {
        allowedKeyPrefixes: [`teams/legend-${teamId}-`, ...callerTeamUploadPrefixes],
      });
    }
    if (replacedLogoUrls.length > 0 && resolvedOrgIdForCleanup) {
      const safeOrgKey = resolvedOrgIdForCleanup.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      await deleteR2UrlsSafely(c.env.BUCKET, replacedLogoUrls, {
        allowedKeyPrefixes: [
          `teams/logo-${safeOrgKey}-`,
          `teams/logo-${resolvedOrgIdForCleanup}-`,
          ...callerTeamUploadPrefixes,
        ],
      });
    }

    return c.json({ success: true })
  } catch { return c.json({ success: false, error: 'Failed to update team' }, 500) }
})

/** チーム全体の完全削除（解散） */
app.delete('/:id', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)
  const teamId = c.req.param('id')
  if (!access.canManageTeamId(teamId)) return c.json({ error: '権限がありません' }, 403)
  const db = drizzle(c.env.DB)

  try {
    await purgeAllTeamAssetsAndRows(db, c.env.BUCKET, teamId)
    await db.delete(teams).where(eq(teams.id, teamId))
    invalidateCallerTeamAccessBurstCache()
    return c.json({ success: true })
  } catch { return c.json({ success: false, error: 'Failed to delete team' }, 500) }
})

export default app
