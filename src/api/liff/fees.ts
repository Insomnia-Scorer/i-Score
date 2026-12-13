// filepath: src/api/liff/fees.ts
import { Hono } from "hono";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  parentChildRelations,
  playerConditionPeriods,
  players,
  teamFeeEvents,
  teamFeeRecords,
  teamMembers,
} from "@/db/schema";
import {
  buildDemoFeeLedgerBundle,
  buildFeeEventDetailItemsFromRaw,
  buildFeeTargetCandidates,
  buildFeeTargetKey,
  hasFeePayPayDestinationConfigured,
  normalizeAllowedPaymentMethods,
  normalizeFeeCategory,
  normalizeFeeEventStatus,
  normalizeFeePaymentMethod,
  normalizeFeeRecordStatus,
  parseFeeTargetKey,
  sanitizeFeeAmount,
  sanitizeFeePayPayConfig,
  sanitizeOptionalIsoDate,
  validatePayPayLinkUrlInput,
  type FeePayPayConfig,
  type FeeRosterPlayerInput,
  type FeeTargetCandidate,
} from "@/lib/liff/fee-ledger-schema";
import type { PlayerConditionPeriod } from "@/lib/liff/player-condition";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import { deleteR2UrlsSafely, validateScopedImageAssetUrl } from "@/lib/r2-cleanup";
import {
  isDemoEntityId,
  isDemoTeamId,
  resolveCallerTeamAccess,
  type CallerTeamAccess,
} from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";

const liffFeesRouter = new Hono<{ Bindings: WorkerEnv }>();
const SAFE_TEAM_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const UPLOAD_QR_MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_QR_MIME_MAP: Record<string, { ext: string; mime: string }> = {
  "image/png": { ext: "png", mime: "image/png" },
  "image/jpeg": { ext: "jpg", mime: "image/jpeg" },
  "image/jpg": { ext: "jpg", mime: "image/jpeg" },
  "image/webp": { ext: "webp", mime: "image/webp" },
  "image/gif": { ext: "gif", mime: "image/gif" },
};
const ALLOWED_QR_EXT_MAP: Record<string, { ext: string; mime: string }> = {
  png: { ext: "png", mime: "image/png" },
  jpg: { ext: "jpg", mime: "image/jpeg" },
  jpeg: { ext: "jpg", mime: "image/jpeg" },
  webp: { ext: "webp", mime: "image/webp" },
  gif: { ext: "gif", mime: "image/gif" },
};

async function cleanupUnreferencedFeeQrUrls(
  db: ReturnType<typeof drizzle>,
  bucket: R2Bucket | null | undefined,
  teamId: string,
  candidateUrls: ReadonlyArray<string | null | undefined>
): Promise<void> {
  if (!bucket || !teamId) return;
  const expectedPrefix = `/api/images/fees/${teamId}/`;
  const cleanCandidates = candidateUrls
    .map((u) => (typeof u === "string" ? u.trim() : ""))
    .filter((u) => Boolean(u && u.startsWith(expectedPrefix)));
  if (cleanCandidates.length === 0) return;

  const remainingRows = await db
    .select({ paypayConfigJson: teamFeeEvents.paypayConfigJson })
    .from(teamFeeEvents)
    .where(eq(teamFeeEvents.teamId, teamId))
    .all()
    .catch(() => []);

  const stillReferenced = new Set<string>();
  for (const row of remainingRows) {
    if (!row.paypayConfigJson) continue;
    const cfg = sanitizeFeePayPayConfig(row.paypayConfigJson);
    if (cfg.paypayQrImageUrl) {
      stillReferenced.add(cfg.paypayQrImageUrl);
    }
  }

  const unreferenced = cleanCandidates.filter((u) => !stillReferenced.has(u));
  if (unreferenced.length === 0) return;

  await deleteR2UrlsSafely(bucket, unreferenced, {
    allowedKeyPrefixes: [`fees/${teamId}/`],
  });
}

function validateAndSanitizeFeePayPayConfigInput(
  rawPayPayConfig: unknown,
  teamId: string
):
  | { ok: true; paypayConfig: FeePayPayConfig }
  | { ok: false; error: string } {
  if (
    rawPayPayConfig &&
    typeof rawPayPayConfig === "object" &&
    !Array.isArray(rawPayPayConfig)
  ) {
    const rec = rawPayPayConfig as Record<string, unknown>;
    const linkCheck = validatePayPayLinkUrlInput(rec.paypayLinkUrl);
    if (!linkCheck.ok) {
      return { ok: false, error: linkCheck.error };
    }
    const rawQr =
      typeof rec.paypayQrImageUrl === "string"
        ? rec.paypayQrImageUrl.trim()
        : "";
    if (rawQr && rawQr !== "/liff-logo.png") {
      const expectedPrefix = `/api/images/fees/${teamId}/`;
      const assetCheck = validateScopedImageAssetUrl(rawQr, {
        allowedR2KeyPrefixes: [`fees/${teamId}/`],
      });
      if (!assetCheck.ok || !rawQr.startsWith(expectedPrefix)) {
        return {
          ok: false,
          error: assetCheck.ok
            ? "PayPay QRコード画像はアップロードされた正規画像のみ指定できます"
            : assetCheck.error,
        };
      }
    }
    return {
      ok: true,
      paypayConfig: sanitizeFeePayPayConfig({
        ...rec,
        paypayLinkUrl: linkCheck.url,
      }),
    };
  }
  return {
    ok: true,
    paypayConfig: sanitizeFeePayPayConfig(rawPayPayConfig),
  };
}

function getTodayJstDateKey(): string {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

export function canManageTeamFees(
  access: CallerTeamAccess,
  teamId: string
): boolean {
  return (
    access.canManageTeamId(teamId) ||
    access.canManageOpsForTeam(teamId) ||
    access.canManagePlayersForTeam(teamId) ||
    access.canEditScheduleForTeam(teamId)
  );
}

interface IncomingTargetEntry {
  targetKey?: unknown;
  amount?: unknown;
}

function normalizeIncomingTargets(
  rawTargets: unknown,
  candidates: readonly FeeTargetCandidate[],
  defaultAmount: number,
  existingRecords?: ReadonlyArray<{
    targetType: string;
    targetId: string;
    targetName: string;
    uniformNumber: string | null;
  }>
): Array<{
  targetKey: string;
  targetType: "player" | "member";
  targetId: string;
  targetName: string;
  uniformNumber: string | null;
  amount: number;
}> {
  if (!Array.isArray(rawTargets)) return [];
  const candByKey = new Map(candidates.map((c) => [c.targetKey, c]));
  const existingByKey = new Map(
    (existingRecords || []).map((r) => [
      buildFeeTargetKey(
        r.targetType === "member" ? "member" : "player",
        r.targetId
      ),
      r,
    ])
  );
  const seen = new Set<string>();
  const out: Array<{
    targetKey: string;
    targetType: "player" | "member";
    targetId: string;
    targetName: string;
    uniformNumber: string | null;
    amount: number;
  }> = [];

  for (const raw of rawTargets) {
    let keyStr = "";
    let rawAmount: unknown = undefined;
    if (typeof raw === "string") {
      keyStr = raw.trim();
    } else if (raw && typeof raw === "object") {
      const entry = raw as IncomingTargetEntry;
      if (typeof entry.targetKey === "string") {
        keyStr = entry.targetKey.trim();
      }
      rawAmount = entry.amount;
    }
    if (!keyStr || seen.has(keyStr)) continue;
    const parsed = parseFeeTargetKey(keyStr);
    if (!parsed) continue;
    const cand = candByKey.get(keyStr);
    const ex = existingByKey.get(keyStr);
    if (!cand && !ex) continue;

    seen.add(keyStr);
    out.push({
      targetKey: keyStr,
      targetType: parsed.targetType,
      targetId: parsed.targetId,
      targetName: cand ? cand.name : ex!.targetName,
      uniformNumber: cand ? cand.uniformNumber : ex!.uniformNumber,
      amount:
        rawAmount !== undefined
          ? sanitizeFeeAmount(rawAmount, defaultAmount)
          : defaultAmount,
    });
    if (out.length >= 300) break;
  }
  return out;
}

async function loadTeamFeeCandidates(params: {
  d1: D1Database;
  teamId: string;
  access: CallerTeamAccess;
  queryUserName: string;
  todayKey: string;
}) {
  const db = drizzle(params.d1);
  const [playerRows, memberRows, relationRows, condPeriodRows] = await db.batch([
    db
      .select({
        id: players.id,
        name: players.name,
        nameKana: players.nameKana,
        uniformNumber: players.uniformNumber,
        userId: players.userId,
        isActive: players.isActive,
        conditionStatus: players.conditionStatus,
      })
      .from(players)
      .where(eq(players.teamId, params.teamId)),
    db
      .select({
        id: teamMembers.id,
        userId: teamMembers.userId,
        name: teamMembers.name,
        nameKana: teamMembers.nameKana,
        memberType: teamMembers.memberType,
        role: teamMembers.role,
        subRoles: teamMembers.subRoles,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, params.teamId)),
    db
      .select({
        parentId: parentChildRelations.parentId,
        childId: parentChildRelations.childId,
      })
      .from(parentChildRelations)
      .where(eq(parentChildRelations.teamId, params.teamId)),
    db
      .select()
      .from(playerConditionPeriods)
      .where(eq(playerConditionPeriods.teamId, params.teamId)),
  ]);

  const periodsByPlayer = new Map<string, PlayerConditionPeriod[]>();
  for (const cp of condPeriodRows) {
    const list = periodsByPlayer.get(cp.playerId) || [];
    list.push({
      id: cp.id,
      playerId: cp.playerId,
      status:
        cp.status === "on_leave" ||
        cp.status === "rehab" ||
        cp.status === "restricted"
          ? cp.status
          : "restricted",
      startDate: cp.startDate,
      endDate: cp.endDate,
      privateNote: null,
    });
    periodsByPlayer.set(cp.playerId, list);
  }

  const enrichedPlayers: FeeRosterPlayerInput[] = playerRows.map((p) => ({
    ...p,
    conditionPeriods: periodsByPlayer.get(p.id) || [],
  }));

  const callerName =
    params.access.primaryUserName ||
    params.access.headerUserName ||
    params.queryUserName ||
    "";

  return buildFeeTargetCandidates({
    players: enrichedPlayers,
    teamMembers: memberRows,
    relations: relationRows,
    candidateUserIds: params.access.candidateUserIds,
    callerPrimaryUserId: params.access.primaryUserId,
    callerUserName: callerName,
    todayKey: params.todayKey,
  });
}

// =========================================================
// GET /api/liff/fees?teamId=...
// 単一 db.batch() による一括取得（N+1ゼロ・JOIN衝突ゼロ）
// =========================================================
liffFeesRouter.get("/", async (c) => {
  const teamId = (c.req.query("teamId") || "").trim();
  const queryUserName = (c.req.query("userName") || "").trim();
  const todayKey = getTodayJstDateKey();

  if (!teamId || isDemoTeamId(teamId)) {
    const demo = buildDemoFeeLedgerBundle(todayKey);
    return c.json({
      success: true,
      isDemo: true,
      canManageFees: true,
      myDisplayName: demo.myDisplayName,
      candidates: demo.candidates,
      events: demo.events,
    });
  }

  try {
    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        {
          success: false,
          error: "このチームの集金台帳へのアクセス権限がありません",
          isForbidden: true,
        },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const [
      eventRows,
      recordRows,
      playerRows,
      memberRows,
      relationRows,
      condPeriodRows,
    ] = await db.batch([
      db
        .select()
        .from(teamFeeEvents)
        .where(eq(teamFeeEvents.teamId, teamId))
        .orderBy(desc(teamFeeEvents.createdAt)),
      db
        .select()
        .from(teamFeeRecords)
        .where(eq(teamFeeRecords.teamId, teamId)),
      db
        .select({
          id: players.id,
          name: players.name,
          nameKana: players.nameKana,
          uniformNumber: players.uniformNumber,
          userId: players.userId,
          isActive: players.isActive,
          conditionStatus: players.conditionStatus,
        })
        .from(players)
        .where(eq(players.teamId, teamId)),
      db
        .select({
          id: teamMembers.id,
          userId: teamMembers.userId,
          name: teamMembers.name,
          nameKana: teamMembers.nameKana,
          memberType: teamMembers.memberType,
          role: teamMembers.role,
          subRoles: teamMembers.subRoles,
          status: teamMembers.status,
        })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId)),
      db
        .select({
          parentId: parentChildRelations.parentId,
          childId: parentChildRelations.childId,
        })
        .from(parentChildRelations)
        .where(eq(parentChildRelations.teamId, teamId)),
      db
        .select()
        .from(playerConditionPeriods)
        .where(eq(playerConditionPeriods.teamId, teamId)),
    ]);

    const periodsByPlayer = new Map<string, PlayerConditionPeriod[]>();
    for (const cp of condPeriodRows) {
      const list = periodsByPlayer.get(cp.playerId) || [];
      list.push({
        id: cp.id,
        playerId: cp.playerId,
        status:
          cp.status === "on_leave" ||
          cp.status === "rehab" ||
          cp.status === "restricted"
            ? cp.status
            : "restricted",
        startDate: cp.startDate,
        endDate: cp.endDate,
        privateNote: null,
      });
      periodsByPlayer.set(cp.playerId, list);
    }

    const enrichedPlayers: FeeRosterPlayerInput[] = playerRows.map((p) => ({
      ...p,
      conditionPeriods: periodsByPlayer.get(p.id) || [],
    }));

    const callerName =
      access.primaryUserName || access.headerUserName || queryUserName || "";

    const roster = buildFeeTargetCandidates({
      players: enrichedPlayers,
      teamMembers: memberRows,
      relations: relationRows,
      candidateUserIds: access.candidateUserIds,
      callerPrimaryUserId: access.primaryUserId,
      callerUserName: callerName,
      todayKey,
    });

    const canManageFees = canManageTeamFees(access, teamId);
    const rawEvents = buildFeeEventDetailItemsFromRaw({
      eventRows,
      recordRows,
      candidates: roster.candidates,
      myTargetKeys: roster.myTargetKeys,
      todayKey,
    });

    const events = canManageFees
      ? rawEvents
      : rawEvents.map((ev) => {
          const sanitizedRecords = ev.records.map((rec) => {
            if (rec.isMyTarget) {
              return {
                ...rec,
                adminNote: "",
              };
            }
            return {
              ...rec,
              adminNote: "",
              payerNote: "",
              paymentMethod: null,
              paymentMethodLabel: "",
              paymentMethodIcon: "",
              reportedByName: null,
            };
          });
          return {
            ...ev,
            records: sanitizedRecords,
            myTargetRecords: sanitizedRecords.filter((r) => r.isMyTarget),
          };
        });

    return c.json({
      success: true,
      isDemo: false,
      canManageFees,
      myDisplayName: roster.myDisplayName,
      candidates: roster.candidates,
      events,
    });
  } catch (err) {
    console.error("[GET /api/liff/fees] Error:", err);
    return c.json(
      { success: false, error: "集金チェック台帳の取得に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/fees/upload-qr — PayPay QRコード画像のR2アップロード
// =========================================================
liffFeesRouter.post("/upload-qr", async (c) => {
  try {
    const formData = await c.req.formData();
    const file = formData.get("file");
    const teamId = String(formData.get("teamId") || "").trim();

    if (!teamId || !SAFE_TEAM_ID_RE.test(teamId)) {
      return c.json(
        { success: false, error: "有効なチームIDが指定されていません" },
        400
      );
    }

    if (isDemoTeamId(teamId)) {
      return c.json({
        success: true,
        isDemo: true,
        url: "/liff-logo.png",
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !canManageTeamFees(access, teamId)) {
      return c.json(
        { success: false, error: "PayPay QRコードのアップロード権限がありません" },
        403
      );
    }

    if (!(file instanceof File) || file.size <= 0) {
      return c.json(
        {
          success: false,
          error: "アップロードするQRコード画像ファイルを選択してください",
        },
        400
      );
    }

    if (file.size > UPLOAD_QR_MAX_BYTES) {
      return c.json(
        {
          success: false,
          error: "QRコード画像は5MB以下のファイルを選択してください",
        },
        400
      );
    }

    const normalizedMime = (file.type || "").trim().toLowerCase();
    const fileExt =
      (file.name || "").split(".").pop()?.trim().toLowerCase() || "";
    const resolvedType =
      ALLOWED_QR_MIME_MAP[normalizedMime] ||
      ALLOWED_QR_EXT_MAP[fileExt] ||
      null;
    if (!resolvedType) {
      return c.json(
        {
          success: false,
          error: "PNG / JPEG / WebP / GIF形式の画像を選択してください",
        },
        400
      );
    }

    if (!c.env.BUCKET) {
      return c.json(
        { success: false, error: "画像ストレージが設定されていません" },
        500
      );
    }

    const r2Key = `fees/${teamId}/paypay-qr-${Date.now()}-${crypto
      .randomUUID()
      .slice(0, 8)}.${resolvedType.ext}`;
    const arrayBuffer = await file.arrayBuffer();
    await c.env.BUCKET.put(r2Key, arrayBuffer, {
      httpMetadata: { contentType: resolvedType.mime },
    });

    return c.json({
      success: true,
      url: `/api/images/${r2Key}`,
    });
  } catch (err: unknown) {
    console.error("[POST /api/liff/fees/upload-qr Error]:", err);
    return c.json(
      {
        success: false,
        error: "PayPay QRコード画像のアップロードに失敗しました",
      },
      500
    );
  }
});

// =========================================================
// DELETE /api/liff/fees/upload-qr — 未保存・差し替え済みのPayPay QR画像をR2から安全削除
// =========================================================
liffFeesRouter.delete("/upload-qr", async (c) => {
  try {
    const body = (await c.req.json()) as { teamId?: string; url?: string };
    const teamId = (body.teamId || "").trim();
    const url = (body.url || "").trim();

    if (!teamId || !SAFE_TEAM_ID_RE.test(teamId) || !url) {
      return c.json(
        {
          success: false,
          error: "削除対象のチームIDまたは画像URLが指定されていません",
        },
        400
      );
    }

    if (isDemoTeamId(teamId) || url === "/liff-logo.png") {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !canManageTeamFees(access, teamId)) {
      return c.json(
        { success: false, error: "PayPay QRコードの削除権限がありません" },
        403
      );
    }

    const assetCheck = validateScopedImageAssetUrl(url, {
      allowedR2KeyPrefixes: [`fees/${teamId}/`],
    });
    if (!assetCheck.ok || !url.startsWith(`/api/images/fees/${teamId}/`)) {
      return c.json(
        {
          success: false,
          error: assetCheck.ok
            ? "PayPay QRコード画像のパスが不正です"
            : assetCheck.error,
        },
        400
      );
    }

    const db = drizzle(c.env.DB);
    await cleanupUnreferencedFeeQrUrls(db, c.env.BUCKET, teamId, [url]);

    return c.json({ success: true });
  } catch (err: unknown) {
    console.error("[DELETE /api/liff/fees/upload-qr Error]:", err);
    return c.json(
      { success: false, error: "PayPay QRコード画像の削除に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/fees
// 集金イベント新規作成（管理者・会計担当・予定編集権限）
// =========================================================
liffFeesRouter.post("/", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      title?: string;
      category?: unknown;
      defaultAmount?: unknown;
      dueDate?: unknown;
      allowedMethods?: unknown;
      paymentGuide?: unknown;
      paypayConfig?: unknown;
      targets?: unknown;
      authorName?: unknown;
    };

    const teamId = (body.teamId || "").trim();
    const title =
      typeof body.title === "string" ? body.title.trim().slice(0, 100) : "";
    const defaultAmount = sanitizeFeeAmount(body.defaultAmount, 0);

    if (!teamId || !title) {
      return c.json(
        { success: false, error: "集金項目名を入力してください" },
        400
      );
    }

    if (isDemoTeamId(teamId)) {
      return c.json({
        success: true,
        isDemo: true,
        feeEventId: `demo-fee-${Date.now()}`,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.isAuthenticated || !canManageTeamFees(access, teamId)) {
      return c.json(
        { success: false, error: "集金イベントを作成する権限がありません" },
        403
      );
    }

    const paypayCheck = validateAndSanitizeFeePayPayConfigInput(
      body.paypayConfig,
      teamId
    );
    if (!paypayCheck.ok) {
      return c.json({ success: false, error: paypayCheck.error }, 400);
    }
    const paypayConfigJson =
      hasFeePayPayDestinationConfigured(paypayCheck.paypayConfig) ||
      paypayCheck.paypayConfig.paypayDisplayName
        ? JSON.stringify(paypayCheck.paypayConfig)
        : null;

    const todayKey = getTodayJstDateKey();
    const roster = await loadTeamFeeCandidates({
      d1: c.env.DB,
      teamId,
      access,
      queryUserName:
        typeof body.authorName === "string" ? body.authorName.trim() : "",
      todayKey,
    });

    const normalizedTargets = normalizeIncomingTargets(
      body.targets,
      roster.candidates,
      defaultAmount
    );

    if (normalizedTargets.length === 0) {
      return c.json(
        { success: false, error: "集金対象のメンバーを1名以上選択してください" },
        400
      );
    }

    const category = normalizeFeeCategory(body.category);
    const dueDate = sanitizeOptionalIsoDate(body.dueDate);
    const allowedMethods = normalizeAllowedPaymentMethods(body.allowedMethods);
    const paymentGuide =
      typeof body.paymentGuide === "string"
        ? body.paymentGuide.trim().slice(0, 2000)
        : "";
    const authorName =
      (typeof body.authorName === "string" ? body.authorName.trim() : "") ||
      roster.myDisplayName ||
      "会計・スタッフ";

    const db = drizzle(c.env.DB);
    const nowDate = new Date();
    const feeEventId = `fev_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

    await db.insert(teamFeeEvents).values({
      id: feeEventId,
      teamId,
      title,
      category,
      defaultAmount,
      dueDate,
      allowedMethodsJson: JSON.stringify(allowedMethods),
      paymentGuide: paymentGuide || null,
      paypayConfigJson,
      status: "open",
      createdByUserId: access.primaryUserId || null,
      createdByName: authorName.slice(0, 60),
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    // D1 バインドパラメータ上限（100個）を余裕で下回るよう 5件ずつチャンク一括INSERT
    const recordValues = normalizedTargets.map((t) => ({
      id: `frec_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
      feeEventId,
      teamId,
      targetType: t.targetType,
      targetId: t.targetId,
      targetName: t.targetName.slice(0, 60),
      uniformNumber: t.uniformNumber,
      amount: t.amount,
      status: "unpaid",
      updatedAt: nowDate,
    }));

    const CHUNK_SIZE = 5;
    const insertStatements = [];
    for (let i = 0; i < recordValues.length; i += CHUNK_SIZE) {
      insertStatements.push(
        db
          .insert(teamFeeRecords)
          .values(recordValues.slice(i, i + CHUNK_SIZE))
      );
    }
    if (insertStatements.length > 0) {
      await db.batch(insertStatements as [typeof insertStatements[0], ...typeof insertStatements]);
    }

    return c.json({
      success: true,
      isDemo: false,
      feeEventId,
    });
  } catch (err) {
    console.error("[POST /api/liff/fees] Error:", err);
    return c.json(
      { success: false, error: "集金イベントの作成に失敗しました" },
      500
    );
  }
});

// =========================================================
// PUT /api/liff/fees/:id
// 集金イベント編集（既存の申告・受領履歴を非破壊で保護）
// =========================================================
liffFeesRouter.put("/:id", async (c) => {
  try {
    const feeEventId = (c.req.param("id") || "").trim();
    const body = (await c.req.json()) as {
      teamId?: string;
      title?: string;
      category?: unknown;
      defaultAmount?: unknown;
      dueDate?: unknown;
      allowedMethods?: unknown;
      paymentGuide?: unknown;
      paypayConfig?: unknown;
      status?: unknown;
      targets?: unknown;
    };

    const requestedTeamId = (body.teamId || "").trim();
    if (!feeEventId) {
      return c.json({ success: false, error: "集金イベントIDが必要です" }, 400);
    }

    if (isDemoTeamId(requestedTeamId) || isDemoEntityId(feeEventId)) {
      return c.json({ success: true, isDemo: true, feeEventId });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    const db = drizzle(c.env.DB);

    const existing = await db
      .select()
      .from(teamFeeEvents)
      .where(eq(teamFeeEvents.id, feeEventId))
      .get();

    if (!existing || (requestedTeamId && existing.teamId !== requestedTeamId)) {
      return c.json(
        { success: false, error: "対象の集金イベントが見つかりません" },
        404
      );
    }

    if (!access.isAuthenticated || !canManageTeamFees(access, existing.teamId)) {
      return c.json(
        { success: false, error: "集金イベントを編集する権限がありません" },
        403
      );
    }

    const nextTitle =
      typeof body.title === "string"
        ? body.title.trim().slice(0, 100)
        : existing.title;
    if (!nextTitle) {
      return c.json(
        { success: false, error: "集金項目名を入力してください" },
        400
      );
    }

    const prevPayPayConfig = sanitizeFeePayPayConfig(existing.paypayConfigJson);
    const prevQrUrl = prevPayPayConfig.paypayQrImageUrl;
    let nextPayPayConfigJson = existing.paypayConfigJson ?? null;
    let nextQrUrl = prevQrUrl;

    if (body.paypayConfig !== undefined) {
      const paypayCheck = validateAndSanitizeFeePayPayConfigInput(
        body.paypayConfig,
        existing.teamId
      );
      if (!paypayCheck.ok) {
        return c.json({ success: false, error: paypayCheck.error }, 400);
      }
      nextPayPayConfigJson =
        hasFeePayPayDestinationConfigured(paypayCheck.paypayConfig) ||
        paypayCheck.paypayConfig.paypayDisplayName
          ? JSON.stringify(paypayCheck.paypayConfig)
          : null;
      nextQrUrl = paypayCheck.paypayConfig.paypayQrImageUrl;
    }

    const nextDefaultAmount =
      body.defaultAmount !== undefined
        ? sanitizeFeeAmount(body.defaultAmount, existing.defaultAmount)
        : existing.defaultAmount;
    const nextCategory =
      body.category !== undefined
        ? normalizeFeeCategory(body.category)
        : normalizeFeeCategory(existing.category);
    const nextDueDate =
      body.dueDate !== undefined
        ? sanitizeOptionalIsoDate(body.dueDate)
        : existing.dueDate;
    const nextAllowedMethods =
      body.allowedMethods !== undefined
        ? normalizeAllowedPaymentMethods(body.allowedMethods)
        : normalizeAllowedPaymentMethods(existing.allowedMethodsJson);
    const nextPaymentGuide =
      body.paymentGuide !== undefined
        ? typeof body.paymentGuide === "string"
          ? body.paymentGuide.trim().slice(0, 2000) || null
          : null
        : existing.paymentGuide;
    const nextStatus =
      body.status !== undefined
        ? normalizeFeeEventStatus(body.status)
        : normalizeFeeEventStatus(existing.status);

    const nowDate = new Date();

    // targets が渡された場合は更新前に検証し、既存履歴・受領確定額を非破壊で保護
    if (Array.isArray(body.targets)) {
      const todayKey = getTodayJstDateKey();
      const [roster, existingRecords] = await Promise.all([
        loadTeamFeeCandidates({
          d1: c.env.DB,
          teamId: existing.teamId,
          access,
          queryUserName: "",
          todayKey,
        }),
        db
          .select()
          .from(teamFeeRecords)
          .where(eq(teamFeeRecords.feeEventId, feeEventId))
          .all(),
      ]);

      const incoming = normalizeIncomingTargets(
        body.targets,
        roster.candidates,
        nextDefaultAmount,
        existingRecords
      );
      if (incoming.length === 0) {
        return c.json(
          { success: false, error: "集金対象のメンバーを1名以上選択してください" },
          400
        );
      }

      await db
        .update(teamFeeEvents)
        .set({
          title: nextTitle,
          category: nextCategory,
          defaultAmount: nextDefaultAmount,
          dueDate: nextDueDate,
          allowedMethodsJson: JSON.stringify(nextAllowedMethods),
          paymentGuide: nextPaymentGuide,
          paypayConfigJson: nextPayPayConfigJson,
          status: nextStatus,
          updatedAt: nowDate,
        })
        .where(eq(teamFeeEvents.id, feeEventId));

      const existingByKey = new Map(
        existingRecords.map((r) => [
          buildFeeTargetKey(
            r.targetType === "member" ? "member" : "player",
            r.targetId
          ),
          r,
        ])
      );
      const incomingKeys = new Set(incoming.map((t) => t.targetKey));

      const toInsert = incoming.filter((t) => !existingByKey.has(t.targetKey));
      const toUpdate = incoming.filter((t) => {
        const ex = existingByKey.get(t.targetKey);
        if (!ex) return false;
        const effectiveAmount = ex.status === "confirmed" ? ex.amount : t.amount;
        return (
          ex.amount !== effectiveAmount ||
          ex.targetName !== t.targetName ||
          ex.uniformNumber !== t.uniformNumber
        );
      });
      // 誤って受領済・申告済の履歴を消さないよう、チェック解除削除は未納レコードのみ対象（申告済・受領済は安全保持）
      const removableIds = existingRecords
        .filter((r) => {
          const k = buildFeeTargetKey(
            r.targetType === "member" ? "member" : "player",
            r.targetId
          );
          return !incomingKeys.has(k) && r.status === "unpaid";
        })
        .map((r) => r.id);

      const CHUNK_SIZE = 5;
      for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
        const chunk = toInsert.slice(i, i + CHUNK_SIZE).map((t) => ({
          id: `frec_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          feeEventId,
          teamId: existing.teamId,
          targetType: t.targetType,
          targetId: t.targetId,
          targetName: t.targetName.slice(0, 60),
          uniformNumber: t.uniformNumber,
          amount: t.amount,
          status: "unpaid",
          updatedAt: nowDate,
        }));
        await db.insert(teamFeeRecords).values(chunk);
      }

      if (toUpdate.length > 0) {
        const updateStmts = toUpdate.map((t) => {
          const ex = existingByKey.get(t.targetKey)!;
          const effectiveAmount =
            ex.status === "confirmed" ? ex.amount : t.amount;
          return db
            .update(teamFeeRecords)
            .set({
              amount: effectiveAmount,
              targetName: t.targetName.slice(0, 60),
              uniformNumber: t.uniformNumber,
              updatedAt: nowDate,
            })
            .where(eq(teamFeeRecords.id, ex.id));
        });
        for (let i = 0; i < updateStmts.length; i += 20) {
          const batchSlice = updateStmts.slice(i, i + 20);
          await db.batch(batchSlice as [typeof batchSlice[0], ...typeof batchSlice]);
        }
      }

      if (removableIds.length > 0) {
        for (let i = 0; i < removableIds.length; i += 40) {
          await db
            .delete(teamFeeRecords)
            .where(inArray(teamFeeRecords.id, removableIds.slice(i, i + 40)));
        }
      }
    } else {
      await db
        .update(teamFeeEvents)
        .set({
          title: nextTitle,
          category: nextCategory,
          defaultAmount: nextDefaultAmount,
          dueDate: nextDueDate,
          allowedMethodsJson: JSON.stringify(nextAllowedMethods),
          paymentGuide: nextPaymentGuide,
          paypayConfigJson: nextPayPayConfigJson,
          status: nextStatus,
          updatedAt: nowDate,
        })
        .where(eq(teamFeeEvents.id, feeEventId));
    }

    if (prevQrUrl && prevQrUrl !== nextQrUrl) {
      await cleanupUnreferencedFeeQrUrls(
        db,
        c.env.BUCKET,
        existing.teamId,
        [prevQrUrl]
      );
    }

    return c.json({ success: true, isDemo: false, feeEventId });
  } catch (err) {
    console.error("[PUT /api/liff/fees/:id] Error:", err);
    return c.json(
      { success: false, error: "集金イベントの更新に失敗しました" },
      500
    );
  }
});

// =========================================================
// DELETE /api/liff/fees/:id
// 集金イベント削除（明細レコード一括削除）
// =========================================================
liffFeesRouter.delete("/:id", async (c) => {
  try {
    const feeEventId = (c.req.param("id") || "").trim();
    const requestedTeamId = (c.req.query("teamId") || "").trim();

    if (!feeEventId) {
      return c.json({ success: false, error: "集金イベントIDが必要です" }, 400);
    }

    if (isDemoTeamId(requestedTeamId) || isDemoEntityId(feeEventId)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    const db = drizzle(c.env.DB);

    const existing = await db
      .select({
        id: teamFeeEvents.id,
        teamId: teamFeeEvents.teamId,
        paypayConfigJson: teamFeeEvents.paypayConfigJson,
      })
      .from(teamFeeEvents)
      .where(eq(teamFeeEvents.id, feeEventId))
      .get();

    if (!existing || (requestedTeamId && existing.teamId !== requestedTeamId)) {
      return c.json(
        { success: false, error: "対象の集金イベントが見つかりません" },
        404
      );
    }

    if (!access.isAuthenticated || !canManageTeamFees(access, existing.teamId)) {
      return c.json(
        { success: false, error: "集金イベントを削除する権限がありません" },
        403
      );
    }

    const prevQrUrl = sanitizeFeePayPayConfig(
      existing.paypayConfigJson
    ).paypayQrImageUrl;

    await db.batch([
      db
        .delete(teamFeeRecords)
        .where(eq(teamFeeRecords.feeEventId, feeEventId)),
      db.delete(teamFeeEvents).where(eq(teamFeeEvents.id, feeEventId)),
    ]);

    if (prevQrUrl) {
      await cleanupUnreferencedFeeQrUrls(
        db,
        c.env.BUCKET,
        existing.teamId,
        [prevQrUrl]
      );
    }

    return c.json({ success: true, isDemo: false });
  } catch (err) {
    console.error("[DELETE /api/liff/fees/:id] Error:", err);
    return c.json(
      { success: false, error: "集金イベントの削除に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/fees/:id/report
// 保護者・本人による1タップ「支払済（現金／PayPay等メモ）」申告・取消
// =========================================================
liffFeesRouter.post("/:id/report", async (c) => {
  try {
    const feeEventId = (c.req.param("id") || "").trim();
    const body = (await c.req.json()) as {
      teamId?: string;
      recordId?: string;
      cancel?: boolean;
      paymentMethod?: unknown;
      payerNote?: unknown;
      userName?: string;
    };

    const requestedTeamId = (body.teamId || "").trim();
    const recordId = (body.recordId || "").trim();

    if (!feeEventId || !recordId) {
      return c.json(
        { success: false, error: "対象の集金明細が指定されていません" },
        400
      );
    }

    if (
      isDemoTeamId(requestedTeamId) ||
      isDemoEntityId(feeEventId) ||
      isDemoEntityId(recordId)
    ) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    const db = drizzle(c.env.DB);

    const [eventRow, recordRow] = await db.batch([
      db
        .select()
        .from(teamFeeEvents)
        .where(eq(teamFeeEvents.id, feeEventId)),
      db
        .select()
        .from(teamFeeRecords)
        .where(
          and(
            eq(teamFeeRecords.id, recordId),
            eq(teamFeeRecords.feeEventId, feeEventId)
          )
        ),
    ]);

    const ev = eventRow[0];
    const rec = recordRow[0];
    if (!ev || !rec || (requestedTeamId && ev.teamId !== requestedTeamId)) {
      return c.json(
        { success: false, error: "対象の集金明細が見つかりません" },
        404
      );
    }

    const teamId = ev.teamId;
    if (!access.isAuthenticated || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "支払申告を行う権限がありません" },
        403
      );
    }

    if (ev.status !== "open") {
      return c.json(
        {
          success: false,
          error: "この集金は受付終了しているため支払申告を変更できません",
        },
        400
      );
    }

    // 既に受領確認済みのレコードは保護者操作での上書き・取消をロック（改ざん・誤取消防止）
    if (rec.status === "confirmed") {
      return c.json(
        {
          success: false,
          error: "既に会計担当による受領確認が完了しているため変更できません",
        },
        409
      );
    }

    const todayKey = getTodayJstDateKey();
    const roster = await loadTeamFeeCandidates({
      d1: c.env.DB,
      teamId,
      access,
      queryUserName:
        typeof body.userName === "string" ? body.userName.trim() : "",
      todayKey,
    });

    const targetKey = buildFeeTargetKey(
      rec.targetType === "member" ? "member" : "player",
      rec.targetId
    );
    const isMyTarget = roster.myTargetKeys.has(targetKey);
    const isFeeManager = canManageTeamFees(access, teamId);

    if (!isMyTarget && !isFeeManager) {
      return c.json(
        {
          success: false,
          error: "ご家庭・ご本人以外の集金明細は申告できません",
        },
        403
      );
    }

    const nowDate = new Date();
    if (body.cancel === true) {
      await db
        .update(teamFeeRecords)
        .set({
          status: "unpaid",
          paymentMethod: null,
          payerNote: null,
          reportedAt: null,
          reportedByUserId: null,
          reportedByName: null,
          updatedAt: nowDate,
        })
        .where(eq(teamFeeRecords.id, recordId));
    } else {
      const method = normalizeFeePaymentMethod(body.paymentMethod, "cash");
      const payerNote =
        typeof body.payerNote === "string"
          ? body.payerNote.trim().slice(0, 240)
          : "";
      const reporterName =
        roster.myDisplayName ||
        (typeof body.userName === "string" ? body.userName.trim() : "") ||
        "保護者";

      await db
        .update(teamFeeRecords)
        .set({
          status: "reported",
          paymentMethod: method,
          payerNote: payerNote || null,
          reportedAt: nowDate,
          reportedByUserId: access.primaryUserId || null,
          reportedByName: reporterName.slice(0, 60),
          updatedAt: nowDate,
        })
        .where(eq(teamFeeRecords.id, recordId));
    }

    return c.json({ success: true, isDemo: false });
  } catch (err) {
    console.error("[POST /api/liff/fees/:id/report] Error:", err);
    return c.json(
      { success: false, error: "支払申告の保存に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/fees/:id/confirm
// 管理者・会計担当による「受領確認」（単一消込・一括受領確認・差戻し・会計メモ）
// =========================================================
liffFeesRouter.post("/:id/confirm", async (c) => {
  try {
    const feeEventId = (c.req.param("id") || "").trim();
    const body = (await c.req.json()) as {
      teamId?: string;
      recordId?: string;
      confirmAllReported?: boolean;
      nextStatus?: unknown;
      paymentMethod?: unknown;
      adminNote?: unknown;
      amount?: unknown;
      userName?: string;
    };

    const requestedTeamId = (body.teamId || "").trim();
    if (!feeEventId) {
      return c.json({ success: false, error: "集金イベントIDが必要です" }, 400);
    }

    if (isDemoTeamId(requestedTeamId) || isDemoEntityId(feeEventId)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    const db = drizzle(c.env.DB);

    const eventRow = await db
      .select()
      .from(teamFeeEvents)
      .where(eq(teamFeeEvents.id, feeEventId))
      .get();

    if (!eventRow || (requestedTeamId && eventRow.teamId !== requestedTeamId)) {
      return c.json(
        { success: false, error: "対象の集金イベントが見つかりません" },
        404
      );
    }

    const teamId = eventRow.teamId;
    if (!access.isAuthenticated || !canManageTeamFees(access, teamId)) {
      return c.json(
        { success: false, error: "受領確認を行う権限がありません" },
        403
      );
    }

    const confirmerName =
      access.primaryUserName ||
      access.headerUserName ||
      (typeof body.userName === "string" ? body.userName.trim() : "") ||
      "会計・管理者";
    const nowDate = new Date();

    // 申告済（reported）レコードの一括受領確認
    if (body.confirmAllReported === true) {
      await db
        .update(teamFeeRecords)
        .set({
          status: "confirmed",
          paymentMethod: sql`COALESCE(NULLIF(${teamFeeRecords.paymentMethod}, ''), 'cash')`,
          confirmedAt: nowDate,
          confirmedByUserId: access.primaryUserId || null,
          confirmedByName: confirmerName.slice(0, 60),
          updatedAt: nowDate,
        })
        .where(
          and(
            eq(teamFeeRecords.feeEventId, feeEventId),
            eq(teamFeeRecords.status, "reported")
          )
        );
      return c.json({ success: true, isDemo: false });
    }

    const recordId = (body.recordId || "").trim();
    if (!recordId) {
      return c.json(
        { success: false, error: "対象の集金明細IDが必要です" },
        400
      );
    }

    const existingRec = await db
      .select()
      .from(teamFeeRecords)
      .where(
        and(
          eq(teamFeeRecords.id, recordId),
          eq(teamFeeRecords.feeEventId, feeEventId)
        )
      )
      .get();

    if (!existingRec) {
      return c.json(
        { success: false, error: "対象の集金明細が見つかりません" },
        404
      );
    }

    const nextStatus =
      body.nextStatus !== undefined
        ? normalizeFeeRecordStatus(body.nextStatus)
        : "confirmed";

    const nextAmount =
      body.amount !== undefined
        ? sanitizeFeeAmount(body.amount, existingRec.amount)
        : existingRec.amount;

    const nextAdminNote =
      body.adminNote !== undefined
        ? typeof body.adminNote === "string"
          ? body.adminNote.trim().slice(0, 240) || null
          : null
        : existingRec.adminNote;

    if (nextStatus === "confirmed") {
      const wasAlreadyConfirmed = existingRec.status === "confirmed";
      const method =
        body.paymentMethod !== undefined
          ? normalizeFeePaymentMethod(body.paymentMethod, "cash")
          : existingRec.paymentMethod
          ? normalizeFeePaymentMethod(existingRec.paymentMethod, "cash")
          : "cash";

      await db
        .update(teamFeeRecords)
        .set({
          status: "confirmed",
          amount: nextAmount,
          paymentMethod: method,
          reportedAt: existingRec.reportedAt || nowDate,
          reportedByName: existingRec.reportedByName || confirmerName.slice(0, 60),
          confirmedAt: wasAlreadyConfirmed
            ? existingRec.confirmedAt || nowDate
            : nowDate,
          confirmedByUserId: wasAlreadyConfirmed
            ? existingRec.confirmedByUserId || access.primaryUserId || null
            : access.primaryUserId || null,
          confirmedByName: wasAlreadyConfirmed
            ? existingRec.confirmedByName || confirmerName.slice(0, 60)
            : confirmerName.slice(0, 60),
          adminNote: nextAdminNote,
          updatedAt: nowDate,
        })
        .where(eq(teamFeeRecords.id, recordId));
    } else if (nextStatus === "reported") {
      const method =
        body.paymentMethod !== undefined
          ? normalizeFeePaymentMethod(body.paymentMethod, "cash")
          : existingRec.paymentMethod
          ? normalizeFeePaymentMethod(existingRec.paymentMethod, "cash")
          : "cash";

      await db
        .update(teamFeeRecords)
        .set({
          status: "reported",
          amount: nextAmount,
          paymentMethod: method,
          reportedAt: existingRec.reportedAt || nowDate,
          reportedByName: existingRec.reportedByName || confirmerName.slice(0, 60),
          confirmedAt: null,
          confirmedByUserId: null,
          confirmedByName: null,
          adminNote: nextAdminNote,
          updatedAt: nowDate,
        })
        .where(eq(teamFeeRecords.id, recordId));
    } else {
      await db
        .update(teamFeeRecords)
        .set({
          status: "unpaid",
          amount: nextAmount,
          paymentMethod: null,
          payerNote: null,
          reportedAt: null,
          reportedByUserId: null,
          reportedByName: null,
          confirmedAt: null,
          confirmedByUserId: null,
          confirmedByName: null,
          adminNote: nextAdminNote,
          updatedAt: nowDate,
        })
        .where(eq(teamFeeRecords.id, recordId));
    }

    return c.json({ success: true, isDemo: false });
  } catch (err) {
    console.error("[POST /api/liff/fees/:id/confirm] Error:", err);
    return c.json(
      { success: false, error: "受領状態の更新に失敗しました" },
      500
    );
  }
});

export default liffFeesRouter;
