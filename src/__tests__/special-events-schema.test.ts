// filepath: src/__tests__/special-events-schema.test.ts
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPECIAL_EVENT_FEE_TIERS,
  DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG,
  SPECIAL_EVENT_TEMPLATES,
  buildDemoSpecialEventsBundle,
  buildSpecialEventAnnouncementLineText,
  buildSpecialEventCollectionLineText,
  buildSpecialEventCsvContent,
  buildSpecialEventGroupAnnouncementLineText,
  buildSpecialEventHouseholdsAndSummary,
  buildSpecialEventSummaryLineText,
  buildTeamHouseholdUnits,
  buildTeamResponseUnits,
  computeSurveyOptionFeeBreakdown,
  evaluateSpecialEventResultAccess,
  formatSpecialEventCompactDeadline,
  formatSpecialEventMiniCalendarLabels,
  formatSpecialEventNextDeadlineLabel,
  formatSpecialEventPaymentPeriodLabel,
  formatSpecialEventTargetAudienceSummary,
  formatSpecialEventTickerDeadlineSuffix,
  groupSpecialEventsForDisplay,
  normalizeCandidateDates,
  normalizeResultViewerMemberIds,
  normalizeSpecialEventGroupTitle,
  normalizeSpecialEventMode,
  normalizeSpecialEventPaymentStatus,
  normalizeSpecialEventResponseUnit,
  normalizeSpecialEventResultsVisibility,
  normalizeSurveyQuestions,
  redactSpecialEventForNonViewer,
  resolveSpecialEventPaymentCollectionState,
  resolveSpecialEventPublishState,
  resolveSpecialEventShareMapUrl,
  resolveVenueSiteLabel,
  sanitizePayPayLinkUrl,
  sanitizeSpecialEventPaymentConfig,
  toHubSpecialEventSummary,
  validatePayPayLinkUrlInput,
  type RawSpecialEventResponseRow,
  type SpecialEventDetailItem,
} from "@/lib/liff/special-events-schema";
import {
  buildHubSpecialEventSummariesFromRaw,
  buildSpecialEventDetailItemsFromRaw,
} from "@/api/liff/special-events";
import { resolveSpecialEventMapInfo } from "@/components/liff/SpecialEventMapEmbed";

describe("special-events-schema", () => {
  it("groups sibling players and both parents into a single household unit via Union-Find", () => {
    const { units, myHouseholdKey } = buildTeamHouseholdUnits({
      players: [
        {
          id: "p_taro",
          name: "山田 太郎",
          uniformNumber: "10",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "p_jiro",
          name: "山田 次郎",
          uniformNumber: "24",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "p_leave",
          name: "田中 翼",
          uniformNumber: "8",
          isActive: true,
          conditionStatus: "on_leave",
        },
      ],
      teamMembers: [
        {
          id: "m_yamada_mom",
          userId: "uid_mom",
          name: "山田 母",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
        {
          id: "m_yamada_dad",
          userId: "uid_dad",
          name: "山田 父",
          memberType: "parent",
          role: "coach",
          status: "active",
        },
        {
          id: "m_tanaka_mom",
          userId: "uid_tanaka",
          name: "田中 母",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
        {
          id: "m_coach_solo",
          userId: "uid_coach",
          name: "佐藤 監督",
          memberType: "staff",
          role: "manager",
          status: "active",
        },
      ],
      relations: [
        { parentId: "m_yamada_mom", childId: "p_taro" },
        { parentId: "m_yamada_mom", childId: "p_jiro" },
        { parentId: "m_yamada_dad", childId: "p_taro" },
        { parentId: "m_tanaka_mom", childId: "p_leave" },
      ],
      candidateUserIds: ["uid_mom"],
      callerUserName: "山田 母",
      dateKey: "2026-12-19",
      todayKey: "2026-11-21",
    });

    // 山田家(1) + 田中家[休部](1) + 佐藤監督(1) = 3世帯
    expect(units).toHaveLength(3);

    const yamadaUnit = units.find((u) => u.householdLabel === "山田 家");
    expect(yamadaUnit).toBeDefined();
    expect(yamadaUnit?.members).toHaveLength(4);
    expect(yamadaUnit?.isAllOnLeave).toBe(false);
    expect(myHouseholdKey).toBe(yamadaUnit?.householdKey);

    const tanakaUnit = units.find((u) => u.householdLabel === "田中 家");
    expect(tanakaUnit?.isAllOnLeave).toBe(true);

    const coachUnit = units.find((u) => u.householdLabel === "佐藤 監督");
    expect(coachUnit?.sortCategory).toBe("staff");

    // スタッフ除外設定（includeStaff: false）時は単独スタッフ（佐藤監督）のみ除外され、
    // お父さんコーチ（山田父）を含む選手世帯（山田家）はそのまま残ることを検証
    const staffExcludedAsCoach = buildTeamHouseholdUnits({
      players: [
        {
          id: "p_taro",
          name: "山田 太郎",
          uniformNumber: "10",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "p_jiro",
          name: "山田 次郎",
          uniformNumber: "24",
          isActive: true,
          conditionStatus: "active",
        },
      ],
      teamMembers: [
        {
          id: "m_yamada_dad",
          userId: "uid_dad",
          name: "山田 父",
          memberType: "parent",
          role: "coach",
          status: "active",
        },
        {
          id: "m_coach_solo",
          userId: "uid_coach",
          name: "佐藤 監督",
          memberType: "staff",
          role: "manager",
          status: "active",
        },
      ],
      relations: [
        { parentId: "m_yamada_dad", childId: "p_taro" },
        { parentId: "m_yamada_dad", childId: "p_jiro" },
      ],
      candidateUserIds: ["uid_coach"],
      callerUserName: "佐藤 監督",
      includeStaff: false,
    });

    expect(staffExcludedAsCoach.units).toHaveLength(1);
    expect(staffExcludedAsCoach.units[0]?.householdLabel).toBe("山田 家");
    expect(staffExcludedAsCoach.myHouseholdKey).toBeNull();
    expect(staffExcludedAsCoach.isCallerExcludedStaff).toBe(true);
    expect(staffExcludedAsCoach.excludedStaffHouseholdKeys).toEqual([
      "hh_m_m_coach_solo",
    ]);

    const { households: familyOnlyHouseholds, summary: familyOnlySummary } =
      buildSpecialEventHouseholdsAndSummary({
        units: staffExcludedAsCoach.units,
        excludedStaffHouseholdKeys:
          staffExcludedAsCoach.excludedStaffHouseholdKeys,
        includeStaff: false,
        responseRows: [
          {
            id: "r_staff_stale",
            specialEventId: "ev_family_only",
            householdKey: "hh_m_m_coach_solo",
            householdLabel: "佐藤 監督",
            memberEntriesJson: JSON.stringify([
              {
                entityType: "member",
                entityId: "m_coach_solo",
                name: "佐藤 監督",
                roleGroup: "staff",
                status: "present",
                feeTierId: "adult",
              },
            ]),
            companionsJson: "[]",
            dateVotesJson: "[]",
            surveyAnswersJson: "{}",
            comment: null,
            feePaid: false,
            updatedByUserId: "uid_coach",
            updatedByName: "佐藤 監督",
            updatedAt: "2026-11-24T00:00:00.000Z",
          },
        ],
        mode: "rsvp",
        allowCompanions: false,
        useFeeCalculation: false,
        feeTiers: [],
        candidateDates: [],
        questions: [],
      });
    expect(familyOnlyHouseholds).toHaveLength(1);
    expect(familyOnlyHouseholds[0]?.householdLabel).toBe("山田 家");
    expect(familyOnlySummary.totalHeadcount).toBe(0);
    expect(familyOnlySummary.activeTargetHouseholdCount).toBe(1);
  });

  it("calculates member + sibling/companion headcounts, tier fees, paid progress, and survey summaries", () => {
    const { units } = buildTeamHouseholdUnits({
      players: [
        {
          id: "p1",
          name: "山田 太郎",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "p2",
          name: "鈴木 健",
          isActive: true,
          conditionStatus: "active",
        },
      ],
      teamMembers: [
        {
          id: "m1_mom",
          name: "山田 母",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
        {
          id: "m1_dad",
          name: "山田 父",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
        {
          id: "m2_mom",
          name: "鈴木 母",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
      ],
      relations: [
        { parentId: "m1_mom", childId: "p1" },
        { parentId: "m1_dad", childId: "p1" },
        { parentId: "m2_mom", childId: "p2" },
      ],
    });

    const questions = normalizeSurveyQuestions([
      {
        id: "q_drink",
        title: "ドリンク区分",
        type: "single",
        options: ["アルコール", "ソフトドリンク"],
        required: true,
      },
      {
        id: "q_allergy",
        title: "アレルギー",
        type: "text",
        options: [],
        required: false,
      },
    ]);

    const responses: RawSpecialEventResponseRow[] = [
      {
        id: "r1",
        specialEventId: "ev1",
        householdKey: "hh_p_p1",
        householdLabel: "山田 家",
        memberEntriesJson: JSON.stringify([
          {
            entityType: "player",
            entityId: "p1",
            name: "山田 太郎",
            roleGroup: "player",
            status: "present",
            feeTierId: "player",
          },
          {
            entityType: "member",
            entityId: "m1_mom",
            name: "山田 母",
            roleGroup: "mother",
            status: "present",
            feeTierId: "adult",
          },
          {
            entityType: "member",
            entityId: "m1_dad",
            name: "山田 父",
            roleGroup: "father",
            status: "present",
            feeTierId: "adult",
          },
        ]),
        companionsJson: JSON.stringify([
          {
            id: "c1",
            name: "花子",
            relationLabel: "妹",
            feeTierId: "elementary",
            dietaryNote: "卵アレルギー",
          },
          {
            id: "c2",
            name: "蓮",
            relationLabel: "弟",
            feeTierId: "infant_free",
          },
        ]),
        dateVotesJson: "[]",
        surveyAnswersJson: JSON.stringify({
          q_drink: "アルコール",
          q_allergy: "花子：卵抜き希望",
        }),
        comment: "5人で伺います",
        feePaid: true,
        updatedByUserId: "u1",
        updatedByName: "山田 母",
        updatedAt: "2026-11-21T00:00:00.000Z",
      },
      {
        id: "r2",
        specialEventId: "ev1",
        householdKey: "hh_p_p2",
        householdLabel: "鈴木 家",
        memberEntriesJson: JSON.stringify([
          {
            entityType: "player",
            entityId: "p2",
            name: "鈴木 健",
            roleGroup: "player",
            status: "absent",
            feeTierId: "player",
          },
          {
            entityType: "member",
            entityId: "m2_mom",
            name: "鈴木 母",
            roleGroup: "mother",
            status: "absent",
            feeTierId: "adult",
          },
        ]),
        // 全員欠席時に残っていた同伴データは誤集計防止で除外されることを検証
        companionsJson: JSON.stringify([
          {
            id: "c_stale",
            name: "三郎",
            relationLabel: "弟",
            feeTierId: "elementary",
          },
        ]),
        dateVotesJson: "[]",
        surveyAnswersJson: JSON.stringify({
          q_drink: "ソフトドリンク",
        }),
        comment: "旅行のため欠席します",
        feePaid: false,
        updatedByUserId: "u2",
        updatedByName: "鈴木 母",
        updatedAt: "2026-11-21T01:00:00.000Z",
      },
    ];

    const { households, summary } = buildSpecialEventHouseholdsAndSummary({
      units,
      responseRows: responses,
      mode: "rsvp",
      allowCompanions: true,
      useFeeCalculation: true,
      feeTiers: DEFAULT_SPECIAL_EVENT_FEE_TIERS,
      candidateDates: [],
      questions,
    });

    const yamada = households.find((h) => h.householdKey === "hh_p_p1")!;
    expect(yamada.presentMemberCount).toBe(3);
    expect(yamada.companionCount).toBe(2);
    expect(yamada.totalHeadcount).toBe(5);
    // 大人4500*2 + 選手2000*1 + 小学生2000*1 + 乳幼児0*1 = 13000円
    expect(yamada.totalFeeAmount).toBe(13000);

    const suzuki = households.find((h) => h.householdKey === "hh_p_p2")!;
    expect(suzuki.overallState).toBe("absent");
    expect(suzuki.totalHeadcount).toBe(0);
    expect(suzuki.totalFeeAmount).toBe(0);

    expect(summary.totalHeadcount).toBe(5);
    expect(summary.companionCount).toBe(2);
    expect(summary.expectedFeeTotal).toBe(13000);
    expect(summary.paidFeeTotal).toBe(13000);
    expect(summary.dietaryNotes).toHaveLength(1);
    expect(summary.dietaryNotes[0]?.note).toBe("卵アレルギー");
    // 欠席世帯のアンケート回答は集計ノイズ防止のため除外される
    expect(summary.questionSummaries[0]?.optionCounts[0]?.count).toBe(1);
    expect(summary.questionSummaries[0]?.optionCounts[1]?.count).toBe(0);
  });

  it("ranks candidate dates in date_poll mode and generates LINE & CSV outputs with 2-stage deadlines", () => {
    const candidates = normalizeCandidateDates([
      {
        id: "c1",
        dateStr: "2026-12-12",
        startTime: "18:00",
        endTime: "20:00",
        note: "第1候補",
      },
      {
        id: "c2",
        dateStr: "2026-12-19",
        startTime: "18:00",
        endTime: "20:30",
        note: "第2候補",
      },
    ]);
    expect(candidates).toHaveLength(2);

    const demo = buildDemoSpecialEventsBundle();
    const partyEvent: SpecialEventDetailItem = demo.events[0]!;
    const pollEvent: SpecialEventDetailItem = demo.events[1]!;

    expect(partyEvent.summary.totalHeadcount).toBeGreaterThan(0);
    expect(partyEvent.interimDeadlineDate).toBe("2026-11-29");
    expect(partyEvent.deadlineDate).toBe("2026-12-06");
    expect(formatSpecialEventCompactDeadline(partyEvent)).toBe(
      "中間〆11/29(日)・最終〆12/6(日)"
    );
    expect(formatSpecialEventCompactDeadline(pollEvent)).toBe(
      "最終〆12/15(火)"
    );
    expect(
      formatSpecialEventTickerDeadlineSuffix(partyEvent, "2026-11-24")
    ).toBe("（中間〆11/29(日)・最終〆12/6(日)）");
    expect(
      formatSpecialEventTickerDeadlineSuffix(partyEvent, "2026-12-01")
    ).toBe("（最終〆12/6(日)）");

    expect(
      pollEvent.summary.candidateSummaries.some((c) => c.isTopCandidate)
    ).toBe(true);

    const announceText = buildSpecialEventAnnouncementLineText({
      event: partyEvent,
      teamName: "〇〇チーム",
      pageUrl: "https://iscorecloud.com/liff/events?id=demo-spev-party",
      includeUnansweredList: true,
    });
    expect(announceText).toContain("2026年 チーム忘年会・納会");
    expect(announceText).toContain("📌 中間回答期限: 11/29(日) まで");
    expect(announceText).toContain("⏰ 最終回答期限: 12/6(日) まで");
    expect(announceText).toContain("⚠️ 注意事項・特記事項:");
    expect(announceText).toContain("コース料金100%");
    expect(announceText).toContain("鈴木 家");

    const summaryText = buildSpecialEventSummaryLineText({
      event: partyEvent,
      teamName: "〇〇チーム",
    });
    expect(summaryText).toContain("回答期限: 中間 11/29(日) ／ 最終 12/6(日)");
    expect(summaryText).toContain("参加総人数:");
    expect(summaryText).toContain("ご兄弟・同伴家族");
    expect(summaryText).toContain("⚠️ 注意事項・特記事項:");

    const csv = buildSpecialEventCsvContent(partyEvent);
    expect(csv).toContain("山田 家");
    expect(csv).toContain("陽菜");

    // デモ世帯の回答一覧もあいうえお順（さとう ➔ すずき ➔ たかはし ➔ やまだ）に整列されることを検証
    expect(partyEvent.households.map((h) => h.householdLabel)).toEqual([
      "佐藤 家",
      "鈴木 家",
      "高橋 監督",
      "山田 家",
    ]);
  });

  it("sorts households strictly in Japanese phonetic aiueo order using nameKana and surname reading fallback", () => {
    const { units } = buildTeamHouseholdUnits({
      players: [
        { id: "p_yamada", name: "山田 太郎", isActive: true },
        { id: "p_nakamura", name: "中村 翔", isActive: true },
        { id: "p_aoki", name: "青木 蓮", isActive: true },
        { id: "p_oono", name: "大野 湊", isActive: true },
        { id: "p_ogawa", name: "小川 陸", isActive: true },
        { id: "p_kimura", name: "木村 悠真", isActive: true },
        { id: "p_watanabe", name: "渡邊 健", isActive: true },
        {
          id: "p_kawano",
          name: "河野 颯太",
          nameKana: "かわの そうた",
          isActive: true,
        },
        { id: "p_baba", name: "馬場 大輝", isActive: true },
        { id: "p_hattori", name: "服部 翼", isActive: true },
        { id: "p_hayashi", name: "林 陽太", isActive: true },
      ],
      teamMembers: [
        {
          id: "m_ito_coach",
          name: "伊藤 コーチ",
          nameKana: "イトウ コーチ",
          memberType: "staff",
          role: "coach",
          status: "active",
        },
      ],
      relations: [],
      includeStaff: true,
    });

    expect(units.map((u) => u.householdLabel)).toEqual([
      "青木 家", // あおき
      "伊藤 コーチ", // いとう
      "大野 家", // おおの
      "小川 家", // おがわ
      "河野 家", // かわの (nameKana優先)
      "木村 家", // きむら
      "中村 家", // なかむら
      "服部 家", // はっとり (清音ベース: はつとり)
      "馬場 家", // ばば (清音ベース: はは)
      "林 家", // はやし
      "山田 家", // やまだ
      "渡邊 家", // わたなべ
    ]);
  });

  it("resolves Google Maps URLs, iframe snippets, and short links into embedded map and route URLs", () => {
    const demo = buildDemoSpecialEventsBundle();
    expect(demo.events[0]?.embedMapUrl).toContain("output=embed");

    // 1. 通常GoogleマップURL（検索・座標クエリ）
    const standardMap = resolveSpecialEventMapInfo({
      location: "海鮮ダイニング 〇〇駅前店",
      locationUrl: "https://www.google.com/maps/place/川崎駅/@35.5313,139.6969,17z",
      layer: "satellite",
    });
    expect(standardMap.hasMapEmbed).toBe(true);
    expect(standardMap.canToggleLayer).toBe(true);
    expect(standardMap.embedUrl).toContain("output=embed&t=h");
    expect(standardMap.externalMapUrl).toContain("google.com/maps/place/");
    expect(standardMap.directionsUrl).toContain("destination=");

    // 2. <iframe src="..."> タグ貼り付け
    const iframeSnippet =
      '<iframe src="https://www.google.com/maps/embed?pb=!1m18!3d35.5308!4d139.6969" width="600" height="450"></iframe>';
    const iframeMap = resolveSpecialEventMapInfo({
      location: "〇〇市民館",
      locationUrl: iframeSnippet,
    });
    expect(iframeMap.hasMapEmbed).toBe(true);
    expect(iframeMap.embedUrl).toBe(
      "https://www.google.com/maps/embed?pb=!1m18!3d35.5308!4d139.6969"
    );
    expect(iframeMap.externalMapUrl).toContain(
      "https://www.google.com/maps/search/?api=1&query=35.5308%2C139.6969"
    );
    expect(resolveSpecialEventShareMapUrl(iframeSnippet, "〇〇市民館")).toContain(
      "https://www.google.com/maps/search/?api=1&query=35.5308%2C139.6969"
    );

    // 3. スマホ共有短縮URL（maps.app.goo.gl）＋ サーバー展開 embedMapUrl
    const shortMap = resolveSpecialEventMapInfo({
      location: "駅前ダイニング",
      locationUrl: "https://maps.app.goo.gl/abcDEF123",
      embedMapUrl:
        "https://maps.google.com/maps?q=35.5308,139.6969&hl=ja&z=16&output=embed",
    });
    expect(shortMap.hasMapEmbed).toBe(true);
    expect(shortMap.externalMapUrl).toBe("https://maps.app.goo.gl/abcDEF123");
    expect(shortMap.directionsUrl).toContain("destination=35.5308%2C139.6969");

    // 4. 食べログ等の外部サイトURL（旧 locationUrl フォールバック互換）
    const externalSite = resolveSpecialEventMapInfo({
      location: "〇〇居酒屋",
      locationUrl: "https://example.com/restaurant/123",
    });
    expect(externalSite.hasMapEmbed).toBe(false);
    expect(externalSite.externalSiteUrl).toBe(
      "https://example.com/restaurant/123"
    );
    expect(externalSite.venueSiteUrl).toBe("https://example.com/restaurant/123");
    expect(externalSite.venueSiteLabel).toBe("お店・会場サイト");

    // 5. 食べログ・ホットペッパー等のラベル自動判定 ＆ GoogleマップURLとの同時併用
    expect(
      resolveVenueSiteLabel("https://tabelog.com/kanagawa/A1405/A140501/14000000/")
    ).toBe("食べログ");
    expect(
      resolveVenueSiteLabel("https://www.hotpepper.jp/strJ000000000/")
    ).toBe("ホットペッパー");
    expect(resolveVenueSiteLabel("https://r.gnavi.co.jp/abc123/")).toBe(
      "ぐるなび"
    );
    expect(
      resolveVenueSiteLabel("https://www.instagram.com/example_dining/")
    ).toBe("Instagram");

    const combinedMapAndSite = resolveSpecialEventMapInfo({
      location: "海鮮ダイニング 〇〇駅前店",
      locationUrl: "https://maps.google.com/?q=35.5308,139.6969",
      venueSiteUrl: "https://tabelog.com/kanagawa/A1405/A140501/14000000/",
    });
    expect(combinedMapAndSite.hasVenueOrLink).toBe(true);
    expect(combinedMapAndSite.hasMapEmbed).toBe(true);
    expect(combinedMapAndSite.externalMapUrl).toBe(
      "https://maps.google.com/?q=35.5308,139.6969"
    );
    expect(combinedMapAndSite.venueSiteUrl).toBe(
      "https://tabelog.com/kanagawa/A1405/A140501/14000000/"
    );
    expect(combinedMapAndSite.venueSiteLabel).toBe("食べログ");

    const eventWithSite: SpecialEventDetailItem = {
      ...demo.events[0]!,
      venueSiteUrl: "https://tabelog.com/kanagawa/A1405/A140501/14000000/",
    };
    const announceWithSite = buildSpecialEventAnnouncementLineText({
      event: eventWithSite,
      teamName: "〇〇チーム",
    });
    expect(announceWithSite).toContain(
      "🍴 食べログ: https://tabelog.com/kanagawa/A1405/A140501/14000000/"
    );
    expect(announceWithSite).toContain(
      "🗺️ 地図・会場: https://maps.google.com/?q=35.5308,139.6969"
    );

    const summaryWithSite = buildSpecialEventSummaryLineText({
      event: eventWithSite,
      teamName: "〇〇チーム",
    });
    expect(summaryWithSite).toContain(
      "🍴 食べログ: https://tabelog.com/kanagawa/A1405/A140501/14000000/"
    );
    expect(summaryWithSite).toContain(
      "🗺️ 地図・会場: https://maps.google.com/?q=35.5308,139.6969"
    );

    // 6. javascript:/data: XSS URLは .ok 検証により完全遮断される
    const xssAttempt = resolveSpecialEventMapInfo({
      location: "",
      locationUrl: "javascript:alert(1)",
      venueSiteUrl: "data:text/html,<script>alert(1)</script>",
      embedMapUrl: "javascript:alert(2)",
    });
    expect(xssAttempt.hasVenueOrLink).toBe(false);
    expect(xssAttempt.hasMapEmbed).toBe(false);
    expect(xssAttempt.embedUrl).toBe("");
    expect(xssAttempt.externalSiteUrl).toBe("");
    expect(xssAttempt.venueSiteUrl).toBe("");

    // 7. CSV数式インジェクション防御（先頭 = / + / - / @ のシングルクォート無害化）
    const baseEv = demo.events[0]!;
    const firstHousehold = baseEv.households[0]!;
    const csvSafe = buildSpecialEventCsvContent({
      ...baseEv,
      households: [
        {
          ...firstHousehold,
          comment: "=HYPERLINK(\"https://evil.example\",\"click\")",
        },
      ],
    });
    expect(csvSafe).toContain("'=HYPERLINK");
  });

  it("builds household, individual, and player response units with family multi-edit permissions", () => {
    expect(normalizeSpecialEventMode("survey")).toBe("survey");
    expect(normalizeSpecialEventMode("date_poll")).toBe("date_poll");
    expect(normalizeSpecialEventMode("unknown")).toBe("rsvp");

    expect(normalizeSpecialEventResponseUnit("individual")).toBe("individual");
    expect(normalizeSpecialEventResponseUnit("player")).toBe("player");
    expect(normalizeSpecialEventResponseUnit("other")).toBe("household");

    expect(normalizeSpecialEventGroupTitle("  2026年 新年度 各種アンケート  ")).toBe(
      "2026年 新年度 各種アンケート"
    );
    expect(normalizeSpecialEventGroupTitle("   ")).toBeNull();

    const baseParams = {
      players: [
        {
          id: "p_taro",
          name: "山田 太郎",
          nameKana: "やまだ たろう",
          uniformNumber: "10",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "p_jiro",
          name: "山田 次郎",
          nameKana: "やまだ じろう",
          uniformNumber: "24",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "p_ken",
          name: "鈴木 健",
          nameKana: "すずき けん",
          uniformNumber: "5",
          isActive: true,
          conditionStatus: "active",
        },
      ],
      teamMembers: [
        {
          id: "m_yamada_mom",
          userId: "uid_mom",
          name: "山田 母",
          nameKana: "やまだ はは",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
        {
          id: "m_yamada_dad",
          userId: "uid_dad",
          name: "山田 父",
          nameKana: "やまだ ちち",
          memberType: "parent",
          role: "coach",
          status: "active",
        },
        {
          id: "m_sato_coach",
          userId: "uid_coach",
          name: "佐藤 監督",
          nameKana: "さとう かんとく",
          memberType: "staff",
          role: "manager",
          status: "active",
        },
      ],
      relations: [
        { parentId: "m_yamada_mom", childId: "p_taro" },
        { parentId: "m_yamada_mom", childId: "p_jiro" },
        { parentId: "m_yamada_dad", childId: "p_taro" },
      ],
      candidateUserIds: ["uid_mom"],
      callerUserName: "山田 母",
    };

    // 1. 個人ごと（スタッフ含む）
    const individualAll = buildTeamResponseUnits({
      ...baseParams,
      responseUnit: "individual",
      includeStaff: true,
    });
    expect(individualAll.units).toHaveLength(6);
    expect(individualAll.myHouseholdKey).toBe("ind_m_m_yamada_mom");
    // 山田母は自分＋同一世帯（太郎・次郎・山田父）の全員分を代理・切替回答できる
    expect(individualAll.myEditableHouseholdKeys).toEqual(
      expect.arrayContaining([
        "ind_m_m_yamada_mom",
        "ind_p_p_taro",
        "ind_p_p_jiro",
        "ind_m_m_yamada_dad",
      ])
    );
    expect(individualAll.myEditableHouseholdKeys).toHaveLength(4);
    expect(individualAll.myEditableHouseholdKeys).not.toContain("ind_p_p_ken");

    // 2. 個人ごと（スタッフ除外）→ 単独スタッフの佐藤監督のみ除外、山田父（保護者兼コーチ）は残る
    const individualNoStaff = buildTeamResponseUnits({
      ...baseParams,
      responseUnit: "individual",
      includeStaff: false,
    });
    expect(individualNoStaff.units).toHaveLength(5);
    expect(
      individualNoStaff.units.some((u) => u.householdKey === "ind_m_m_sato_coach")
    ).toBe(false);
    expect(
      individualNoStaff.units.some((u) => u.householdKey === "ind_m_m_yamada_dad")
    ).toBe(true);

    // 3. 選手ごと → 選手3名のみ。山田母は太郎・次郎の2名分を編集可能
    const playerOnly = buildTeamResponseUnits({
      ...baseParams,
      responseUnit: "player",
      includeStaff: true,
    });
    expect(playerOnly.units).toHaveLength(3);
    expect(playerOnly.units.map((u) => u.householdKey)).toEqual([
      "ind_p_p_ken", // すずき
      "ind_p_p_jiro", // やまだ じろう
      "ind_p_p_taro", // やまだ たろう
    ]);
    expect(playerOnly.myEditableHouseholdKeys).toEqual([
      "ind_p_p_jiro",
      "ind_p_p_taro",
    ]);
    expect(playerOnly.myHouseholdKey).toBe("ind_p_p_jiro");
  });

  it("aggregates simple survey mode, groups multiple surveys, and formats LINE & CSV cleanly", () => {
    const questions = normalizeSurveyQuestions([
      {
        id: "q_size",
        title: "シャツサイズ",
        type: "single",
        options: ["140", "150", "160"],
        required: true,
      },
      {
        id: "q_items",
        title: "希望アイテム",
        type: "multiple",
        options: ["帽子", "ストッキング", "ベルト"],
        required: false,
      },
      {
        id: "q_note",
        title: "備考",
        type: "text",
        options: [],
        required: false,
      },
    ]);

    const playerRoster = buildTeamResponseUnits({
      players: [
        { id: "p1", name: "山田 太郎", nameKana: "やまだ たろう", isActive: true },
        { id: "p2", name: "鈴木 健", nameKana: "すずき けん", isActive: true },
      ],
      teamMembers: [],
      relations: [],
      responseUnit: "player",
    });

    const surveyResponses: RawSpecialEventResponseRow[] = [
      {
        id: "sr1",
        specialEventId: "ev_survey_1",
        householdKey: "ind_p_p1",
        householdLabel: "山田 太郎",
        memberEntriesJson: "[]",
        companionsJson: "[]",
        dateVotesJson: "[]",
        surveyAnswersJson: JSON.stringify({
          q_size: "150",
          q_items: ["帽子", "ベルト"],
          q_note: "=SUM(A1:A2)",
        }),
        comment: "急ぎでお願いします",
        feePaid: false,
        updatedByUserId: "u1",
        updatedByName: "山田 母",
        updatedAt: "2026-11-22T00:00:00.000Z",
      },
    ];

    const { households, summary } = buildSpecialEventHouseholdsAndSummary({
      units: playerRoster.units,
      responseRows: surveyResponses,
      mode: "survey",
      allowCompanions: false,
      useFeeCalculation: false,
      feeTiers: [],
      candidateDates: [],
      questions,
    });

    expect(summary.activeTargetHouseholdCount).toBe(2);
    expect(summary.respondedHouseholdCount).toBe(1);
    expect(summary.unansweredHouseholdCount).toBe(1);
    expect(summary.totalHeadcount).toBe(0);
    expect(summary.expectedFeeTotal).toBe(0);
    expect(summary.tierTotals).toHaveLength(0);
    expect(summary.questionSummaries[0]?.optionCounts).toEqual([
      { option: "140", count: 0, householdLabels: [] },
      { option: "150", count: 1, householdLabels: ["山田 太郎"] },
      { option: "160", count: 0, householdLabels: [] },
    ]);
    expect(summary.questionSummaries[1]?.optionCounts).toEqual([
      { option: "帽子", count: 1, householdLabels: ["山田 太郎"] },
      { option: "ストッキング", count: 0, householdLabels: [] },
      { option: "ベルト", count: 1, householdLabels: ["山田 太郎"] },
    ]);
    expect(summary.questionSummaries[2]?.textAnswers).toHaveLength(1);
    expect(households.find((h) => h.householdKey === "ind_p_p1")?.overallState).toBe(
      "attending"
    );
    expect(households.find((h) => h.householdKey === "ind_p_p2")?.overallState).toBe(
      "pending"
    );

    // デモデータとグループ表示（くくり）の検証
    const demo = buildDemoSpecialEventsBundle();
    const blocks = groupSpecialEventsForDisplay(demo.events);
    const groupBlock = blocks.find(
      (b) => b.kind === "group" && b.groupTitle === "2026年 新年度 各種アンケート"
    );
    expect(groupBlock).toBeDefined();
    expect(groupBlock?.kind === "group" ? groupBlock.events : []).toHaveLength(2);

    const groupedSurveys =
      groupBlock && groupBlock.kind === "group" ? groupBlock.events : [];
    const firstSurvey = groupedSurveys[0]!;
    const secondSurvey = groupedSurveys[1]!;
    expect(firstSurvey.mode).toBe("survey");
    expect(secondSurvey.mode).toBe("survey");
    expect(secondSurvey.responseUnit).toBe("player");

    // 単体アンケート案内文・集計文・CSV
    const surveyAnnounce = buildSpecialEventAnnouncementLineText({
      event: secondSurvey,
      teamName: "〇〇チーム",
      pageUrl: "https://iscorecloud.com/liff/events?id=demo-spev-survey-2",
      includeUnansweredList: true,
    });
    expect(surveyAnnounce).toContain("📋 アンケート回答を受付中です！");
    expect(surveyAnnounce).toContain("【2026年 新年度 各種アンケート】");
    expect(surveyAnnounce).toContain("選手ごと");
    expect(surveyAnnounce).not.toContain("日程未定");

    const surveySummary = buildSpecialEventSummaryLineText({
      event: secondSurvey,
      teamName: "〇〇チーム",
    });
    expect(surveySummary).toContain("アンケート集計");
    expect(surveySummary).not.toContain("参加総人数");

    const surveyCsv = buildSpecialEventCsvContent({
      ...secondSurvey,
      questions,
      households,
      summary,
    });
    expect(surveyCsv).toContain("シャツサイズ");
    expect(surveyCsv).not.toContain("同伴人数");
    expect(surveyCsv).not.toContain("会費合計");
    expect(surveyCsv).toContain("'=SUM(A1:A2)");

    // くくり一括LINE案内文
    const groupAnnounce = buildSpecialEventGroupAnnouncementLineText({
      groupTitle: "2026年 新年度 各種アンケート",
      events: groupedSurveys,
      teamName: "〇〇チーム",
      pageUrl: "https://iscorecloud.com/liff/events",
    });
    expect(groupAnnounce).toContain("2026年 新年度 各種アンケート");
    expect(groupAnnounce).toContain("2件");
    expect(groupAnnounce).toContain(firstSurvey.title);
    expect(groupAnnounce).toContain(secondSurvey.title);
  });

  it("strictly enforces 3-tier result visibility and redacts API payloads for unauthorized viewers (including excluded managers)", () => {
    expect(normalizeSpecialEventResultsVisibility("managers_only")).toBe(
      "managers_only"
    );
    expect(normalizeSpecialEventResultsVisibility("selected_members")).toBe(
      "selected_members"
    );
    expect(normalizeSpecialEventResultsVisibility("invalid")).toBe("all");
    expect(
      normalizeResultViewerMemberIds('["m1", " m2 ", "m1", "", 123]')
    ).toEqual(["m1", "m2"]);

    // 1. managers_only: 管理者・作成者のみ参照可、一般保護者は不可
    expect(
      evaluateSpecialEventResultAccess({
        resultsVisibility: "managers_only",
        resultViewerMemberIds: [],
        createdByUserId: "uid_creator",
        candidateUserIds: ["uid_parent"],
        callerMemberIds: ["m_parent"],
        isTeamEventManager: false,
      })
    ).toEqual({
      canViewResults: false,
      isCreator: false,
      isExplicitViewer: false,
      canManageThisEvent: false,
    });
    expect(
      evaluateSpecialEventResultAccess({
        resultsVisibility: "managers_only",
        resultViewerMemberIds: [],
        createdByUserId: "uid_creator",
        candidateUserIds: ["uid_coach"],
        callerMemberIds: ["m_coach"],
        isTeamEventManager: true,
      }).canViewResults
    ).toBe(true);

    // 2. selected_members: 作成者と指定メンバーのみ厳格限定
    // 2-A. 作成者 → 閲覧・管理とも可
    expect(
      evaluateSpecialEventResultAccess({
        resultsVisibility: "selected_members",
        resultViewerMemberIds: ["m_selected_parent"],
        createdByUserId: "uid_creator",
        candidateUserIds: ["uid_creator"],
        callerMemberIds: ["m_creator"],
        isTeamEventManager: true,
      })
    ).toEqual({
      canViewResults: true,
      isCreator: true,
      isExplicitViewer: false,
      canManageThisEvent: true,
    });

    // 2-B. 指定された一般保護者 → 閲覧可（閲覧専用・編集不可）
    expect(
      evaluateSpecialEventResultAccess({
        resultsVisibility: "selected_members",
        resultViewerMemberIds: ["m_selected_parent"],
        createdByUserId: "uid_creator",
        candidateUserIds: ["uid_selected_parent"],
        callerMemberIds: ["m_selected_parent"],
        isTeamEventManager: false,
      })
    ).toEqual({
      canViewResults: true,
      isCreator: false,
      isExplicitViewer: true,
      canManageThisEvent: false,
    });

    // 2-C. 指定外のチーム管理者（監督等）→ 閲覧不可かつ編集・代理入力も不可！
    expect(
      evaluateSpecialEventResultAccess({
        resultsVisibility: "selected_members",
        resultViewerMemberIds: ["m_selected_parent"],
        createdByUserId: "uid_creator",
        candidateUserIds: ["uid_excluded_coach"],
        callerMemberIds: ["m_excluded_coach"],
        isTeamEventManager: true,
      })
    ).toEqual({
      canViewResults: false,
      isCreator: false,
      isExplicitViewer: false,
      canManageThisEvent: false,
    });

    // 3. buildSpecialEventDetailItemsFromRaw + redactSpecialEventForNonViewer + toHubSpecialEventSummary の実データ検証
    const rawParamsBase = {
      eventRows: [
        {
          id: "ev_secret",
          teamId: "t1",
          title: "父母会役員・運営に関する本音アンケート",
          groupTitle: "役員アンケート",
          category: "survey",
          mode: "survey",
          responseUnit: "household",
          status: "open",
          eventDate: null,
          startTime: null,
          endTime: null,
          location: "",
          locationUrl: "",
          venueSiteUrl: "",
          interimDeadlineDate: null,
          deadlineDate: "2026-12-20",
          description: "役員選出の参考にします",
          importantNotice: "",
          includeStaff: true,
          allowCompanions: false,
          useFeeCalculation: false,
          feeTiersJson: "[]",
          candidateDatesJson: "[]",
          questionsJson: JSON.stringify([
            {
              id: "q_role",
              title: "来年度の役員協力について",
              type: "single",
              options: ["立候補したい", "相談なら可能", "難しい"],
              required: true,
            },
            {
              id: "q_voice",
              title: "ご意見・ご要望（非公開）",
              type: "text",
              options: [],
              required: false,
            },
          ]),
          resultsVisibility: "selected_members",
          resultViewerMemberIdsJson: JSON.stringify(["m_yamada_mom"]),
          createdByUserId: "uid_creator",
          createdByName: "父母会長",
        },
      ],
      responseRows: [
        {
          id: "r_suzuki",
          specialEventId: "ev_secret",
          householdKey: "hh_p_p2",
          householdLabel: "鈴木 家",
          memberEntriesJson: "[]",
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: JSON.stringify({
            q_role: "相談なら可能",
            q_voice: "極秘の個人相談内容です",
          }),
          comment: "鈴木家の秘密コメント",
          feePaid: false,
          updatedByUserId: "uid_suzuki",
          updatedByName: "鈴木 母",
          updatedAt: "2026-11-22T00:00:00.000Z",
        },
      ],
      players: [
        { id: "p1", name: "山田 太郎", isActive: true },
        { id: "p2", name: "鈴木 健", isActive: true },
      ],
      teamMembers: [
        {
          id: "m_yamada_mom",
          userId: "uid_yamada_mom",
          name: "山田 母",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
        {
          id: "m_suzuki_mom",
          userId: "uid_suzuki",
          name: "鈴木 母",
          memberType: "parent",
          role: "parent",
          status: "active",
        },
        {
          id: "m_excluded_coach",
          userId: "uid_excluded_coach",
          name: "佐藤 監督",
          memberType: "staff",
          role: "manager",
          status: "active",
        },
      ],
      relations: [
        { parentId: "m_yamada_mom", childId: "p1" },
        { parentId: "m_suzuki_mom", childId: "p2" },
      ],
    };

    // 3-A. 指定外の監督（canManagePlayers: true）が取得 → 他世帯の回答・集計・コメント・閲覧者IDが完全除去される
    const excludedCoachView = buildSpecialEventDetailItemsFromRaw({
      ...rawParamsBase,
      candidateUserIds: ["uid_excluded_coach"],
      callerMemberIds: ["m_excluded_coach"],
      callerUserName: "佐藤 監督",
      canManagePlayers: true,
    }).events[0]!;

    expect(excludedCoachView.canViewResults).toBe(false);
    expect(excludedCoachView.canManageThisEvent).toBe(false);
    expect(excludedCoachView.canDelete).toBe(false);
    expect(excludedCoachView.resultViewerMemberIds).toEqual([]);
    expect(excludedCoachView.resultViewerNames).toEqual([]);
    // 自分の回答枠のみ残り、鈴木家の回答データはペイロードから完全消去される
    expect(excludedCoachView.households.map((h) => h.householdKey)).toEqual([
      "hh_m_m_excluded_coach",
    ]);
    expect(JSON.stringify(excludedCoachView)).not.toContain("極秘の個人相談内容です");
    expect(JSON.stringify(excludedCoachView)).not.toContain("鈴木家の秘密コメント");
    expect(excludedCoachView.summary.respondedHouseholdCount).toBe(0);
    expect(excludedCoachView.summary.activeTargetHouseholdCount).toBe(0);
    expect(
      excludedCoachView.summary.questionSummaries[0]?.optionCounts.every(
        (oc) => oc.count === 0 && oc.householdLabels.length === 0
      )
    ).toBe(true);
    expect(excludedCoachView.summary.questionSummaries[1]?.textAnswers).toEqual(
      []
    );

    // HubSummary も完全に秘匿される
    const redactedHub = toHubSpecialEventSummary(excludedCoachView);
    expect(redactedHub.canViewResults).toBe(false);
    expect(redactedHub.respondedHouseholdCount).toBe(0);
    expect(redactedHub.activeTargetHouseholdCount).toBe(0);
    expect(redactedHub.tierTotals).toEqual([]);
    expect(redactedHub.topCandidateSummary).toBeNull();

    // LINE案内文も未回答者氏名を漏洩せず、プライバシー案内を含める
    const redactedLine = buildSpecialEventAnnouncementLineText({
      event: excludedCoachView,
      teamName: "〇〇チーム",
      includeUnansweredList: true,
    });
    expect(redactedLine).toContain("作成者および指定されたメンバーのみ参照");
    expect(redactedLine).not.toContain("未回答");

    // 3-B. 指定された一般保護者（山田母）が取得 → 集計・自由記述を参照可（ただし編集権限はなし）
    const allowedParentView = buildSpecialEventDetailItemsFromRaw({
      ...rawParamsBase,
      candidateUserIds: ["uid_yamada_mom"],
      callerMemberIds: ["m_yamada_mom"],
      callerUserName: "山田 母",
      canManagePlayers: false,
    }).events[0]!;

    expect(allowedParentView.canViewResults).toBe(true);
    expect(allowedParentView.canManageThisEvent).toBe(false);
    expect(allowedParentView.summary.respondedHouseholdCount).toBe(1);
    expect(
      allowedParentView.summary.questionSummaries[1]?.textAnswers[0]?.text
    ).toBe("極秘の個人相談内容です");
    expect(allowedParentView.resultViewerNames).toEqual(["山田 母"]);

    // 3-C. redactSpecialEventForNonViewer 直接呼び出しの冪等性確認
    const directRedacted = redactSpecialEventForNonViewer(allowedParentView);
    expect(directRedacted.canViewResults).toBe(false);
    expect(directRedacted.summary.questionSummaries[1]?.textAnswers).toEqual([]);
  });

  it("formats mini 2-row calendar labels and next deadline labels for home Pattern CD-2", () => {
    expect(
      formatSpecialEventMiniCalendarLabels({
        mode: "rsvp",
        status: "open",
        eventDate: "2026-12-27",
        eventDateLabel: "12/27(日)",
      })
    ).toEqual({ top: "12月", bottom: "27(日)" });

    expect(
      formatSpecialEventMiniCalendarLabels({
        mode: "rsvp",
        status: "open",
        eventDate: null,
        eventDateLabel: "3/15(日)",
      })
    ).toEqual({ top: "3月", bottom: "15(日)" });

    expect(
      formatSpecialEventMiniCalendarLabels({
        mode: "rsvp",
        status: "open",
        eventDate: null,
        eventDateLabel: null,
      })
    ).toEqual({ top: "日程", bottom: "未定" });

    expect(
      formatSpecialEventMiniCalendarLabels({
        mode: "date_poll",
        status: "open",
      })
    ).toEqual({ top: "日程", bottom: "調整中" });

    expect(
      formatSpecialEventMiniCalendarLabels({
        mode: "survey",
        status: "open",
        questionCount: 4,
        responseUnit: "player",
      })
    ).toEqual({ top: "調査", bottom: "全4問" });

    expect(
      formatSpecialEventNextDeadlineLabel(
        {
          interimDeadlineDate: "2026-11-30",
          interimDeadlineDateLabel: "11/30(月)",
          deadlineDate: "2026-12-11",
          deadlineDateLabel: "12/11(金)",
        },
        "2026-11-25"
      )
    ).toBe("11/30(月)（中間〆）");

    expect(
      formatSpecialEventNextDeadlineLabel(
        {
          interimDeadlineDate: "2026-11-30",
          interimDeadlineDateLabel: "11/30(月)",
          deadlineDate: "2026-12-11",
          deadlineDateLabel: "12/11(金)",
        },
        "2026-12-02"
      )
    ).toBe("12/11(金)");

    expect(
      formatSpecialEventNextDeadlineLabel({
        deadlineDate: "2026-12-11",
        deadlineDateLabel: "12/11(金)",
      })
    ).toBe("12/11(金)");

    expect(formatSpecialEventNextDeadlineLabel({})).toBeNull();
  });

  it("evaluates draft & scheduled publishDate visibility and hides unpublished items from members and hub", () => {
    // 1. 状態判定単体チェック
    expect(
      resolveSpecialEventPublishState({ status: "draft", publishDate: null }, "2026-12-02")
    ).toEqual({
      publishState: "draft",
      isPubliclyVisible: false,
      isAcceptingResponses: false,
    });
    expect(
      resolveSpecialEventPublishState({ status: "open", publishDate: null }, "2026-12-02")
    ).toEqual({
      publishState: "published",
      isPubliclyVisible: true,
      isAcceptingResponses: true,
    });
    expect(
      resolveSpecialEventPublishState(
        { status: "open", publishDate: "2026-12-10" },
        "2026-12-09"
      )
    ).toEqual({
      publishState: "scheduled",
      isPubliclyVisible: false,
      isAcceptingResponses: false,
    });
    expect(
      resolveSpecialEventPublishState(
        { status: "open", publishDate: "2026-12-10" },
        "2026-12-10"
      )
    ).toEqual({
      publishState: "published",
      isPubliclyVisible: true,
      isAcceptingResponses: true,
    });

    // 2. ロール別フィルタリング＆Hubサマリー除外の検証
    const baseRow = {
      teamId: "team_1",
      category: "party",
      mode: "rsvp",
      responseUnit: "household",
      eventDate: "2026-12-27",
      startTime: "18:00",
      endTime: "20:00",
      location: "駅前会場",
      locationUrl: null,
      venueSiteUrl: null,
      interimDeadlineDate: null,
      deadlineDate: "2026-12-20",
      description: "",
      importantNotice: "",
      includeStaff: true,
      allowCompanions: true,
      useFeeCalculation: false,
      feeTiersJson: "[]",
      candidateDatesJson: "[]",
      questionsJson: "[]",
      resultsVisibility: "all",
      resultViewerMemberIdsJson: "[]",
      createdByUserId: "uid_admin",
      createdByName: "佐藤 幹事",
    };

    const rawParams = {
      eventRows: [
        { ...baseRow, id: "ev_draft", title: "下書き忘年会", status: "draft", publishDate: null },
        { ...baseRow, id: "ev_future", title: "公開予約忘年会", status: "open", publishDate: "2026-12-10" },
        { ...baseRow, id: "ev_arrived", title: "公開日到来忘年会", status: "open", publishDate: "2026-12-02" },
        { ...baseRow, id: "ev_now", title: "即時公開忘年会", status: "open", publishDate: null },
      ],
      responseRows: [],
      players: [{ id: "p1", name: "山田 太郎", isActive: true, conditionStatus: "active" }],
      teamMembers: [
        { id: "m_parent", userId: "uid_parent", name: "山田 母", memberType: "parent", role: "parent", status: "active" },
        { id: "m_admin", userId: "uid_admin", name: "佐藤 幹事", memberType: "staff", role: "admin", status: "active" },
      ],
      relations: [{ parentId: "m_parent", childId: "p1" }],
      todayKey: "2026-12-02",
    };

    // 一般メンバーには公開済み2件のみ返却（下書き・未来日の公開予約は完全非表示）
    const memberView = buildSpecialEventDetailItemsFromRaw({
      ...rawParams,
      candidateUserIds: ["uid_parent"],
      callerMemberIds: ["m_parent"],
      callerUserName: "山田 母",
      canManagePlayers: false,
    });
    expect(memberView.events.map((e) => e.id).sort()).toEqual([
      "ev_arrived",
      "ev_now",
    ]);

    // 管理者には全4件返却され、それぞれ publishState が正しく判定される
    const adminView = buildSpecialEventDetailItemsFromRaw({
      ...rawParams,
      candidateUserIds: ["uid_admin"],
      callerMemberIds: ["m_admin"],
      callerUserName: "佐藤 幹事",
      canManagePlayers: true,
    });
    expect(adminView.events).toHaveLength(4);
    expect(adminView.events.find((e) => e.id === "ev_draft")?.publishState).toBe("draft");
    expect(adminView.events.find((e) => e.id === "ev_future")?.publishState).toBe("scheduled");
    expect(adminView.events.find((e) => e.id === "ev_future")?.publishDateLabel).toBe("12/10(木)");
    expect(adminView.events.find((e) => e.id === "ev_arrived")?.publishState).toBe("published");
    expect(adminView.events.find((e) => e.id === "ev_now")?.publishState).toBe("published");

    // トップページ・カレンダー用 Hub サマリーは管理者であっても公開済み2件のみ
    const adminHubSummaries = buildHubSpecialEventSummariesFromRaw({
      ...rawParams,
      candidateUserIds: ["uid_admin"],
      callerMemberIds: ["m_admin"],
      callerUserName: "佐藤 幹事",
      canManagePlayers: true,
    });
    expect(adminHubSummaries.map((e) => e.id).sort()).toEqual([
      "ev_arrived",
      "ev_now",
    ]);
  });

  it("supports conditional free-text input for specific single-choice options across normalization, summary, LINE text, and CSV", () => {
    const normalized = normalizeSurveyQuestions([
      {
        id: "q_allergy",
        title: "食物アレルギー",
        type: "single",
        options: ["なし", "あり", "その他"],
        freeTextOptions: ["あり", "その他", "存在しない選択肢"],
        freeTextPlaceholder: "対象者名とアレルゲンをご記入ください",
        freeTextRequired: true,
        required: true,
      },
      {
        id: "q_multi",
        title: "手伝い可能",
        type: "multiple",
        options: ["受付", "会計"],
        freeTextOptions: ["受付"], // multiple では無視される
        required: false,
      },
    ]);

    expect(normalized[0]?.freeTextOptions).toEqual(["あり", "その他"]);
    expect(normalized[0]?.freeTextPlaceholder).toBe(
      "対象者名とアレルゲンをご記入ください"
    );
    expect(normalized[0]?.freeTextRequired).toBe(true);
    expect(normalized[1]?.freeTextOptions).toBeUndefined();

    const { units } = buildTeamHouseholdUnits({
      players: [
        { id: "p1", name: "山田 太郎", isActive: true, conditionStatus: "active" },
        { id: "p2", name: "鈴木 健", isActive: true, conditionStatus: "active" },
      ],
      teamMembers: [
        { id: "m1", name: "山田 母", memberType: "parent", role: "parent", status: "active" },
        { id: "m2", name: "鈴木 母", memberType: "parent", role: "parent", status: "active" },
      ],
      relations: [
        { parentId: "m1", childId: "p1" },
        { parentId: "m2", childId: "p2" },
      ],
      candidateUserIds: [],
      callerUserName: "",
    });

    const yamadaKey = units.find((u) => u.householdLabel === "山田 家")!.householdKey;
    const suzukiKey = units.find((u) => u.householdLabel === "鈴木 家")!.householdKey;

    const { households, summary } = buildSpecialEventHouseholdsAndSummary({
      units,
      responseRows: [
        {
          id: "r1",
          specialEventId: "ev_ft",
          householdKey: yamadaKey,
          householdLabel: "山田 家",
          memberEntriesJson: "[]",
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: JSON.stringify({
            q_allergy: "あり",
            q_allergy__text: "エビ・カニ抜き希望",
          }),
          comment: null,
          feePaid: false,
          updatedByUserId: null,
          updatedByName: "山田 母",
          updatedAt: "2026-12-02T00:00:00.000Z",
        },
        {
          id: "r2",
          specialEventId: "ev_ft",
          householdKey: suzukiKey,
          householdLabel: "鈴木 家",
          memberEntriesJson: "[]",
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: JSON.stringify({
            q_allergy: "なし",
            // 対象外選択肢に切り替わった残留テキストは無視されることを検証
            q_allergy__text: "古いメモ",
          }),
          comment: null,
          feePaid: false,
          updatedByUserId: null,
          updatedByName: "鈴木 母",
          updatedAt: "2026-12-02T00:00:00.000Z",
        },
      ],
      mode: "survey",
      allowCompanions: false,
      useFeeCalculation: false,
      feeTiers: [],
      candidateDates: [],
      questions: normalized,
    });

    const qSummary = summary.questionSummaries[0]!;
    expect(qSummary.optionCounts.find((o) => o.option === "あり")?.count).toBe(1);
    expect(qSummary.optionCounts.find((o) => o.option === "なし")?.count).toBe(1);
    expect(qSummary.textAnswers).toEqual([
      {
        householdLabel: "山田 家",
        text: "エビ・カニ抜き希望",
        option: "あり",
      },
    ]);

    const detailMock: SpecialEventDetailItem = {
      id: "ev_ft",
      teamId: "t1",
      title: "アレルギー調査",
      groupTitle: null,
      category: "survey",
      mode: "survey",
      responseUnit: "household",
      status: "open",
      publishDate: null,
      publishDateLabel: null,
      publishState: "published",
      eventDate: null,
      eventDateLabel: null,
      startTime: null,
      endTime: null,
      timeRangeLabel: "",
      location: "",
      locationUrl: "",
      venueSiteUrl: "",
      interimDeadlineDate: null,
      interimDeadlineDateLabel: null,
      deadlineDate: null,
      deadlineDateLabel: null,
      description: "",
      importantNotice: "",
      includeStaff: true,
      allowCompanions: false,
      useFeeCalculation: false,
      feeTiers: [],
      candidateDates: [],
      questions: normalized,
      resultsVisibility: "all",
      resultViewerMemberIds: [],
      resultViewerNames: [],
      resultViewerCount: 0,
      canViewResults: true,
      canManageThisEvent: true,
      createdByUserId: null,
      createdByName: null,
      canDelete: true,
      isMyHouseholdTarget: true,
      myHouseholdResponse: null,
      myEditableHouseholdKeys: [],
      myRespondedCount: 0,
      myEditableCount: 0,
      households,
      summary,
    };

    const lineText = buildSpecialEventSummaryLineText({
      event: detailMock,
      teamName: "〇〇チーム",
      includeHouseholdDetails: true,
    });
    expect(lineText).toContain("・あり: 1件");
    expect(lineText).toContain("└ 山田 家: エビ・カニ抜き希望");
    expect(lineText).toContain("食物アレルギー:あり（エビ・カニ抜き希望）");
    expect(lineText).not.toContain("古いメモ");

    const csv = buildSpecialEventCsvContent(detailMock);
    expect(csv).toContain("あり（エビ・カニ抜き希望）");
    expect(csv).not.toContain("古いメモ");
  });

  it("excludes players from household members, player-only households, logged-in players, individual units, and saved totals when includePlayers is false", () => {
    const players = [
      { id: "p_yamada", name: "山田 翔太", nameKana: "やまだ しょうた", userId: "u_player_yamada" },
      { id: "p_solo", name: "田中 健太", nameKana: "たなか けんた", userId: "u_player_solo" },
    ];
    const teamMembers = [
      { id: "m_yamada_mom", name: "山田 花子", nameKana: "やまだ はなこ", memberType: "parent", role: "member", userId: "u_mom" },
      { id: "m_yamada_dad", name: "山田 太郎", nameKana: "やまだ たろう", memberType: "parent", role: "member", userId: "u_dad" },
      { id: "m_coach", name: "佐藤 監督", nameKana: "さとう かんとく", memberType: "staff", role: "coach", userId: "u_coach" },
    ];
    const relations = [
      { parentId: "m_yamada_mom", childId: "p_yamada" },
      { parentId: "m_yamada_dad", childId: "p_yamada" },
    ];

    // 1. 世帯ごと + 選手除外 + スタッフ含む: 山田家は保護者2名のみ残り、保護者未登録の田中選手世帯は除外
    const hhRes = buildTeamHouseholdUnits({
      players,
      teamMembers,
      relations,
      candidateUserIds: ["u_mom"],
      includeStaff: true,
      includePlayers: false,
    });
    expect(hhRes.units.map((u) => u.householdKey)).toEqual([
      "hh_m_m_coach",
      "hh_p_p_yamada",
    ]);
    const yamadaHh = hhRes.units.find((u) => u.householdKey === "hh_p_p_yamada")!;
    expect(yamadaHh.members.map((m) => m.name)).toEqual(["山田 花子", "山田 太郎"]);
    expect(yamadaHh.members.some((m) => m.entityType === "player")).toBe(false);
    expect(hhRes.myHouseholdKey).toBe("hh_p_p_yamada");
    expect(hhRes.excludedPlayerHouseholdKeys).toEqual(["hh_p_p_solo"]);

    // 2. 選手本人アカウントでログインした場合、選手除外時は対象外になる
    const playerCallerRes = buildTeamHouseholdUnits({
      players,
      teamMembers,
      relations,
      candidateUserIds: ["u_player_yamada"],
      includeStaff: true,
      includePlayers: false,
    });
    expect(playerCallerRes.myHouseholdKey).toBeNull();
    expect(playerCallerRes.isCallerExcludedPlayer).toBe(true);

    // 3. 個人ごと + 選手除外 + スタッフ除外: 保護者のみ（山田花子・山田太郎）
    const indParentsOnly = buildTeamResponseUnits({
      players,
      teamMembers,
      relations,
      candidateUserIds: ["u_mom"],
      includeStaff: false,
      includePlayers: false,
      responseUnit: "individual",
    });
    expect(indParentsOnly.units.map((u) => u.householdKey)).toEqual([
      "ind_m_m_yamada_dad",
      "ind_m_m_yamada_mom",
    ]);
    expect(indParentsOnly.myEditableHouseholdKeys).toEqual([
      "ind_m_m_yamada_mom",
      "ind_m_m_yamada_dad",
    ]);
    expect(indParentsOnly.excludedPlayerHouseholdKeys).toEqual([
      "ind_p_p_solo",
      "ind_p_p_yamada",
    ]);

    // 4. 事後に選手除外へ切り替えても、過去保存済みの選手エントリは人数・会費集計から除外され保護者の回答は維持
    const oldSavedRow: RawSpecialEventResponseRow = {
      id: "resp_1",
      specialEventId: "ev_party",
      householdKey: "hh_p_p_yamada",
      householdLabel: "山田 家",
      memberEntriesJson: JSON.stringify([
        { entityType: "player", entityId: "p_yamada", name: "山田 翔太", roleGroup: "player", status: "present", feeTierId: "player" },
        { entityType: "member", entityId: "m_yamada_mom", name: "山田 花子", roleGroup: "mother", status: "present", feeTierId: "adult" },
        { entityType: "member", entityId: "m_yamada_dad", name: "山田 太郎", roleGroup: "father", status: "absent", feeTierId: "adult" },
      ]),
      companionsJson: "[]",
      dateVotesJson: "[]",
      surveyAnswersJson: "{}",
      comment: "",
      feePaid: false,
      updatedByUserId: "u_mom",
      updatedByName: "山田 花子",
      updatedAt: "2026-12-01T00:00:00Z",
    };
    const rebuilt = buildSpecialEventHouseholdsAndSummary({
      units: hhRes.units,
      responseRows: [oldSavedRow],
      mode: "rsvp",
      includeStaff: true,
      includePlayers: false,
      excludedPlayerHouseholdKeys: hhRes.excludedPlayerHouseholdKeys,
      allowCompanions: false,
      useFeeCalculation: true,
      feeTiers: DEFAULT_SPECIAL_EVENT_FEE_TIERS,
      candidateDates: [],
      questions: [],
    });
    const rebuiltYamada = rebuilt.households.find(
      (h) => h.householdKey === "hh_p_p_yamada"
    )!;
    expect(rebuiltYamada.memberEntries.map((m) => m.name)).toEqual([
      "山田 花子",
      "山田 太郎",
    ]);
    expect(rebuiltYamada.totalHeadcount).toBe(1);
    expect(rebuilt.summary.totalHeadcount).toBe(1);

    // 5. 対象者ラベルヘルパーの4パターン確認
    expect(
      formatSpecialEventTargetAudienceSummary({
        mode: "rsvp",
        includeStaff: false,
        includePlayers: false,
      })
    ).toMatchObject({
      compactBadgeLabel: "👪 保護者のみ",
      fullLabel: "保護者のみ（選手・スタッフ除く）",
      tone: "parents_only",
    });
    expect(
      formatSpecialEventTargetAudienceSummary({
        mode: "rsvp",
        includeStaff: true,
        includePlayers: false,
      })
    ).toMatchObject({
      compactBadgeLabel: "👪 選手除く",
      fullLabel: "保護者・スタッフ（選手除く）",
      tone: "parents_and_staff",
    });
  });

  it("validates and extracts PayPay link URLs safely while rejecting unsafe or non-PayPay URLs", () => {
    const shareText =
      "PayPayで送金してください https://qr.paypay.ne.jp/28180104example123 （期限まで）";
    const okShare = validatePayPayLinkUrlInput(shareText);
    expect(okShare.ok).toBe(true);
    if (okShare.ok) {
      expect(okShare.url).toBe("https://qr.paypay.ne.jp/28180104example123");
    }

    const okPayHost = validatePayPayLinkUrlInput(
      "https://pay.paypay.ne.jp/req_abc_123"
    );
    expect(okPayHost.ok).toBe(true);
    expect(sanitizePayPayLinkUrl("https://pay.paypay.ne.jp/req_abc_123")).toBe(
      "https://pay.paypay.ne.jp/req_abc_123"
    );
    expect(
      sanitizePayPayLinkUrl(
        "https://qr.paypay.ne.jp/p2p01_ABC123から送金してください"
      )
    ).toBe("https://qr.paypay.ne.jp/p2p01_ABC123");
    expect(
      sanitizePayPayLinkUrl(
        "https://qr.paypay.ne.jp/p2p01_ABC123?openExternalBrowser=1"
      )
    ).toBe("https://qr.paypay.ne.jp/p2p01_ABC123");

    expect(
      validatePayPayLinkUrlInput("http://qr.paypay.ne.jp/insecure").ok
    ).toBe(false);
    expect(
      validatePayPayLinkUrlInput("javascript:alert(1)").ok
    ).toBe(false);
    expect(
      validatePayPayLinkUrlInput("https://example.com/fake-paypay").ok
    ).toBe(false);
    expect(sanitizePayPayLinkUrl("https://evil.example.org/phish")).toBe("");

    const cfg = sanitizeSpecialEventPaymentConfig({
      allowedMethods: ["paypay", "paypay", "cash", "invalid"],
      paypayDisplayName: "  会計 太郎  ",
      paypayId: "@taro_paypay ",
      paypayLinkUrl: shareText,
      paypayQrImageUrl: "/api/images/special-events/team-1/paypay-qr-1.png",
      paymentDueDate: "2026-12-20",
      surveyBaseFeeAmount: -500,
    });
    expect(cfg.allowedMethods).toEqual(["paypay", "cash"]);
    expect(cfg.paypayDisplayName).toBe("会計 太郎");
    expect(cfg.paypayId).toBe("@taro_paypay");
    expect(cfg.paypayLinkUrl).toBe(
      "https://qr.paypay.ne.jp/28180104example123"
    );
    expect(cfg.surveyBaseFeeAmount).toBe(0);
    expect(cfg.paymentDueDate).toBe("2026-12-20");

    const tpl = SPECIAL_EVENT_TEMPLATES.find(
      (t) => t.id === "survey_goods_paypay"
    );
    expect(tpl).toBeDefined();
    expect(tpl?.mode).toBe("survey");
    expect(tpl?.useFeeCalculation).toBe(true);
    expect(tpl?.paymentConfig?.allowedMethods).toContain("paypay");
  });

  it("calculates fees for paid simple surveys (base fee + single/multiple option fees + 0-yen option) and outputs LINE/CSV", () => {
    const questions = normalizeSurveyQuestions([
      {
        id: "q_cap",
        title: "チーム公式キャップ購入",
        type: "single",
        options: ["購入しない（0円）", "Jサイズ（2,800円）", "Mサイズ（2,800円）"],
        optionFees: {
          "Jサイズ（2,800円）": 2800,
          "Mサイズ（2,800円）": 2800,
        },
        required: true,
      },
      {
        id: "q_items",
        title: "追加グッズ（複数選択可）",
        type: "multiple",
        options: ["ストッキング（1,200円）", "タオル（1,500円）"],
        optionFees: {
          "ストッキング（1,200円）": 1200,
          "タオル（1,500円）": 1500,
        },
        required: false,
      },
    ]);

    const breakdown1 = computeSurveyOptionFeeBreakdown(questions, {
      q_cap: "Mサイズ（2,800円）",
      q_items: ["ストッキング（1,200円）", "タオル（1,500円）"],
    });
    const optionFeeTotal1 = breakdown1.reduce((sum, x) => sum + x.subtotal, 0);
    expect(optionFeeTotal1).toBe(5500);

    const units = [
      {
        householdKey: "hh_p_1",
        householdLabel: "山田 家",
        sortKana: "やまだ",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [],
      },
      {
        householdKey: "hh_p_2",
        householdLabel: "佐藤 家",
        sortKana: "さとう",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [],
      },
    ];
    const paymentConfig = sanitizeSpecialEventPaymentConfig({
      allowedMethods: ["paypay", "cash"],
      paypayDisplayName: "会計 山田",
      paypayId: "kaikei_id",
      paypayLinkUrl: "https://qr.paypay.ne.jp/goods001",
      paymentDueDate: "2026-12-25",
      surveyBaseFeeAmount: 500,
    });
    const rows: RawSpecialEventResponseRow[] = [
      {
        id: "r1",
        specialEventId: "ev_goods",
        householdKey: "hh_p_1",
        householdLabel: "山田 家",
        memberEntriesJson: "[]",
        companionsJson: "[]",
        dateVotesJson: "[]",
        surveyAnswersJson: JSON.stringify({
          q_cap: "Mサイズ（2,800円）",
          q_items: ["ストッキング（1,200円）", "タオル（1,500円）"],
        }),
        comment: "",
        feePaid: false,
        paymentStatus: "reported",
        paymentMethod: "paypay",
        payerNote: "山田太郎 PayPay送金済",
        updatedByUserId: "u1",
        updatedByName: "山田 母",
        updatedAt: "2026-12-10T10:00:00Z",
      },
      {
        id: "r2",
        specialEventId: "ev_goods",
        householdKey: "hh_p_2",
        householdLabel: "佐藤 家",
        memberEntriesJson: "[]",
        companionsJson: "[]",
        dateVotesJson: "[]",
        surveyAnswersJson: JSON.stringify({
          q_cap: "購入しない（0円）",
        }),
        comment: "",
        feePaid: false,
        paymentStatus: "unpaid",
        updatedByUserId: "u2",
        updatedByName: "佐藤 母",
        updatedAt: "2026-12-10T11:00:00Z",
      },
    ];

    const built = buildSpecialEventHouseholdsAndSummary({
      units,
      responseRows: rows,
      mode: "survey",
      includeStaff: true,
      includePlayers: true,
      allowCompanions: false,
      useFeeCalculation: true,
      feeTiers: [],
      candidateDates: [],
      questions,
      paymentConfig,
    });
    const yamada = built.households.find((h) => h.householdKey === "hh_p_1")!;
    const sato = built.households.find((h) => h.householdKey === "hh_p_2")!;
    expect(yamada.totalFeeAmount).toBe(6000); // base 500 + 2800 + 1200 + 1500
    expect(sato.totalFeeAmount).toBe(500); // base 500 + 0-yen option
    expect(built.summary.expectedFeeTotal).toBe(6500);
    expect(built.summary.reportedFeeTotal).toBe(6000);
    expect(built.summary.reportedHouseholdCount).toBe(1);
    expect(built.summary.paypayReportedOrPaidCount).toBe(1);

    const paidSurveyDetail: SpecialEventDetailItem = {
      id: "ev_goods",
      teamId: "team-1",
      title: "キャップ・グッズ購入受付",
      groupTitle: null,
      category: "survey",
      mode: "survey",
      responseUnit: "household",
      status: "open",
      publishDate: null,
      publishDateLabel: null,
      publishState: "published",
      eventDate: null,
      eventDateLabel: null,
      startTime: null,
      endTime: null,
      timeRangeLabel: "",
      location: "",
      locationUrl: "",
      venueSiteUrl: "",
      interimDeadlineDate: null,
      interimDeadlineDateLabel: null,
      deadlineDate: "2026-12-20",
      deadlineDateLabel: "12月20日(日)",
      description: "",
      importantNotice: "",
      includeStaff: true,
      includePlayers: true,
      allowCompanions: false,
      useFeeCalculation: true,
      feeTiers: [],
      paymentConfig,
      candidateDates: [],
      questions,
      resultsVisibility: "all",
      resultViewerMemberIds: [],
      resultViewerNames: [],
      resultViewerCount: 0,
      canViewResults: true,
      canManageThisEvent: true,
      createdByUserId: null,
      createdByName: null,
      canDelete: true,
      isMyHouseholdTarget: true,
      myHouseholdResponse: yamada,
      myEditableHouseholdKeys: ["hh_p_1"],
      myRespondedCount: 1,
      myEditableCount: 1,
      households: built.households,
      summary: built.summary,
    };

    const announceText = buildSpecialEventAnnouncementLineText({
      event: paidSurveyDetail,
      teamName: "〇〇クラブ",
      pageUrl: "https://example.com/liff/events?id=ev_goods",
    });
    expect(announceText).toContain("PayPay");
    expect(announceText).toContain("支払期限");

    const paidCsv = buildSpecialEventCsvContent(paidSurveyDetail);
    expect(paidCsv).toContain("集金額(円)");
    expect(paidCsv).toContain("集金状況");
    expect(paidCsv).toContain("支払方法");
    expect(paidCsv).toContain("支払メモ");
    expect(paidCsv).toContain("6000");

    const unpaidCsv = buildSpecialEventCsvContent({
      ...paidSurveyDetail,
      useFeeCalculation: false,
    });
    expect(unpaidCsv).not.toContain("集金額(円)");
    expect(unpaidCsv).not.toContain("会費合計");
  });

  it("handles 3-state payment workflow (unpaid -> reported -> confirmed), legacy feePaid, and viewer redaction", () => {
    expect(normalizeSpecialEventPaymentStatus(null, true)).toBe("confirmed");
    expect(normalizeSpecialEventPaymentStatus(null, false)).toBe("unpaid");
    expect(normalizeSpecialEventPaymentStatus("reported", false)).toBe("reported");

    const units = [
      {
        householdKey: "hh_1",
        householdLabel: "鈴木 家",
        sortKana: "すずき",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [
          {
            entityType: "member" as const,
            entityId: "m1",
            name: "鈴木 父",
            roleGroup: "father" as const,
            defaultFeeTierId: "adult" as const,
          },
        ],
      },
      {
        householdKey: "hh_2",
        householdLabel: "高橋 家",
        sortKana: "たかはし",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [
          {
            entityType: "member" as const,
            entityId: "m2",
            name: "高橋 母",
            roleGroup: "mother" as const,
            defaultFeeTierId: "adult" as const,
          },
        ],
      },
      {
        householdKey: "hh_3",
        householdLabel: "伊藤 家",
        sortKana: "いとう",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [
          {
            entityType: "member" as const,
            entityId: "m3",
            name: "伊藤 コーチ",
            roleGroup: "staff" as const,
            defaultFeeTierId: "adult" as const,
          },
        ],
      },
    ];

    const built = buildSpecialEventHouseholdsAndSummary({
      units,
      responseRows: [
        {
          id: "r_paypay",
          specialEventId: "ev_party",
          householdKey: "hh_1",
          householdLabel: "鈴木 家",
          memberEntriesJson: JSON.stringify([
            {
              entityType: "member",
              entityId: "m1",
              name: "鈴木 父",
              roleGroup: "father",
              status: "present",
              feeTierId: "adult",
            },
          ]),
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: "{}",
          comment: "",
          feePaid: true,
          paymentStatus: "confirmed",
          paymentMethod: "paypay",
          payerNote: "PayPay完了",
          updatedByUserId: "u1",
          updatedByName: "鈴木 父",
          updatedAt: "2026-12-10T00:00:00Z",
        },
        {
          id: "r_reported",
          specialEventId: "ev_party",
          householdKey: "hh_2",
          householdLabel: "高橋 家",
          memberEntriesJson: JSON.stringify([
            {
              entityType: "member",
              entityId: "m2",
              name: "高橋 母",
              roleGroup: "mother",
              status: "present",
              feeTierId: "adult",
            },
          ]),
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: "{}",
          comment: "",
          feePaid: false,
          paymentStatus: "reported",
          paymentMethod: "paypay",
          payerNote: "確認願います",
          updatedByUserId: "u2",
          updatedByName: "高橋 母",
          updatedAt: "2026-12-10T00:00:00Z",
        },
        {
          id: "r_legacy_paid",
          specialEventId: "ev_party",
          householdKey: "hh_3",
          householdLabel: "伊藤 家",
          memberEntriesJson: JSON.stringify([
            {
              entityType: "member",
              entityId: "m3",
              name: "伊藤 コーチ",
              roleGroup: "staff",
              status: "present",
              feeTierId: "adult",
            },
          ]),
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: "{}",
          comment: "",
          feePaid: true,
          paymentMethod: "cash",
          updatedByUserId: "u3",
          updatedByName: "伊藤 コーチ",
          updatedAt: "2026-12-10T00:00:00Z",
        },
      ],
      mode: "rsvp",
      includeStaff: true,
      includePlayers: true,
      allowCompanions: false,
      useFeeCalculation: true,
      feeTiers: DEFAULT_SPECIAL_EVENT_FEE_TIERS,
      candidateDates: [],
      questions: [],
      paymentConfig: DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG,
    });

    const adultTier = DEFAULT_SPECIAL_EVENT_FEE_TIERS.find(
      (t) => t.id === "adult"
    )!;
    const hhSuzuki = built.households.find((h) => h.householdKey === "hh_1")!;
    expect(built.households.find((h) => h.householdKey === "hh_3")?.paymentStatus).toBe(
      "confirmed"
    );
    expect(built.summary.paidFeeTotal).toBe(adultTier.amount * 2);
    expect(built.summary.reportedFeeTotal).toBe(adultTier.amount);
    expect(built.summary.reportedHouseholdCount).toBe(1);
    expect(built.summary.paypayConfirmedTotal).toBe(adultTier.amount);
    expect(built.summary.cashConfirmedTotal).toBe(adultTier.amount);
    expect(built.summary.paypayReportedOrPaidCount).toBe(2);

    const paymentCfg = sanitizeSpecialEventPaymentConfig({
      allowedMethods: ["paypay", "cash"],
      paypayId: "team_kaikei",
      paypayLinkUrl: "https://qr.paypay.ne.jp/party123",
    });
    const detail: SpecialEventDetailItem = {
      id: "ev_party",
      teamId: "team-1",
      title: "納会",
      groupTitle: null,
      category: "party",
      mode: "rsvp",
      responseUnit: "household",
      status: "open",
      publishDate: null,
      publishDateLabel: null,
      publishState: "published",
      eventDate: "2026-12-27",
      eventDateLabel: "12月27日(日)",
      startTime: "18:00",
      endTime: "20:00",
      timeRangeLabel: "18:00〜20:00",
      location: "会館",
      locationUrl: "",
      venueSiteUrl: "",
      interimDeadlineDate: null,
      interimDeadlineDateLabel: null,
      deadlineDate: null,
      deadlineDateLabel: null,
      description: "",
      importantNotice: "",
      includeStaff: true,
      includePlayers: true,
      allowCompanions: false,
      useFeeCalculation: true,
      feeTiers: [...DEFAULT_SPECIAL_EVENT_FEE_TIERS],
      paymentConfig: paymentCfg,
      candidateDates: [],
      questions: [],
      resultsVisibility: "managers_only",
      resultViewerMemberIds: [],
      resultViewerNames: [],
      resultViewerCount: 0,
      canViewResults: false,
      canManageThisEvent: false,
      createdByUserId: null,
      createdByName: null,
      canDelete: false,
      isMyHouseholdTarget: true,
      myHouseholdResponse: hhSuzuki,
      myEditableHouseholdKeys: ["hh_1"],
      myRespondedCount: 1,
      myEditableCount: 1,
      households: built.households,
      summary: built.summary,
    };

    const redacted = redactSpecialEventForNonViewer(detail);
    expect(redacted.paymentConfig?.paypayId).toBe("team_kaikei");
    expect(redacted.paymentConfig?.paypayLinkUrl).toBe(
      "https://qr.paypay.ne.jp/party123"
    );
    expect(redacted.summary.reportedFeeTotal).toBe(0);
    expect(redacted.summary.reportedHouseholdCount).toBe(0);
    expect(redacted.summary.paypayReportedOrPaidCount).toBe(0);
    expect(redacted.summary.paypayConfirmedTotal).toBe(0);
    expect(redacted.summary.cashConfirmedTotal).toBe(0);
    expect(redacted.summary.otherConfirmedTotal).toBe(0);
    expect(redacted.households.map((h) => h.householdKey)).toEqual(["hh_1"]);
  });

  it("sanitizes paymentCollectionTiming and paymentStartDate and formats payment period labels", () => {
    expect(DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG.paymentCollectionTiming).toBe(
      "immediate"
    );
    expect(DEFAULT_SPECIAL_EVENT_PAYMENT_CONFIG.paymentStartDate).toBeNull();

    const defaults = sanitizeSpecialEventPaymentConfig({});
    expect(defaults.paymentCollectionTiming).toBe("immediate");
    expect(defaults.paymentStartDate).toBeNull();

    const valid = sanitizeSpecialEventPaymentConfig({
      paymentCollectionTiming: "after_deadline",
      paymentStartDate: "2026-12-10",
      paymentDueDate: "2026-12-20",
    });
    expect(valid.paymentCollectionTiming).toBe("after_deadline");
    expect(valid.paymentStartDate).toBe("2026-12-10");
    expect(valid.paymentDueDate).toBe("2026-12-20");

    const invalid = sanitizeSpecialEventPaymentConfig({
      paymentCollectionTiming: "unknown_mode",
      paymentStartDate: "2026/12/10",
    });
    expect(invalid.paymentCollectionTiming).toBe("immediate");
    expect(invalid.paymentStartDate).toBeNull();

    // 5 cases for formatSpecialEventPaymentPeriodLabel
    expect(formatSpecialEventPaymentPeriodLabel(null)).toBeNull();
    expect(
      formatSpecialEventPaymentPeriodLabel({
        paymentStartDate: null,
        paymentDueDate: null,
      })
    ).toBeNull();

    const both = formatSpecialEventPaymentPeriodLabel({
      paymentStartDate: "2026-12-10",
      paymentDueDate: "2026-12-20",
    });
    expect(both).toBeTruthy();
    expect(both).toContain("12/10");
    expect(both).toContain("〜");
    expect(both).toContain("12/20");

    const startOnly = formatSpecialEventPaymentPeriodLabel({
      paymentStartDate: "2026-12-10",
      paymentDueDate: null,
    });
    expect(startOnly).toBeTruthy();
    expect(startOnly).toContain("12/10");
    expect(startOnly).toContain("〜");
    expect(startOnly).not.toContain("12/20");

    const dueOnly = formatSpecialEventPaymentPeriodLabel({
      paymentStartDate: null,
      paymentDueDate: "2026-12-20",
    });
    expect(dueOnly).toBeTruthy();
    expect(dueOnly).toContain("まで");
    expect(dueOnly).toContain("12/20");
    expect(dueOnly).not.toContain("12/10");

    const sameDay = formatSpecialEventPaymentPeriodLabel({
      paymentStartDate: "2026-12-20",
      paymentDueDate: "2026-12-20",
    });
    expect(sameDay).toBeTruthy();
    expect(sameDay).toContain("12/20");
    expect(sameDay).toContain("まで");
    expect(sameDay).not.toContain("〜");
  });

  it("resolves payment collection lifecycle states across all 6 phases", () => {
    const afterDeadlineCfg = sanitizeSpecialEventPaymentConfig({
      paymentCollectionTiming: "after_deadline",
      paymentStartDate: "2026-12-10",
      paymentDueDate: "2026-12-20",
    });
    const immediateCfg = sanitizeSpecialEventPaymentConfig({
      paymentCollectionTiming: "immediate",
      paymentDueDate: "2026-12-20",
    });

    // 1. not_applicable
    expect(
      resolveSpecialEventPaymentCollectionState({
        status: "open",
        publishState: "published",
        mode: "rsvp",
        useFeeCalculation: false,
        paymentConfig: afterDeadlineCfg,
      }).phase
    ).toBe("not_applicable");
    expect(
      resolveSpecialEventPaymentCollectionState({
        status: "open",
        publishState: "published",
        mode: "date_poll",
        useFeeCalculation: true,
        paymentConfig: afterDeadlineCfg,
      }).canMemberReportPayment
    ).toBe(false);

    // 2. unpublished
    const draftState = resolveSpecialEventPaymentCollectionState({
      status: "draft",
      publishState: "draft",
      mode: "rsvp",
      useFeeCalculation: true,
      paymentConfig: immediateCfg,
    });
    expect(draftState.phase).toBe("unpublished");
    expect(draftState.canMemberReportPayment).toBe(false);

    const scheduledState = resolveSpecialEventPaymentCollectionState({
      status: "open",
      publishState: "scheduled",
      mode: "rsvp",
      useFeeCalculation: true,
      paymentConfig: immediateCfg,
    });
    expect(scheduledState.phase).toBe("unpublished");
    expect(scheduledState.canMemberReportPayment).toBe(false);

    // 3. open_with_rsvp
    const openImmediate = resolveSpecialEventPaymentCollectionState({
      status: "open",
      publishState: "published",
      mode: "rsvp",
      useFeeCalculation: true,
      paymentConfig: immediateCfg,
    });
    expect(openImmediate.phase).toBe("open_with_rsvp");
    expect(openImmediate.canMemberReportPayment).toBe(true);
    expect(openImmediate.isPostDeadlineCollection).toBe(false);
    expect(openImmediate.isWaitingForDeadline).toBe(false);

    // 4. waiting_deadline
    const waitingDeadline = resolveSpecialEventPaymentCollectionState({
      status: "open",
      publishState: "published",
      mode: "rsvp",
      useFeeCalculation: true,
      paymentConfig: afterDeadlineCfg,
    });
    expect(waitingDeadline.phase).toBe("waiting_deadline");
    expect(waitingDeadline.canMemberReportPayment).toBe(false);
    expect(waitingDeadline.isPostDeadlineCollection).toBe(false);
    expect(waitingDeadline.isWaitingForDeadline).toBe(true);

    // 5. collecting
    const closedAfter = resolveSpecialEventPaymentCollectionState({
      status: "closed",
      publishState: "published",
      mode: "rsvp",
      useFeeCalculation: true,
      paymentConfig: afterDeadlineCfg,
    });
    expect(closedAfter.phase).toBe("collecting");
    expect(closedAfter.canMemberReportPayment).toBe(true);
    expect(closedAfter.isPostDeadlineCollection).toBe(true);
    expect(closedAfter.isWaitingForDeadline).toBe(false);

    // 6. ended
    const archivedState = resolveSpecialEventPaymentCollectionState({
      status: "archived",
      publishState: "published",
      mode: "rsvp",
      useFeeCalculation: true,
      paymentConfig: afterDeadlineCfg,
    });
    expect(archivedState.phase).toBe("ended");
    expect(archivedState.canMemberReportPayment).toBe(false);
  });

  it("builds collection LINE text, announcement/summary lifecycle text, and Hub summary collection fields", () => {
    const units = [
      {
        householdKey: "hh_1",
        householdLabel: "鈴木 家",
        sortKana: "すずき",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [
          {
            entityType: "member" as const,
            entityId: "m1",
            name: "鈴木 父",
            roleGroup: "father" as const,
            defaultFeeTierId: "adult" as const,
          },
        ],
      },
      {
        householdKey: "hh_2",
        householdLabel: "高橋 家",
        sortKana: "たかはし",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [
          {
            entityType: "member" as const,
            entityId: "m2",
            name: "高橋 母",
            roleGroup: "mother" as const,
            defaultFeeTierId: "adult" as const,
          },
        ],
      },
      {
        householdKey: "hh_3",
        householdLabel: "伊藤 家",
        sortKana: "いとう",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [
          {
            entityType: "member" as const,
            entityId: "m3",
            name: "伊藤 コーチ",
            roleGroup: "staff" as const,
            defaultFeeTierId: "adult" as const,
          },
        ],
      },
      {
        householdKey: "hh_4",
        householdLabel: "佐藤 家",
        sortKana: "さとう",
        sortCategory: "family" as const,
        isAllOnLeave: false,
        members: [
          {
            entityType: "member" as const,
            entityId: "m4",
            name: "佐藤 父",
            roleGroup: "father" as const,
            defaultFeeTierId: "adult" as const,
          },
        ],
      },
    ];

    const paymentCfg = sanitizeSpecialEventPaymentConfig({
      allowedMethods: ["paypay", "cash"],
      paypayId: "team_kaikei",
      paypayLinkUrl: "https://qr.paypay.ne.jp/party123",
      paymentCollectionTiming: "after_deadline",
      paymentStartDate: "2026-12-10",
      paymentDueDate: "2026-12-20",
    });

    const built = buildSpecialEventHouseholdsAndSummary({
      units,
      responseRows: [
        {
          id: "r1",
          specialEventId: "ev_party",
          householdKey: "hh_1",
          householdLabel: "鈴木 家",
          memberEntriesJson: JSON.stringify([
            {
              entityType: "member",
              entityId: "m1",
              name: "鈴木 父",
              roleGroup: "father",
              status: "present",
              feeTierId: "adult",
            },
          ]),
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: "{}",
          comment: "",
          feePaid: true,
          paymentStatus: "confirmed",
          paymentMethod: "paypay",
          updatedByUserId: "u1",
          updatedByName: "鈴木 父",
          updatedAt: "2026-12-10T00:00:00Z",
        },
        {
          id: "r2",
          specialEventId: "ev_party",
          householdKey: "hh_2",
          householdLabel: "高橋 家",
          memberEntriesJson: JSON.stringify([
            {
              entityType: "member",
              entityId: "m2",
              name: "高橋 母",
              roleGroup: "mother",
              status: "present",
              feeTierId: "adult",
            },
          ]),
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: "{}",
          comment: "",
          feePaid: false,
          paymentStatus: "reported",
          paymentMethod: "paypay",
          updatedByUserId: "u2",
          updatedByName: "高橋 母",
          updatedAt: "2026-12-10T00:00:00Z",
        },
        {
          id: "r3",
          specialEventId: "ev_party",
          householdKey: "hh_3",
          householdLabel: "伊藤 家",
          memberEntriesJson: JSON.stringify([
            {
              entityType: "member",
              entityId: "m3",
              name: "伊藤 コーチ",
              roleGroup: "staff",
              status: "present",
              feeTierId: "adult",
            },
          ]),
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: "{}",
          comment: "",
          feePaid: false,
          paymentStatus: "unpaid",
          paymentMethod: null,
          updatedByUserId: "u3",
          updatedByName: "伊藤 コーチ",
          updatedAt: "2026-12-10T00:00:00Z",
        },
        {
          id: "r4",
          specialEventId: "ev_party",
          householdKey: "hh_4",
          householdLabel: "佐藤 家",
          memberEntriesJson: JSON.stringify([
            {
              entityType: "member",
              entityId: "m4",
              name: "佐藤 父",
              roleGroup: "father",
              status: "absent",
              feeTierId: "adult",
            },
          ]),
          companionsJson: "[]",
          dateVotesJson: "[]",
          surveyAnswersJson: "{}",
          comment: "",
          feePaid: false,
          paymentStatus: "unpaid",
          paymentMethod: null,
          updatedByUserId: "u4",
          updatedByName: "佐藤 父",
          updatedAt: "2026-12-10T00:00:00Z",
        },
      ],
      mode: "rsvp",
      includeStaff: true,
      includePlayers: true,
      allowCompanions: false,
      useFeeCalculation: true,
      feeTiers: [...DEFAULT_SPECIAL_EVENT_FEE_TIERS],
      candidateDates: [],
      questions: [],
      paymentConfig: paymentCfg,
    });

    const adultTier = DEFAULT_SPECIAL_EVENT_FEE_TIERS.find(
      (t) => t.id === "adult"
    )!;
    const hh1 = built.households.find((h) => h.householdKey === "hh_1")!;

    const closedDetail: SpecialEventDetailItem = {
      id: "ev_party",
      teamId: "team-1",
      title: "納会",
      groupTitle: null,
      category: "party",
      mode: "rsvp",
      responseUnit: "household",
      status: "closed",
      publishDate: null,
      publishDateLabel: null,
      publishState: "published",
      eventDate: "2026-12-27",
      eventDateLabel: "12月27日(日)",
      startTime: "18:00",
      endTime: "20:00",
      timeRangeLabel: "18:00〜20:00",
      location: "会館",
      locationUrl: "",
      venueSiteUrl: "",
      interimDeadlineDate: null,
      interimDeadlineDateLabel: null,
      deadlineDate: "2026-12-08",
      deadlineDateLabel: "12月8日(火)",
      description: "",
      importantNotice: "",
      includeStaff: true,
      includePlayers: true,
      allowCompanions: false,
      useFeeCalculation: true,
      feeTiers: [...DEFAULT_SPECIAL_EVENT_FEE_TIERS],
      paymentConfig: paymentCfg,
      candidateDates: [],
      questions: [],
      resultsVisibility: "managers_only",
      resultViewerMemberIds: [],
      resultViewerNames: [],
      resultViewerCount: 0,
      canViewResults: true,
      canManageThisEvent: true,
      createdByUserId: null,
      createdByName: null,
      canDelete: false,
      isMyHouseholdTarget: true,
      myHouseholdResponse: hh1,
      myEditableHouseholdKeys: ["hh_1"],
      myRespondedCount: 1,
      myEditableCount: 1,
      households: built.households,
      summary: built.summary,
    };

    const collectionText = buildSpecialEventCollectionLineText({
      event: closedDetail,
      teamName: "川崎中央リトルシニア",
      pageUrl: "https://example.com/liff/events?id=ev_party",
      includeUnpaidList: true,
    });
    expect(collectionText).toContain("納会");
    expect(collectionText).toContain("12/10");
    expect(collectionText).toContain("12/20");
    expect(collectionText).toContain("team_kaikei");
    expect(collectionText).toContain("https://qr.paypay.ne.jp/party123");
    expect(collectionText).toContain("https://example.com/liff/events?id=ev_party");
    expect(collectionText).toContain("伊藤 家");
    expect(collectionText).not.toContain("鈴木 家");
    expect(collectionText).not.toContain("高橋 家");
    expect(collectionText).not.toContain("佐藤 家");

    const collectionTextNoUnpaid = buildSpecialEventCollectionLineText({
      event: closedDetail,
      teamName: "川崎中央リトルシニア",
      includeUnpaidList: false,
    });
    expect(collectionTextNoUnpaid).not.toContain("伊藤 家");

    const redactedNonViewer = redactSpecialEventForNonViewer({
      ...closedDetail,
      canViewResults: false,
      canManageThisEvent: false,
    });
    const collectionRedacted = buildSpecialEventCollectionLineText({
      event: redactedNonViewer,
      teamName: "川崎中央リトルシニア",
      includeUnpaidList: true,
    });
    expect(collectionRedacted).not.toContain("伊藤 家");

    const announceText = buildSpecialEventAnnouncementLineText({
      event: { ...closedDetail, status: "open" },
      teamName: "川崎中央リトルシニア",
      pageUrl: "https://example.com/liff/events?id=ev_party",
    });
    expect(announceText).toContain("支払期限");
    expect(announceText).toContain("12/10");
    expect(announceText).toContain("12/20");

    const summaryClosed = buildSpecialEventSummaryLineText({
      event: closedDetail,
      teamName: "川崎中央リトルシニア",
    });
    expect(summaryClosed).toContain("集金");

    const summaryArchived = buildSpecialEventSummaryLineText({
      event: { ...closedDetail, status: "archived" },
      teamName: "川崎中央リトルシニア",
    });
    expect(summaryArchived).toContain("終了");

    const hubClosed = toHubSpecialEventSummary(closedDetail);
    expect(hubClosed.paymentCollectionTiming).toBe("after_deadline");
    expect(hubClosed.paymentStartDate).toBe("2026-12-10");
    expect(hubClosed.paymentDueDate).toBe("2026-12-20");
    expect(hubClosed.paymentPeriodLabel).toContain("12/10");
    expect(hubClosed.paymentPeriodLabel).toContain("12/20");
    expect(hubClosed.isPaymentCollectionOpen).toBe(true);
    expect(hubClosed.myPaymentStatus).toBe("confirmed");

    const hubWaiting = toHubSpecialEventSummary({
      ...closedDetail,
      status: "open",
    });
    expect(hubWaiting.isPaymentCollectionOpen).toBe(false);

    // Multi-household payment aggregation: confirmed + unpaid => remaining unpaid balance & unpaid status
    const hubMultiUnpaid = toHubSpecialEventSummary({
      ...closedDetail,
      myEditableHouseholdKeys: ["hh_1", "hh_3"],
    });
    expect(hubMultiUnpaid.myFeeAmount).toBe(adultTier.amount);
    expect(hubMultiUnpaid.myPaymentStatus).toBe("unpaid");

    // Multi-household payment aggregation: confirmed + reported => full payable total & reported status
    const hubMultiReported = toHubSpecialEventSummary({
      ...closedDetail,
      myEditableHouseholdKeys: ["hh_1", "hh_2"],
    });
    expect(hubMultiReported.myFeeAmount).toBe(adultTier.amount * 2);
    expect(hubMultiReported.myPaymentStatus).toBe("reported");
  });
});
