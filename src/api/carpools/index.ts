// filepath: src/api/carpools/index.ts
/* 💡 iScoreCloud 規約: 
   1. 統一されたDBアクセス: drizzle(c.env.DB) を使用。
   2. 配車管理（マイカー情報、親子関係）のCRUDを提供。 */

import { Hono } from 'hono';
import { drizzle } from 'drizzle-orm/d1';
import { eq, and, or, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { 
  memberCars, parentChildRelations, eventCarpoolSettings, 
  eventCarpools, eventCarpoolRiders 
} from '@/db/schema/carpool';
import { teamEquipments } from '@/db/schema/equipment';
import { teamMembers, players } from '@/db/schema/team';
import { events, attendances } from '@/db/schema/attendance';
import { resolveCallerTeamAccess, type CallerTeamAccess } from '@/lib/team-access';
import type { WorkerEnv } from '@/types/api';

const app = new Hono<{ Bindings: WorkerEnv }>();

async function resolveCallerMemberIdsInTeam(
  db: ReturnType<typeof drizzle>,
  teamId: string,
  access: CallerTeamAccess
): Promise<Set<string>> {
  const ids = new Set<string>();
  const grantMemberId = access.teamRoles.get(teamId)?.memberId;
  if (grantMemberId) ids.add(grantMemberId);
  if (access.candidateUserIds.length > 0) {
    const rows = await db
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, teamId),
          inArray(teamMembers.userId, access.candidateUserIds)
        )
      )
      .all();
    for (const r of rows) ids.add(r.id);
  }
  return ids;
}

// ==========================================
// 🚗 車両情報 (memberCars) API
// ==========================================

/**
 * 📋 特定メンバーの登録車両を取得
 * GET /api/carpools/cars?teamId=xxx&ownerId=xxx
 */
app.get('/cars', async (c) => {
  const teamId = c.req.query('teamId');
  const ownerId = c.req.query('ownerId');

  if (!teamId || !ownerId) {
    return c.json({ success: false, error: "teamId と ownerId が必要です。" }, 400);
  }

  const db = drizzle(c.env.DB);
  try {
    const cars = await db.select()
      .from(memberCars)
      .where(and(
        eq(memberCars.teamId, teamId),
        or(
          eq(memberCars.ownerId, ownerId),
          eq(memberCars.ownerId2, ownerId)
        )
      ));
    return c.json({ success: true, data: cars });
  } catch (err: unknown) {
    console.error(`[Fetch Member Cars Error]:`, err);
    return c.json({ success: false, error: "車両情報の取得に失敗しました。" }, 500);
  }
});

/**
 * 📋 チームの登録車両一覧を取得（所有者情報付き）
 * GET /api/carpools/cars/list?teamId=xxx
 */
app.get('/cars/list', async (c) => {
  const teamId = c.req.query('teamId');
  if (!teamId) {
    return c.json({ success: false, error: "teamId が必要です。" }, 400);
  }

  const db = drizzle(c.env.DB);
  try {
    const owner2 = alias(teamMembers, 'owner2');
    const list = await db.select({
      id: memberCars.id,
      teamId: memberCars.teamId,
      ownerId: memberCars.ownerId,
      ownerName: teamMembers.name,
      ownerId2: memberCars.ownerId2,
      ownerName2: owner2.name,
      name: memberCars.name,
      color: memberCars.color,
      colorCode: memberCars.colorCode,
      numberPlate: memberCars.numberPlate,
      capacity: memberCars.capacity,
      fuelEfficiency: memberCars.fuelEfficiency,
      carType: memberCars.carType,
      createdAt: memberCars.createdAt
    })
    .from(memberCars)
    .leftJoin(teamMembers, eq(memberCars.ownerId, teamMembers.id))
    .leftJoin(owner2, eq(memberCars.ownerId2, owner2.id))
    .where(eq(memberCars.teamId, teamId));

    return c.json({ success: true, data: list });
  } catch (err: unknown) {
    console.error(`[Fetch Cars List Error]:`, err);
    return c.json({ success: false, error: "車両一覧の取得に失敗しました。" }, 500);
  }
});

/**
 * 📋 車両情報の登録・更新
 * POST /api/carpools/cars
 */
app.post('/cars', async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json<{
      id?: string;
      teamId?: string;
      ownerId?: string | null;
      ownerId2?: string | null;
      name?: string;
      color?: string | null;
      colorCode?: string | null;
      numberPlate?: string | null;
      capacity?: number;
      fuelEfficiency?: number;
      carType?: "normal" | "cargo" | "bus";
    }>();
    const { id, teamId, ownerId, ownerId2, name, color, colorCode, numberPlate, capacity, fuelEfficiency, carType } = body;

    const isBus = carType === "bus";
    const cleanOwnerId = ownerId?.trim() || null;
    const cleanOwnerId2 = ownerId2?.trim() || null;
    if (!teamId || (!isBus && !cleanOwnerId) || !name?.trim()) {
      return c.json({ success: false, error: isBus ? "必須項目 (teamId, name) が不足しています。" : "必須項目 (teamId, ownerId, name) が不足しています。" }, 400);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canMutateTeamData(teamId)) {
      return c.json({ success: false, error: "このチームの車両情報を編集する権限がありません。" }, 403);
    }

    // ownerId / ownerId2 が同一チームのメンバーであることを検証
    const ownersToVerify = Array.from(
      new Set([cleanOwnerId, cleanOwnerId2].filter((v): v is string => Boolean(v)))
    );
    if (ownersToVerify.length > 0) {
      const validOwners = await db
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.teamId, teamId),
            inArray(teamMembers.id, ownersToVerify)
          )
        )
        .all();
      const validOwnerIds = new Set(validOwners.map((o) => o.id));
      if (ownersToVerify.some((oid) => !validOwnerIds.has(oid))) {
        return c.json({ success: false, error: "指定された所有者はこのチームに所属していません。" }, 400);
      }
    }

    const hasCarpoolAdmin =
      access.canEditCarpoolForTeam(teamId) || access.canManageTeamId(teamId);
    const callerMemberIds = hasCarpoolAdmin
      ? new Set<string>()
      : await resolveCallerMemberIdsInTeam(db, teamId, access);

    if (id) {
      const existingCar = await db
        .select({
          id: memberCars.id,
          ownerId: memberCars.ownerId,
          ownerId2: memberCars.ownerId2,
        })
        .from(memberCars)
        .where(and(eq(memberCars.id, id), eq(memberCars.teamId, teamId)))
        .get();
      if (!existingCar) {
        return c.json({ success: false, error: "対象の車両が見つかりません。" }, 404);
      }
      if (!hasCarpoolAdmin) {
        const ownsExisting =
          Boolean(existingCar.ownerId && callerMemberIds.has(existingCar.ownerId)) ||
          Boolean(existingCar.ownerId2 && callerMemberIds.has(existingCar.ownerId2));
        const keepsSelfAsOwner =
          Boolean(cleanOwnerId && callerMemberIds.has(cleanOwnerId)) ||
          Boolean(cleanOwnerId2 && callerMemberIds.has(cleanOwnerId2));
        if (isBus && !keepsSelfAsOwner) {
          return c.json({ success: false, error: "共有バスの登録・編集には配車管理権限が必要です。" }, 403);
        }
        if (!ownsExisting || !keepsSelfAsOwner) {
          return c.json({ success: false, error: "他メンバーの車両情報を編集する権限がありません。" }, 403);
        }
      }
    } else if (!hasCarpoolAdmin) {
      const isSelfOwner =
        Boolean(cleanOwnerId && callerMemberIds.has(cleanOwnerId)) ||
        Boolean(cleanOwnerId2 && callerMemberIds.has(cleanOwnerId2));
      if (!isSelfOwner) {
        return c.json({ success: false, error: "自分以外のメンバーの車両を登録する権限がありません。" }, 403);
      }
    }

    const carId = id || `car_${crypto.randomUUID().replace(/-/g, '')}`;

    const values = {
      id: carId,
      teamId,
      ownerId: cleanOwnerId,
      ownerId2: cleanOwnerId2,
      name: name.trim(),
      color: color ? color.trim() : null,
      colorCode: colorCode ? colorCode.trim() : null,
      numberPlate: numberPlate ? numberPlate.trim() : null,
      capacity: Number(capacity) || 4,
      fuelEfficiency: Number(fuelEfficiency) || 10,
      carType: carType || 'normal',
    };

    let result;
    if (id) {
      // 更新（teamId 一致を必須化）
      result = await db.update(memberCars)
        .set(values)
        .where(and(eq(memberCars.id, id), eq(memberCars.teamId, teamId)))
        .returning();
    } else {
      // 新規登録
      result = await db.insert(memberCars)
        .values(values)
        .returning();
    }

    return c.json({ success: true, data: result[0] });
  } catch (err: unknown) {
    console.error(`[Save Car Error]:`, err);
    return c.json({ success: false, error: "車両情報の保存に失敗しました。" }, 500);
  }
});

/**
 * 📋 車両情報の削除
 * DELETE /api/carpools/cars/:carId
 */
app.delete('/cars/:carId', async (c) => {
  const carId = c.req.param('carId');
  const db = drizzle(c.env.DB);

  try {
    const existing = await db
      .select({
        id: memberCars.id,
        teamId: memberCars.teamId,
        ownerId: memberCars.ownerId,
        ownerId2: memberCars.ownerId2,
      })
      .from(memberCars)
      .where(eq(memberCars.id, carId))
      .get();
    if (!existing) {
      return c.json({ success: true });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canMutateTeamData(existing.teamId)) {
      return c.json({ success: false, error: "このチームの車両情報を削除する権限がありません。" }, 403);
    }

    const hasCarpoolAdmin =
      access.canEditCarpoolForTeam(existing.teamId) ||
      access.canManageTeamId(existing.teamId);
    if (!hasCarpoolAdmin) {
      const callerMemberIds = await resolveCallerMemberIdsInTeam(
        db,
        existing.teamId,
        access
      );
      const isOwner =
        Boolean(existing.ownerId && callerMemberIds.has(existing.ownerId)) ||
        Boolean(existing.ownerId2 && callerMemberIds.has(existing.ownerId2));
      if (!isOwner) {
        return c.json({ success: false, error: "他メンバーの車両情報を削除する権限がありません。" }, 403);
      }
    }

    await db.batch([
      db
        .update(attendances)
        .set({ carId: null })
        .where(eq(attendances.carId, carId)),
      db
        .update(eventCarpools)
        .set({ carId: null })
        .where(eq(eventCarpools.carId, carId)),
      db
        .update(teamEquipments)
        .set({ defaultCarId: null })
        .where(
          and(
            eq(teamEquipments.teamId, existing.teamId),
            eq(teamEquipments.defaultCarId, carId)
          )
        ),
      db
        .delete(memberCars)
        .where(and(eq(memberCars.id, carId), eq(memberCars.teamId, existing.teamId))),
    ]);
    return c.json({ success: true });
  } catch (err: unknown) {
    console.error(`[Delete Car Error]:`, err);
    return c.json({ success: false, error: "車両情報の削除に失敗しました。" }, 500);
  }
});


// ==========================================
// 🔗 親子関係 (parentChildRelations) API
// ==========================================

/**
 * 📋 チームの親子関係一覧を取得
 * GET /api/carpools/family?teamId=xxx
 */
app.get('/family', async (c) => {
  const teamId = c.req.query('teamId');
  if (!teamId) {
    return c.json({ success: false, error: "teamId が必要です。" }, 400);
  }

  const db = drizzle(c.env.DB);
  try {
    const relations = await db.select({
      id: parentChildRelations.id,
      teamId: parentChildRelations.teamId,
      parentId: parentChildRelations.parentId,
      parentName: teamMembers.name,
      parentType: teamMembers.memberType,
      childId: parentChildRelations.childId,
      childName: players.name,
      uniformNumber: players.uniformNumber,
      createdAt: parentChildRelations.createdAt
    })
    .from(parentChildRelations)
    .leftJoin(teamMembers, eq(parentChildRelations.parentId, teamMembers.id))
    .leftJoin(players, eq(parentChildRelations.childId, players.id))
    .where(eq(parentChildRelations.teamId, teamId));

    return c.json({ success: true, data: relations });
  } catch (err: unknown) {
    console.error(`[Fetch Family Relations Error]:`, err);
    return c.json({ success: false, error: "親子関係一覧の取得に失敗しました。" }, 500);
  }
});

/**
 * 📋 親子関係の紐付け（作成・更新）
 * POST /api/carpools/family
 */
app.post('/family', async (c) => {
  const db = drizzle(c.env.DB);
  try {
    const body = await c.req.json<{ teamId?: string; parentId?: string; childId?: string }>();
    const { teamId, parentId, childId } = body;

    if (!teamId || !parentId || !childId) {
      return c.json({ success: false, error: "必須項目 (teamId, parentId, childId) が不足しています。" }, 400);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canMutateTeamData(teamId)) {
      return c.json({ success: false, error: "このチームの親子関係を編集する権限がありません。" }, 403);
    }

    const canManageOthers =
      access.canEditCarpoolForTeam(teamId) ||
      access.canManagePlayersForTeam(teamId) ||
      access.canManageTeamId(teamId);
    if (!canManageOthers) {
      const callerMemberIds = await resolveCallerMemberIdsInTeam(db, teamId, access);
      if (!callerMemberIds.has(parentId)) {
        return c.json({ success: false, error: "他メンバーの親子関係を編集する権限がありません。" }, 403);
      }
    }

    // 同一チーム内のメンバー・選手か検証
    const [validParent, validChild] = await Promise.all([
      db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.id, parentId), eq(teamMembers.teamId, teamId))).get(),
      db.select({ id: players.id }).from(players).where(and(eq(players.id, childId), eq(players.teamId, teamId))).get(),
    ]);
    if (!validParent || !validChild) {
      return c.json({ success: false, error: "指定された保護者または選手がチーム内に存在しません。" }, 400);
    }

    // 既に存在するか確認 (二重登録の防止)
    const existing = await db.select()
      .from(parentChildRelations)
      .where(and(
        eq(parentChildRelations.teamId, teamId),
        eq(parentChildRelations.parentId, parentId),
        eq(parentChildRelations.childId, childId)
      ));

    if (existing.length > 0) {
      return c.json({ success: true, data: existing[0] });
    }

    const relationId = `pc_${crypto.randomUUID().replace(/-/g, '')}`;
    const result = await db.insert(parentChildRelations)
      .values({
        id: relationId,
        teamId,
        parentId,
        childId,
      })
      .returning();

    return c.json({ success: true, data: result[0] });
  } catch (err: unknown) {
    console.error(`[Save Family Relation Error]:`, err);
    return c.json({ success: false, error: "親子関係の保存に失敗しました。" }, 500);
  }
});

/**
 * 📋 親子関係の解除
 * DELETE /api/carpools/family/:relationId
 */
app.delete('/family/:relationId', async (c) => {
  const relationId = c.req.param('relationId');
  const db = drizzle(c.env.DB);

  try {
    const existing = await db
      .select({
        id: parentChildRelations.id,
        teamId: parentChildRelations.teamId,
        parentId: parentChildRelations.parentId,
      })
      .from(parentChildRelations)
      .where(eq(parentChildRelations.id, relationId))
      .get();
    if (!existing) {
      return c.json({ success: true });
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canMutateTeamData(existing.teamId)) {
      return c.json({ success: false, error: "このチームの親子関係を解除する権限がありません。" }, 403);
    }

    const canManageOthers =
      access.canEditCarpoolForTeam(existing.teamId) ||
      access.canManagePlayersForTeam(existing.teamId) ||
      access.canManageTeamId(existing.teamId);
    if (!canManageOthers) {
      const callerMemberIds = await resolveCallerMemberIdsInTeam(
        db,
        existing.teamId,
        access
      );
      if (!callerMemberIds.has(existing.parentId)) {
        return c.json({ success: false, error: "他メンバーの親子関係を解除する権限がありません。" }, 403);
      }
    }

    await db.delete(parentChildRelations)
      .where(and(eq(parentChildRelations.id, relationId), eq(parentChildRelations.teamId, existing.teamId)));
    return c.json({ success: true });
  } catch (err: unknown) {
    console.error(`[Delete Family Relation Error]:`, err);
    return c.json({ success: false, error: "親子関係の解除に失敗しました。" }, 500);
  }
});

// ==========================================
// 📅 イベント別配車アサイン (eventCarpools / riders / settings) API
// ==========================================

/**
 * 📋 イベントの配車設定・アサイン情報を一括取得
 * GET /api/carpools/events/:eventId
 */
app.get('/events/:eventId', async (c) => {
  const eventId = c.req.param('eventId');
  const db = drizzle(c.env.DB);

  try {
    // 1. イベント詳細とチームIDを取得
    const eventDetail = await db.select({
      id: events.id,
      teamId: events.teamId,
      title: events.title,
      startAt: events.startAt,
      location: events.location,
      status: events.status
    })
    .from(events)
    .where(eq(events.id, eventId))
    .get();

    if (!eventDetail) {
      return c.json({ success: false, error: "指定されたイベントが見つかりません。" }, 404);
    }
    const teamId = eventDetail.teamId;

    // 2. 配車全体の設定を取得 (なければデフォルト値)
    let settings = await db.select()
      .from(eventCarpoolSettings)
      .where(eq(eventCarpoolSettings.eventId, eventId))
      .get();

    if (!settings) {
      settings = {
        id: "",
        eventId,
        distanceKm: 0,
        gasolinePrice: 170,
        splitMethod: "by_team" as const,
        noParentChild: true,
        routeConfigJson: null,
      };
    }

    // 3. 親子関係を取得 (親子同乗警告のため)
    const familyRelations = await db.select()
      .from(parentChildRelations)
      .where(eq(parentChildRelations.teamId, teamId));

    // 4. 車両マスタを取得 (マイカー情報)
    const masterCars = await db.select()
      .from(memberCars)
      .where(eq(memberCars.teamId, teamId));

    // 5. 出席するメンバー（選手 ＆ 大人）の一覧と出欠ステータスを取得
    const attendees = await db.select({
      id: attendances.id,
      eventId: attendances.eventId,
      playerId: attendances.playerId,
      memberId: attendances.memberId,
      userId: attendances.userId,
      status: attendances.status,
      hasCar: attendances.hasCar,
      carId: attendances.carId,
      playerName: players.name,
      playerNumber: players.uniformNumber,
      memberName: teamMembers.name,
      memberType: teamMembers.memberType
    })
    .from(attendances)
    .leftJoin(players, eq(attendances.playerId, players.id))
    .leftJoin(teamMembers, eq(attendances.memberId, teamMembers.id))
    .where(and(
      eq(attendances.eventId, eventId),
      inArray(attendances.status, ['present', 'partial', 'late'])
    ));

    // 6. 登録済みの配車スロットを取得
    const carpools = await db.select({
      id: eventCarpools.id,
      eventId: eventCarpools.eventId,
      driverId: eventCarpools.driverId,
      driverName: teamMembers.name,
      carId: eventCarpools.carId,
      capacity: eventCarpools.capacity,
      carType: eventCarpools.carType,
      highwayFee: eventCarpools.highwayFee,
      parkingFee: eventCarpools.parkingFee
    })
    .from(eventCarpools)
    .leftJoin(teamMembers, eq(eventCarpools.driverId, teamMembers.id))
    .where(eq(eventCarpools.eventId, eventId));

    // 7. 同乗者（riders）を全配車スロットに対して取得
    const carpoolIds = carpools.map(cp => cp.id);
    interface CarpoolRiderRow {
      id: string;
      carpoolId: string;
      playerId: string | null;
      playerName: string | null;
      playerNumber: string | null;
      memberId: string | null;
      memberName: string | null;
      memberType: string | null;
    }
    let riders: CarpoolRiderRow[] = [];
    if (carpoolIds.length > 0) {
      riders = await db.select({
        id: eventCarpoolRiders.id,
        carpoolId: eventCarpoolRiders.carpoolId,
        playerId: eventCarpoolRiders.playerId,
        playerName: players.name,
        playerNumber: players.uniformNumber,
        memberId: eventCarpoolRiders.memberId,
        memberName: teamMembers.name,
        memberType: teamMembers.memberType
      })
      .from(eventCarpoolRiders)
      .leftJoin(players, eq(eventCarpoolRiders.playerId, players.id))
      .leftJoin(teamMembers, eq(eventCarpoolRiders.memberId, teamMembers.id))
      .where(inArray(eventCarpoolRiders.carpoolId, carpoolIds));
    }

    // 配車スロットと同乗者をマージ
    const carpoolsWithRiders = carpools.map(cp => ({
      ...cp,
      riders: riders.filter(r => r.carpoolId === cp.id)
    }));

    return c.json({
      success: true,
      data: {
        event: eventDetail,
        settings,
        carpools: carpoolsWithRiders,
        attendees,
        familyRelations,
        masterCars
      }
    });

  } catch (err: unknown) {
    console.error(`[Fetch Event Carpools Error]:`, err);
    return c.json({ success: false, error: "イベント配車情報の取得に失敗しました。" }, 500);
  }
});

/**
 * 📋 イベントの配車設定・アサイン情報を一括保存
 * POST /api/carpools/events/:eventId/save
 */
app.post('/events/:eventId/save', async (c) => {
  const eventId = c.req.param('eventId');
  const db = drizzle(c.env.DB);

  try {
    const eventRow = await db.select({ id: events.id, teamId: events.teamId })
      .from(events)
      .where(eq(events.id, eventId))
      .get();
    if (!eventRow) {
      return c.json({ success: false, error: "指定されたイベントが見つかりません。" }, 404);
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canEditCarpoolForTeam(eventRow.teamId) && !access.canManageTeamId(eventRow.teamId)) {
      return c.json({ success: false, error: "このイベントの配車設定を保存する権限がありません（「配車編成・管理」権限が必要です）。" }, 403);
    }

    const body = await c.req.json<{
      settings?: {
        distanceKm?: number;
        gasolinePrice?: number;
        splitMethod?: "by_team" | "by_car";
        noParentChild?: boolean;
      };
      carpools?: Array<{
        id?: string;
        driverId?: string;
        carId?: string | null;
        capacity?: number;
        carType?: "normal" | "cargo" | "bus";
        highwayFee?: number;
        parkingFee?: number;
        riders?: Array<{ playerId?: string | null; memberId?: string | null }>;
      }>;
    }>();
    const { settings, carpools } = body;

    if (!settings) {
      return c.json({ success: false, error: "settings が必要です。" }, 400);
    }

    // 1. 設定の保存 (eventCarpoolSettings) - 既存のルート設定を保持しつつ更新
    const existingSetting = await db
      .select({ routeConfigJson: eventCarpoolSettings.routeConfigJson })
      .from(eventCarpoolSettings)
      .where(eq(eventCarpoolSettings.eventId, eventId))
      .get();

    await db.delete(eventCarpoolSettings)
      .where(eq(eventCarpoolSettings.eventId, eventId));

    const settingId = `ecs_${crypto.randomUUID().replace(/-/g, '')}`;
    await db.insert(eventCarpoolSettings)
      .values({
        id: settingId,
        eventId,
        distanceKm: Number(settings.distanceKm) || 0,
        gasolinePrice: Number(settings.gasolinePrice) || 170,
        splitMethod: settings.splitMethod || 'by_team',
        noParentChild: !!settings.noParentChild,
        routeConfigJson: existingSetting?.routeConfigJson ?? null,
      });

    // 2. 既存のこのイベントの配車枠 (および同乗者) を一括削除
    const existingCarpools = await db.select({ id: eventCarpools.id })
      .from(eventCarpools)
      .where(eq(eventCarpools.eventId, eventId));
    const existingCarpoolIds = existingCarpools.map(cp => cp.id);

    if (existingCarpoolIds.length > 0) {
      await db.delete(eventCarpoolRiders)
        .where(inArray(eventCarpoolRiders.carpoolId, existingCarpoolIds));
      await db.delete(eventCarpools)
        .where(eq(eventCarpools.eventId, eventId));
    }

    // 3. 新しい配車枠および同乗者のインサート（同一チーム内マスタに厳格限定）
    if (Array.isArray(carpools) && carpools.length > 0) {
      const [validDrivers, validCars, validPlayers] = await Promise.all([
        db.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.teamId, eventRow.teamId)),
        db.select({ id: memberCars.id }).from(memberCars).where(eq(memberCars.teamId, eventRow.teamId)),
        db.select({ id: players.id }).from(players).where(eq(players.teamId, eventRow.teamId)),
      ]);
      const validDriverIds = new Set(validDrivers.map(d => d.id));
      const validCarIds = new Set(validCars.map(car => car.id));
      const validPlayerIds = new Set(validPlayers.map(p => p.id));

      for (const cp of carpools) {
        if (!cp.driverId || !validDriverIds.has(cp.driverId)) {
          console.warn(`[Save Carpool Warning] Skipping invalid driverId: ${cp.driverId}`);
          continue;
        }

        // cp.id が他イベントの ID と衝突しないよう新規 ID を発行
        const carpoolId = `cp_${crypto.randomUUID().replace(/-/g, '')}`;
        const isCarValid = cp.carId && validCarIds.has(cp.carId);

        await db.insert(eventCarpools)
          .values({
            id: carpoolId,
            eventId,
            driverId: cp.driverId,
            carId: isCarValid ? cp.carId : null,
            capacity: Number(cp.capacity) || 4,
            carType: cp.carType || 'normal',
            highwayFee: Number(cp.highwayFee) || 0,
            parkingFee: Number(cp.parkingFee) || 0
          });

        if (Array.isArray(cp.riders) && cp.riders.length > 0) {
          for (const rider of cp.riders) {
            const isPlayerValid = !!(rider.playerId && validPlayerIds.has(rider.playerId));
            const isMemberValid = !!(rider.memberId && validDriverIds.has(rider.memberId));

            if (!isPlayerValid && !isMemberValid) {
              continue;
            }

            const riderId = `cpr_${crypto.randomUUID().replace(/-/g, '')}`;
            await db.insert(eventCarpoolRiders)
              .values({
                id: riderId,
                carpoolId,
                playerId: isPlayerValid ? rider.playerId! : null,
                memberId: isMemberValid ? rider.memberId! : null
              });
          }
        }
      }
    }

    return c.json({ success: true });

  } catch (err: unknown) {
    console.error(`[Save Event Carpools Error]:`, err);
    return c.json({ success: false, error: "イベント配車の保存に失敗しました。" }, 500);
  }
});

export default app;
