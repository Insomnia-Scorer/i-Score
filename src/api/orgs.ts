// filepath: src/api/orgs.ts
import { Hono } from 'hono'
import { drizzle } from 'drizzle-orm/d1'
import {
  baseballBoardRooms,
  carpoolLiveLocations,
  events,
  galleryAlbums,
  galleryPhotos,
  lineupTemplates,
  matches,
  matchLiveReports,
  matchScorebookSnapshots,
  matchUmpirePlans,
  memberCars,
  organizationMembers,
  organizations,
  parentChildRelations,
  playerConditionPeriods,
  players,
  relatedTeams,
  teamDocuments,
  teamEquipments,
  teamFaqs,
  teamFeeEvents,
  teamFeeRecords,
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
import { ensureAllSchemasOnce } from '@/lib/db-helper'
import { parsePlayerProfileDetails } from '@/lib/liff/player-profile-schema'
import { sortSquadsByCustomOrder } from '@/lib/liff/squad-sort'
import { deleteR2UrlsSafely } from '@/lib/r2-cleanup'
import { purgeR2EdgeCacheKeys } from '@/lib/r2-edge-cache'
import {
  invalidateCallerTeamAccessBurstCache,
  resolveCallerTeamAccess,
} from '@/lib/team-access'
import type { WorkerEnv } from '@/types/api'
import { desc, eq, and, inArray, sql } from 'drizzle-orm'

const app = new Hono<{ Bindings: WorkerEnv }>()

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 💡 1. クラブ一覧取得 (カテゴリも取得するように修正！)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
app.get('/', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  const db = drizzle(c.env.DB)
  if (access.isSystemAdmin) {
    const allOrgs = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        category: organizations.category,
      })
      .from(organizations)
      .orderBy(desc(organizations.createdAt))
      .all()
    return c.json(allOrgs.map((o) => ({ ...o, myRole: 'OWNER' })))
  }

  const candidateIds = access.candidateUserIds.length > 0
    ? access.candidateUserIds
    : [access.sessionUser.id]

  const myOrgs = await db.select({
    id: organizations.id,
    name: organizations.name,
    category: organizations.category, // 💡 これがないとフロントのタブ絞り込みが効きません
    myRole: organizationMembers.role,
  })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
    .where(inArray(organizationMembers.userId, candidateIds))
    .orderBy(desc(organizations.createdAt))

  return c.json(myOrgs)
})

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 💡 2. 新規クラブ作成 (重複チェック ＆ 外部クラブ判定！)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
app.post('/', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  // 💡 body から isExternal と category を受け取る
  const body = await c.req.json<{ name: string; isExternal?: boolean; category?: string }>()
  const { name, isExternal, category } = body
  if (!isExternal && !access.isSystemAdmin) {
    return c.json(
      {
        success: false,
        error: '現在、新規チームの作成は招待制（システム管理者限定）となっています。',
      },
      403
    )
  }
  const db = drizzle(c.env.DB)
  const candidateIds = access.candidateUserIds.length > 0
    ? access.candidateUserIds
    : [access.sessionUser.id]

  try {
    // 💡 究極化：自分が既に同じ名前のクラブを登録していないかチェック！
    // （他人が作った同名クラブは関係なく、自分のリストの中だけで重複を弾きます）
    const existingOrgs = await db.select({ id: organizations.id })
      .from(organizations)
      .innerJoin(organizationMembers, eq(organizations.id, organizationMembers.organizationId))
      .where(
        and(
          eq(organizations.name, name),
          inArray(organizationMembers.userId, candidateIds)
        )
      ).limit(1)

    if (existingOrgs.length > 0) {
      return c.json({ success: false, error: `「${name}」は既に登録されています。` }, 400)
    }

    const orgId = crypto.randomUUID()

    // 1. クラブの作成（カテゴリも保存）
    await db.insert(organizations).values({
      id: orgId,
      name: name,
      category: category || 'other',
      createdAt: new Date(),
    })

    // 2. メンバー登録（💡 対戦相手なら OPPONENT_MANAGER、自チームなら OWNER！）
    const role = isExternal ? 'OPPONENT_MANAGER' : 'OWNER'

    await db.insert(organizationMembers).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId: access.sessionUser.id,
      role: role,
      createdAt: new Date(),
    })

    invalidateCallerTeamAccessBurstCache()
    return c.json({ success: true, orgId })
  } catch (e) {
    console.error("組織作成エラー:", e)
    return c.json({ success: false, error: 'Failed to create organization' }, 500)
  }
})

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 💡 3. チーム一覧取得（所属クラブ・承認済みチームのみ返却）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
app.get('/:orgId/teams', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  const orgId = c.req.param('orgId')
  const db = drizzle(c.env.DB)

  if (!access.isSystemAdmin) {
    const candidateIds = access.candidateUserIds.length > 0
      ? access.candidateUserIds
      : [access.sessionUser.id]

    const orgMembership = await db
      .select({
        role: organizationMembers.role,
        status: organizationMembers.status,
      })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, orgId),
          inArray(organizationMembers.userId, candidateIds)
        )
      )
      .get()

    const hasActiveOrgMembership = Boolean(
      orgMembership && (orgMembership.status || 'active').toLowerCase() === 'active'
    )

    if (!hasActiveOrgMembership && !access.canAccessOrganization(orgId)) {
      return c.json({ error: '権限がありません' }, 403)
    }

    await ensureAllSchemasOnce(c.env.DB)
    const orgTeams = sortSquadsByCustomOrder(
      await db.select()
        .from(teams)
        .where(eq(teams.organizationId, orgId))
        .orderBy(desc(teams.createdAt))
    )

    const roleUpper = (orgMembership?.role || '').toUpperCase()
    const canSeeAllOrgTeams =
      hasActiveOrgMembership &&
      (roleUpper === 'OWNER' ||
        roleUpper === 'ADMIN' ||
        roleUpper === 'MANAGER' ||
        roleUpper === 'IT_ADMIN' ||
        roleUpper === 'OPPONENT_MANAGER')

    if (canSeeAllOrgTeams) {
      return c.json(orgTeams)
    }

    return c.json(orgTeams.filter((t) => access.canAccessTeam(t.id)))
  }

  await ensureAllSchemasOnce(c.env.DB)
  const orgTeams = sortSquadsByCustomOrder(
    await db.select()
      .from(teams)
      .where(eq(teams.organizationId, orgId))
      .orderBy(desc(teams.createdAt))
  )

  return c.json(orgTeams)
})

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 💡 4. クラブの削除
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
app.delete('/:orgId', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  const orgId = c.req.param('orgId')
  const db = drizzle(c.env.DB)
  const candidateIds = access.candidateUserIds.length > 0
    ? access.candidateUserIds
    : [access.sessionUser.id]

  const safeRun = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
    } catch {
      // Optional table may not exist in older local DBs
    }
  }

  try {
    const member = await db.select().from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), inArray(organizationMembers.userId, candidateIds))).get()

    // 対戦相手（OPPONENT_MANAGER）も削除できるように条件追加
    if (!access.isSystemAdmin && (!member || (member.role !== 'OWNER' && member.role !== 'OPPONENT_MANAGER'))) {
      return c.json({ error: '権限がありません' }, 403)
    }

    const [orgRow, orgTeams, orgDocs, orgRules, orgLinks] = await Promise.all([
      db
        .select({
          logoImageUrl: organizations.logoImageUrl,
          coverImageUrl: organizations.coverImageUrl,
        })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .get()
        .catch(() => undefined),
      db
        .select({
          id: teams.id,
          scorebookLegendUrl: teams.scorebookLegendUrl,
        })
        .from(teams)
        .where(eq(teams.organizationId, orgId))
        .all(),
      db
        .select({ fileUrl: teamDocuments.fileUrl })
        .from(teamDocuments)
        .where(eq(teamDocuments.organizationId, orgId))
        .all()
        .catch(() => []),
      db
        .select({ imageUrl: teamRules.imageUrl, pdfUrl: teamRules.pdfUrl })
        .from(teamRules)
        .where(eq(teamRules.organizationId, orgId))
        .all()
        .catch(() => []),
      db
        .select({ imageUrl: teamLinks.imageUrl })
        .from(teamLinks)
        .where(eq(teamLinks.organizationId, orgId))
        .all()
        .catch(() => []),
    ])

    const r2Urls: Array<string | null | undefined> = [
      orgRow?.logoImageUrl,
      orgRow?.coverImageUrl,
    ]
    for (const d of orgDocs) r2Urls.push(d.fileUrl)
    for (const r of orgRules) r2Urls.push(r.imageUrl, r.pdfUrl)
    for (const l of orgLinks) r2Urls.push(l.imageUrl)

    const rawGalleryKeys = new Set<string>()
    const bucket = c.env.BUCKET

    for (const t of orgTeams) {
      const teamId = t.id
      r2Urls.push(t.scorebookLegendUrl)

      const [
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
      for (const ph of photoRows) {
        for (const k of [ph.thumbKey, ph.webKey, ph.originalKey]) {
          if (k && !k.includes('..')) rawGalleryKeys.add(k)
        }
      }

      const matchIds = matchRows.map((m) => m.id)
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
          r2Urls.push(s.topImageUrl, s.bottomImageUrl)
        }
      }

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
    }

    await deleteR2UrlsSafely(bucket, r2Urls)
    if (bucket && rawGalleryKeys.size > 0) {
      const keyList = Array.from(rawGalleryKeys)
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

    await safeRun(() => db.delete(teamDocuments).where(eq(teamDocuments.organizationId, orgId)))
    await safeRun(() => db.delete(teamRules).where(eq(teamRules.organizationId, orgId)))
    await safeRun(() => db.delete(teamLinks).where(eq(teamLinks.organizationId, orgId)))
    await safeRun(() => db.delete(teamFaqs).where(eq(teamFaqs.organizationId, orgId)))
    await safeRun(() => db.delete(relatedTeams).where(eq(relatedTeams.organizationId, orgId)))
    await safeRun(() => db.delete(venues).where(eq(venues.organizationId, orgId)))
    await safeRun(() => db.delete(tournaments).where(eq(tournaments.organizationId, orgId)))

    await c.env.DB.prepare(`DELETE FROM teams WHERE organization_id = ?`).bind(orgId).run()
    await c.env.DB.prepare(`DELETE FROM organization_members WHERE organization_id = ?`).bind(orgId).run()
    await c.env.DB.prepare(`DELETE FROM organizations WHERE id = ?`).bind(orgId).run()

    invalidateCallerTeamAccessBurstCache()
    return c.json({ success: true })
  } catch (e) {
    console.error("クラブ削除エラー:", e)
    return c.json({ success: false, error: 'Failed to delete organization' }, 500)
  }
})

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 💡 5. クラブ（組織）の更新 (カテゴリ変更に対応！)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
app.patch('/:orgId', async (c) => {
  const access = await resolveCallerTeamAccess(c)
  if (!access.sessionUser) return c.json({ error: 'Unauthorized' }, 401)

  const orgId = c.req.param('orgId')
  const body = await c.req.json<{ name: string; category?: string }>()
  const db = drizzle(c.env.DB)
  const candidateIds = access.candidateUserIds.length > 0
    ? access.candidateUserIds
    : [access.sessionUser.id]

  try {
    const member = await db.select().from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), inArray(organizationMembers.userId, candidateIds))).get()

    if (!access.isSystemAdmin && (!member || (member.role !== 'OWNER' && member.role !== 'OPPONENT_MANAGER'))) {
      return c.json({ error: '権限がありません' }, 403)
    }

    // 💡 category が送られてきた場合は一緒に更新
    if (body.category) {
      await c.env.DB.prepare(`UPDATE organizations SET name = ?, category = ? WHERE id = ?`)
        .bind(body.name, body.category, orgId).run()
    } else {
      await c.env.DB.prepare(`UPDATE organizations SET name = ? WHERE id = ?`)
        .bind(body.name, orgId).run()
    }

    return c.json({ success: true })
  } catch (e) {
    console.error("クラブ更新エラー:", e)
    return c.json({ success: false, error: 'Failed to update organization' }, 500)
  }
})

export default app
