// filepath: src/lib/liff/carpool-custom-equipments.ts

export const CUSTOM_CARPOOL_EQUIPMENT_ID_PREFIX = "custom_eq_";
export const MAX_CUSTOM_EQUIPMENTS_PER_CAR = 30;
export const MAX_CUSTOM_EQUIPMENT_NAME_LENGTH = 40;

export type CarpoolEquipmentStatus = "pending" | "loaded" | "returned";

export interface CustomCarpoolEquipmentItem {
  id: string;
  name: string;
  quantity: number;
  status: CarpoolEquipmentStatus;
}

export interface CustomCarpoolEquipmentInput {
  id?: string;
  name: string;
  quantity?: number;
  status?: CarpoolEquipmentStatus;
}

export interface PreviousCarpoolCustomEquipmentEntry {
  carId: string | null;
  driverMemberId: string | null;
  isCargo: boolean;
  customEquipments?: ReadonlyArray<{ name: string; quantity?: number }>;
}

export interface CarSlotForCustomEquipmentRestore {
  localKey: string;
  carId: string | null;
  driverMemberId: string;
  isCargo: boolean;
  customEquipments: readonly CustomCarpoolEquipmentItem[];
}

export function isCustomCarpoolEquipmentId(
  id: string | null | undefined
): boolean {
  if (typeof id !== "string") return false;
  return id.trim().startsWith(CUSTOM_CARPOOL_EQUIPMENT_ID_PREFIX);
}

export function normalizeCustomEquipmentName(raw: string): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\s\u3000]+/g, " ")
    .trim()
    .slice(0, MAX_CUSTOM_EQUIPMENT_NAME_LENGTH)
    .trim();
}

export function normalizeCustomEquipmentKey(raw: string): string {
  return normalizeCustomEquipmentName(raw).toLowerCase();
}

export function createCustomCarpoolEquipmentId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) {
    return `${CUSTOM_CARPOOL_EQUIPMENT_ID_PREFIX}${randomUuid
      .replace(/-/g, "")
      .slice(0, 16)}`;
  }
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 10);
  return `${CUSTOM_CARPOOL_EQUIPMENT_ID_PREFIX}${timePart}_${randPart}`;
}

function normalizeStatus(raw: unknown): CarpoolEquipmentStatus {
  return raw === "loaded" || raw === "returned" ? raw : "pending";
}

function parseOptionalValidStatus(
  raw: unknown
): CarpoolEquipmentStatus | undefined {
  if (raw === "loaded" || raw === "returned" || raw === "pending") {
    return raw;
  }
  return undefined;
}

function clampQuantity(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 1;
  return Math.min(99, Math.max(1, Math.trunc(n)));
}

/**
 * カンマ・読点「、」・全角カンマ・改行のみで分割する（スペースや「・」は品目名の一部として保持）
 */
export function splitCustomEquipmentInputText(rawText: string): string[] {
  if (typeof rawText !== "string" || !rawText.trim()) return [];
  const parts = rawText.split(/[,、，\r\n]+/);
  const result: string[] = [];
  const seenKeys = new Set<string>();

  for (const part of parts) {
    const normalized = normalizeCustomEquipmentName(part);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    result.push(normalized);
  }

  return result;
}

function parseRawList(raw: unknown): unknown[] | null {
  if (!raw) return null;
  let parsed: unknown = raw;
  for (let depth = 0; depth < 2 && typeof parsed === "string"; depth++) {
    const trimmed = parsed.trim();
    if (!trimmed || trimmed === "[]" || trimmed === "null") return [];
    try {
      parsed = JSON.parse(trimmed) as unknown;
    } catch {
      return [];
    }
  }
  return Array.isArray(parsed) ? parsed : [];
}

function ensureUniqueCustomId(
  candidate: string | undefined,
  seenIds: Set<string>,
  fallbackBuilder: () => string
): string {
  const trimmed = typeof candidate === "string" ? candidate.trim().slice(0, 64) : "";
  if (trimmed && isCustomCarpoolEquipmentId(trimmed) && !seenIds.has(trimmed)) {
    seenIds.add(trimmed);
    return trimmed;
  }
  let generated = fallbackBuilder();
  let guard = 0;
  while (seenIds.has(generated) && guard < 100) {
    guard += 1;
    generated = `${fallbackBuilder()}_${guard}`;
  }
  seenIds.add(generated);
  return generated;
}

export function parseCustomCarpoolEquipmentsJson(
  raw: unknown
): CustomCarpoolEquipmentItem[] {
  const list = parseRawList(raw);
  if (!list || list.length === 0) return [];

  const result: CustomCarpoolEquipmentItem[] = [];
  const seenIds = new Set<string>();
  const seenNameKeys = new Set<string>();

  for (let idx = 0; idx < list.length; idx++) {
    if (result.length >= MAX_CUSTOM_EQUIPMENTS_PER_CAR) break;
    const entry = list[idx];
    let rawName = "";
    let rawId: string | undefined;
    let rawQuantity: unknown = 1;
    let rawStatus: unknown = "pending";

    if (typeof entry === "string") {
      rawName = entry;
    } else if (entry && typeof entry === "object") {
      const rec = entry as Record<string, unknown>;
      rawName = typeof rec.name === "string" ? rec.name : "";
      rawId = typeof rec.id === "string" ? rec.id : undefined;
      rawQuantity = rec.quantity;
      rawStatus = rec.status;
    } else {
      continue;
    }

    const name = normalizeCustomEquipmentName(rawName);
    if (!name) continue;
    const nameKey = name.toLowerCase();
    if (seenNameKeys.has(nameKey)) continue;
    seenNameKeys.add(nameKey);

    const id = ensureUniqueCustomId(
      rawId,
      seenIds,
      () => `${CUSTOM_CARPOOL_EQUIPMENT_ID_PREFIX}${idx + 1}`
    );

    result.push({
      id,
      name,
      quantity: clampQuantity(rawQuantity),
      status: normalizeStatus(rawStatus),
    });
  }

  return result;
}

export function sanitizeCustomCarpoolEquipmentsForSave(
  input: unknown,
  existingStatusById?: ReadonlyMap<string, CarpoolEquipmentStatus>,
  existingStatusByNameKey?: ReadonlyMap<string, CarpoolEquipmentStatus>
): CustomCarpoolEquipmentItem[] {
  const list = parseRawList(input);
  if (!list || list.length === 0) return [];

  const result: CustomCarpoolEquipmentItem[] = [];
  const seenIds = new Set<string>();
  const seenNameKeys = new Set<string>();

  for (const entry of list) {
    if (result.length >= MAX_CUSTOM_EQUIPMENTS_PER_CAR) break;
    let rawName = "";
    let rawId: string | undefined;
    let rawQuantity: unknown = 1;
    let rawStatus: unknown;

    if (typeof entry === "string") {
      rawName = entry;
    } else if (entry && typeof entry === "object") {
      const rec = entry as Record<string, unknown>;
      rawName = typeof rec.name === "string" ? rec.name : "";
      rawId = typeof rec.id === "string" ? rec.id : undefined;
      rawQuantity = rec.quantity;
      rawStatus = rec.status;
    } else {
      continue;
    }

    const name = normalizeCustomEquipmentName(rawName);
    if (!name) continue;
    const nameKey = name.toLowerCase();
    if (seenNameKeys.has(nameKey)) continue;
    seenNameKeys.add(nameKey);

    const trimmedRawId = typeof rawId === "string" ? rawId.trim() : "";
    const id = ensureUniqueCustomId(
      rawId,
      seenIds,
      createCustomCarpoolEquipmentId
    );

    const preservedStatus =
      existingStatusById?.get(id) ??
      (trimmedRawId ? existingStatusById?.get(trimmedRawId) : undefined) ??
      existingStatusByNameKey?.get(nameKey) ??
      parseOptionalValidStatus(rawStatus) ??
      "pending";

    result.push({
      id,
      name,
      quantity: clampQuantity(rawQuantity),
      status: preservedStatus,
    });
  }

  return result;
}

export function serializeCustomCarpoolEquipments(
  items: readonly CustomCarpoolEquipmentItem[]
): string | null {
  return items.length > 0 ? JSON.stringify(items) : null;
}

export function updateCustomCarpoolEquipmentStatus(
  rawJson: string | null | undefined,
  equipmentId: string,
  nextStatus: CarpoolEquipmentStatus
): {
  found: boolean;
  items: CustomCarpoolEquipmentItem[];
  serialized: string | null;
} {
  const targetId = equipmentId.trim();
  const items = parseCustomCarpoolEquipmentsJson(rawJson);
  if (!targetId || items.length === 0) {
    return {
      found: false,
      items,
      serialized: serializeCustomCarpoolEquipments(items),
    };
  }

  const normalizedNext = normalizeStatus(nextStatus);
  let found = false;
  const nextItems = items.map((item) => {
    if (item.id !== targetId) return item;
    found = true;
    return { ...item, status: normalizedNext };
  });

  return {
    found,
    items: nextItems,
    serialized: serializeCustomCarpoolEquipments(nextItems),
  };
}

export function mergeCustomEquipmentNamesIntoList(
  existing: readonly CustomCarpoolEquipmentItem[],
  rawInputText: string
): {
  nextItems: CustomCarpoolEquipmentItem[];
  addedItems: CustomCarpoolEquipmentItem[];
  skippedDuplicateNames: string[];
  hitLimit: boolean;
} {
  const parsedNames = splitCustomEquipmentInputText(rawInputText);
  const nextItems = existing.map((item) => ({ ...item }));
  const addedItems: CustomCarpoolEquipmentItem[] = [];
  const skippedDuplicateNames: string[] = [];
  let hitLimit = false;

  if (parsedNames.length === 0) {
    return { nextItems, addedItems, skippedDuplicateNames, hitLimit };
  }

  const existingKeys = new Set<string>(
    nextItems.map((item) => normalizeCustomEquipmentKey(item.name))
  );

  for (const name of parsedNames) {
    const key = normalizeCustomEquipmentKey(name);
    if (!key) continue;
    if (existingKeys.has(key)) {
      skippedDuplicateNames.push(name);
      continue;
    }
    if (nextItems.length >= MAX_CUSTOM_EQUIPMENTS_PER_CAR) {
      hitLimit = true;
      break;
    }
    const newItem: CustomCarpoolEquipmentItem = {
      id: createCustomCarpoolEquipmentId(),
      name,
      quantity: 1,
      status: "pending",
    };
    nextItems.push(newItem);
    addedItems.push(newItem);
    existingKeys.add(key);
  }

  return { nextItems, addedItems, skippedDuplicateNames, hitLimit };
}

export function applyPreviousCarpoolCustomEquipments(params: {
  slots: readonly CarSlotForCustomEquipmentRestore[];
  previousCars: readonly PreviousCarpoolCustomEquipmentEntry[];
}): {
  customEquipmentsBySlotKey: Map<string, CustomCarpoolEquipmentItem[]>;
  restoredCount: number;
} {
  const { slots, previousCars } = params;
  const customEquipmentsBySlotKey = new Map<
    string,
    CustomCarpoolEquipmentItem[]
  >();
  if (slots.length === 0) {
    return { customEquipmentsBySlotKey, restoredCount: 0 };
  }

  const keysBySlotKey = new Map<string, Set<string>>();
  for (const s of slots) {
    const copy = s.customEquipments.map((item) => ({ ...item }));
    customEquipmentsBySlotKey.set(s.localKey, copy);
    keysBySlotKey.set(
      s.localKey,
      new Set(copy.map((item) => normalizeCustomEquipmentKey(item.name)))
    );
  }

  let restoredCount = 0;

  for (const prevCar of previousCars) {
    const prevCustomList = prevCar.customEquipments || [];
    if (prevCustomList.length === 0) continue;

    // 1. 同一車両ID ➔ 2. 同一運転手メンバーID ➔ 3. 道具車同士 ➔ 4. 先頭道具車または1号車
    const matchedSlot =
      (prevCar.carId
        ? slots.find((s) => s.carId && s.carId === prevCar.carId)
        : undefined) ||
      (prevCar.driverMemberId && prevCar.driverMemberId !== "__custom__"
        ? slots.find(
            (s) =>
              s.driverMemberId &&
              s.driverMemberId !== "__custom__" &&
              s.driverMemberId === prevCar.driverMemberId
          )
        : undefined) ||
      (prevCar.isCargo ? slots.find((s) => s.isCargo) : undefined) ||
      slots.find((s) => s.isCargo) ||
      slots[0];

    if (!matchedSlot) continue;
    const targetList = customEquipmentsBySlotKey.get(matchedSlot.localKey);
    const targetKeySet = keysBySlotKey.get(matchedSlot.localKey);
    if (!targetList || !targetKeySet) continue;

    for (const prevItem of prevCustomList) {
      if (targetList.length >= MAX_CUSTOM_EQUIPMENTS_PER_CAR) break;
      const cleanName = normalizeCustomEquipmentName(prevItem.name);
      if (!cleanName) continue;
      const nameKey = cleanName.toLowerCase();
      if (targetKeySet.has(nameKey)) continue;

      targetList.push({
        id: createCustomCarpoolEquipmentId(),
        name: cleanName,
        quantity: clampQuantity(prevItem.quantity),
        status: "pending",
      });
      targetKeySet.add(nameKey);
      restoredCount += 1;
    }
  }

  return { customEquipmentsBySlotKey, restoredCount };
}
