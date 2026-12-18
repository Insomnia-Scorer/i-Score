// filepath: src/__tests__/carpool-custom-equipments.test.ts
import { describe, expect, it } from "vitest";
import {
  MAX_CUSTOM_EQUIPMENT_NAME_LENGTH,
  MAX_CUSTOM_EQUIPMENTS_PER_CAR,
  applyPreviousCarpoolCustomEquipments,
  createCustomCarpoolEquipmentId,
  isCustomCarpoolEquipmentId,
  mergeCustomEquipmentNamesIntoList,
  parseCustomCarpoolEquipmentsJson,
  sanitizeCustomCarpoolEquipmentsForSave,
  serializeCustomCarpoolEquipments,
  splitCustomEquipmentInputText,
  updateCustomCarpoolEquipmentStatus,
  type CarpoolEquipmentStatus,
  type CustomCarpoolEquipmentItem,
} from "@/lib/liff/carpool-custom-equipments";

describe("carpool-custom-equipments", () => {
  it("splits comma/newline/toten separated items without splitting spaces or middots", () => {
    const raw =
      "クーラーボックス 20L、氷・氷嚢, 審判着，\n予備ヘルメット\r\nクーラーボックス 20L、   ";
    const result = splitCustomEquipmentInputText(raw);

    expect(result).toEqual([
      "クーラーボックス 20L",
      "氷・氷嚢",
      "審判着",
      "予備ヘルメット",
    ]);

    const overLong = "あ".repeat(MAX_CUSTOM_EQUIPMENT_NAME_LENGTH + 15);
    const truncated = splitCustomEquipmentInputText(overLong);
    expect(truncated).toHaveLength(1);
    expect(truncated[0]).toHaveLength(MAX_CUSTOM_EQUIPMENT_NAME_LENGTH);
  });

  it("parses JSON strings, double-encoded JSON, plain strings, bounds quantity, and caps items", () => {
    const raw = JSON.stringify([
      {
        id: "custom_eq_alpha",
        name: " クーラーボックス　大 ",
        quantity: 2,
        status: "loaded",
      },
      {
        id: "custom_eq_dup",
        name: "クーラーボックス 大", // 重複名はスキップ
        quantity: 5,
        status: "pending",
      },
      {
        id: "invalid_prefix_id",
        name: "石灰ラインカー",
        quantity: 999, // 上限99に丸め
        status: "invalid_status",
      },
      "氷嚢・コールドスプレー",
    ]);

    const parsed = parseCustomCarpoolEquipmentsJson(raw);
    expect(parsed).toEqual([
      {
        id: "custom_eq_alpha",
        name: "クーラーボックス 大",
        quantity: 2,
        status: "loaded",
      },
      {
        id: "custom_eq_3",
        name: "石灰ラインカー",
        quantity: 99,
        status: "pending",
      },
      {
        id: "custom_eq_4",
        name: "氷嚢・コールドスプレー",
        quantity: 1,
        status: "pending",
      },
    ]);

    // 二重シリアライズ文字列と不正文字列も安全に処理
    expect(parseCustomCarpoolEquipmentsJson(JSON.stringify(raw))).toHaveLength(3);
    expect(parseCustomCarpoolEquipmentsJson("not-json")).toEqual([]);
    expect(parseCustomCarpoolEquipmentsJson(null)).toEqual([]);

    // 1台あたり30件上限の確認
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `custom_eq_${i + 1}`,
      name: `備品_${i + 1}`,
      quantity: 1,
      status: "pending",
    }));
    expect(parseCustomCarpoolEquipmentsJson(many)).toHaveLength(
      MAX_CUSTOM_EQUIPMENTS_PER_CAR
    );
  });

  it("sanitizes save payload while preserving existing loaded/returned statuses by ID and name fallback", () => {
    const statusById = new Map<string, CarpoolEquipmentStatus>([
      ["custom_eq_keep", "loaded"],
    ]);
    const statusByNameKey = new Map<string, CarpoolEquipmentStatus>([
      ["クーラーボックス", "returned"],
    ]);

    const saved = sanitizeCustomCarpoolEquipmentsForSave(
      [
        {
          id: "custom_eq_keep",
          name: "チームジャグ",
          quantity: 1,
          status: "pending",
        },
        {
          name: "クーラーボックス", // ID未付与でも同名なら既存status維持
          quantity: 1,
        },
        {
          name: "試合用スコアブック",
          quantity: 0, // 下限1に丸め
          status: "loaded",
        },
      ],
      statusById,
      statusByNameKey
    );

    expect(saved).toHaveLength(3);
    expect(saved[0]).toEqual({
      id: "custom_eq_keep",
      name: "チームジャグ",
      quantity: 1,
      status: "loaded",
    });
    expect(isCustomCarpoolEquipmentId(saved[1].id)).toBe(true);
    expect(saved[1].status).toBe("returned");
    expect(saved[2].quantity).toBe(1);
    expect(saved[2].status).toBe("loaded");
    expect(isCustomCarpoolEquipmentId(createCustomCarpoolEquipmentId())).toBe(true);
  });

  it("serializes null when empty and updates custom item status by ID", () => {
    expect(serializeCustomCarpoolEquipments([])).toBeNull();

    const initial: CustomCarpoolEquipmentItem[] = [
      { id: "custom_eq_a", name: "氷", quantity: 1, status: "pending" },
      { id: "custom_eq_b", name: "傘", quantity: 2, status: "pending" },
    ];
    const json = serializeCustomCarpoolEquipments(initial);
    expect(json).not.toBeNull();

    const updated = updateCustomCarpoolEquipmentStatus(
      json,
      "custom_eq_b",
      "loaded"
    );
    expect(updated.found).toBe(true);
    expect(updated.items.find((x) => x.id === "custom_eq_a")?.status).toBe(
      "pending"
    );
    expect(updated.items.find((x) => x.id === "custom_eq_b")?.status).toBe(
      "loaded"
    );

    const notFound = updateCustomCarpoolEquipmentStatus(
      json,
      "custom_eq_missing",
      "returned"
    );
    expect(notFound.found).toBe(false);
  });

  it("merges free-text names while skipping duplicates and enforcing per-car limit", () => {
    const existing: CustomCarpoolEquipmentItem[] = [
      { id: "custom_eq_1", name: "氷", quantity: 1, status: "loaded" },
    ];
    const res = mergeCustomEquipmentNamesIntoList(
      existing,
      "氷、クーラーボックス, ブルーシート"
    );
    expect(res.skippedDuplicateNames).toEqual(["氷"]);
    expect(res.addedItems).toHaveLength(2);
    expect(res.nextItems).toHaveLength(3);
    expect(res.nextItems[0].status).toBe("loaded");
    expect(res.nextItems[1].status).toBe("pending");
    expect(res.hitLimit).toBe(false);

    const nearLimit: CustomCarpoolEquipmentItem[] = Array.from(
      { length: MAX_CUSTOM_EQUIPMENTS_PER_CAR - 1 },
      (_, i) => ({
        id: `custom_eq_${i}`,
        name: `道具${i}`,
        quantity: 1,
        status: "pending" as const,
      })
    );
    const limitRes = mergeCustomEquipmentNamesIntoList(
      nearLimit,
      "追加A, 追加B"
    );
    expect(limitRes.addedItems).toHaveLength(1);
    expect(limitRes.hitLimit).toBe(true);
    expect(limitRes.nextItems).toHaveLength(MAX_CUSTOM_EQUIPMENTS_PER_CAR);
  });

  it("restores previous custom equipments onto matching slots without duplicating existing items", () => {
    const slots = [
      {
        localKey: "slot_1",
        carId: "car_1",
        driverMemberId: "tm_1",
        isCargo: false,
        customEquipments: [
          {
            id: "custom_eq_existing",
            name: "氷",
            quantity: 1,
            status: "loaded" as const,
          },
        ],
      },
      {
        localKey: "slot_cargo",
        carId: "car_cargo",
        driverMemberId: "tm_2",
        isCargo: true,
        customEquipments: [],
      },
    ];

    const restored = applyPreviousCarpoolCustomEquipments({
      slots,
      previousCars: [
        {
          carId: "car_1",
          driverMemberId: "tm_1",
          isCargo: false,
          customEquipments: [
            { name: "氷", quantity: 1 }, // 重複のためスキップ
            { name: "日焼け止め", quantity: 1 },
          ],
        },
        {
          carId: "car_removed",
          driverMemberId: "tm_removed",
          isCargo: false,
          // 一致車なし -> 道具車(slot_cargo)へフォールバック
          customEquipments: [{ name: "予備ブルーシート", quantity: 2 }],
        },
      ],
    });

    expect(restored.restoredCount).toBe(2);
    const slot1Items = restored.customEquipmentsBySlotKey.get("slot_1") || [];
    expect(slot1Items.map((i) => i.name)).toEqual(["氷", "日焼け止め"]);
    expect(slot1Items[1].status).toBe("pending");
    expect(isCustomCarpoolEquipmentId(slot1Items[1].id)).toBe(true);

    const cargoItems =
      restored.customEquipmentsBySlotKey.get("slot_cargo") || [];
    expect(cargoItems.map((i) => `${i.name}:${i.quantity}`)).toEqual([
      "予備ブルーシート:2",
    ]);
    expect(cargoItems[0].status).toBe("pending");
  });
});
