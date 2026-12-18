import { describe, expect, it } from "vitest";
import {
  buildGoogleMapsRouteUrl,
  createEmptyCarpoolRouteConfig,
  formatCarpoolJstDateAndTime,
  MAX_CARPOOL_ROUTE_WAYPOINTS,
  parseCarpoolRouteConfig,
  resolveActiveDirectionRoute,
  resolveEffectiveDepartureLocation,
  sanitizeCarpoolRouteConfig,
  serializeCarpoolRouteConfig,
} from "../lib/liff/carpool-route";

describe("carpool-route helpers", () => {
  describe("parseCarpoolRouteConfig & sanitizeCarpoolRouteConfig", () => {
    it("returns isExplicit: false for null, empty, invalid, or non-object JSON", () => {
      const empty = createEmptyCarpoolRouteConfig();
      expect(parseCarpoolRouteConfig(null)).toEqual({
        config: empty,
        isExplicit: false,
      });
      expect(parseCarpoolRouteConfig(undefined)).toEqual({
        config: empty,
        isExplicit: false,
      });
      expect(parseCarpoolRouteConfig("   ")).toEqual({
        config: empty,
        isExplicit: false,
      });
      expect(parseCarpoolRouteConfig("{broken json")).toEqual({
        config: empty,
        isExplicit: false,
      });
      expect(parseCarpoolRouteConfig("[1,2,3]")).toEqual({
        config: empty,
        isExplicit: false,
      });
    });

    it("returns isExplicit: true even when departureLocation is intentionally blank", () => {
      const parsed = parseCarpoolRouteConfig(
        JSON.stringify({ departureLocation: "" })
      );
      expect(parsed.isExplicit).toBe(true);
      expect(parsed.config.departureLocation).toBe("");
    });

    it("sanitizes field lengths, filters empty stops, assigns stop ids, and caps waypoints", () => {
      const longStr = "あ".repeat(400);
      const rawWaypoints = [
        { name: "   " },
        { id: "custom-stop", name: " 柏IC ", time: " 07:30 ", note: " ETC入口 " },
        ...Array.from({ length: 12 }, (_, idx) => ({
          name: `経由地${idx + 1}`,
        })),
      ];

      const sanitized = sanitizeCarpoolRouteConfig({
        departureLocation: `  ${longStr}  `,
        gatherTimeText: `  07:00 集合 ${longStr} `,
        outboundWaypoints: rawWaypoints,
        routeMemo: ` メモ ${longStr}`,
        hasReturnRouteOverride: 1,
        returnDestination: "  駅西口ロータリー  ",
        returnDepartureTimeText: "  16:30 解散予定  ",
        returnWaypoints: [{ name: "SA休憩" }],
      });

      expect(sanitized.departureLocation.length).toBe(80);
      expect(sanitized.gatherTimeText.length).toBe(40);
      expect(sanitized.routeMemo.length).toBe(300);
      expect(sanitized.hasReturnRouteOverride).toBe(true);
      expect(sanitized.returnDestination).toBe("駅西口ロータリー");
      expect(sanitized.returnDepartureTimeText).toBe("16:30 解散予定");

      expect(sanitized.outboundWaypoints.length).toBe(
        MAX_CARPOOL_ROUTE_WAYPOINTS
      );
      expect(sanitized.outboundWaypoints[0]).toEqual({
        id: "custom-stop",
        name: "柏IC",
        time: "07:30",
        note: "ETC入口",
      });
      expect(sanitized.outboundWaypoints[1]).toEqual({
        id: "wp_2",
        name: "経由地1",
      });
      expect(sanitized.returnWaypoints).toEqual([
        { id: "rwp_1", name: "SA休憩" },
      ]);

      const serialized = serializeCarpoolRouteConfig(sanitized);
      const reparsed = parseCarpoolRouteConfig(serialized);
      expect(reparsed.isExplicit).toBe(true);
      expect(reparsed.config).toEqual(sanitized);
    });
  });

  describe("resolveEffectiveDepartureLocation", () => {
    it("prioritizes explicit routeConfig departureLocation, including empty clear", () => {
      expect(
        resolveEffectiveDepartureLocation({
          routeConfigJson: JSON.stringify({ departureLocation: "市役所前駐車場" }),
          matchOpsGatherPlace: "集合場所A",
          teamHomeGround: "ホームG",
        })
      ).toBe("市役所前駐車場");

      expect(
        resolveEffectiveDepartureLocation({
          routeConfigJson: JSON.stringify({ departureLocation: "" }),
          matchOpsGatherPlace: "集合場所A",
          teamHomeGround: "ホームG",
        })
      ).toBe("");
    });

    it("falls back to matchOpsGatherPlace then teamHomeGround when not explicitly set", () => {
      expect(
        resolveEffectiveDepartureLocation({
          routeConfigJson: null,
          matchOpsGatherPlace: " 第二駐車場 ",
          teamHomeGround: " 専用グラウンド ",
        })
      ).toBe("第二駐車場");

      expect(
        resolveEffectiveDepartureLocation({
          routeConfigJson: null,
          matchOpsGatherPlace: "  ",
          teamHomeGround: " 専用グラウンド ",
        })
      ).toBe("専用グラウンド");

      expect(
        resolveEffectiveDepartureLocation({
          routeConfigJson: null,
          matchOpsGatherPlace: null,
          teamHomeGround: null,
        })
      ).toBe("");
    });

    it("supports pre-parsed config and isExplicit flag", () => {
      const cfg = sanitizeCarpoolRouteConfig({
        departureLocation: "駅前集合",
      });
      expect(
        resolveEffectiveDepartureLocation({
          parsedConfig: cfg,
          isExplicit: true,
          matchOpsGatherPlace: "別の場所",
        })
      ).toBe("駅前集合");
    });
  });

  describe("resolveActiveDirectionRoute", () => {
    it("resolves outbound and default reversed return routes without mutating outboundWaypoints", () => {
      const outboundWaypoints = [
        { id: "wp_1", name: "コンビニ", time: "07:15" },
        { id: "wp_2", name: "インター入口", time: "07:30" },
      ];
      const cfg = sanitizeCarpoolRouteConfig({
        departureLocation: "チームホームG",
        gatherTimeText: "07:00 集合・07:10 出発",
        outboundWaypoints,
        routeMemo: "東側駐車場を利用",
        hasReturnRouteOverride: false,
      });

      const outbound = resolveActiveDirectionRoute({
        direction: "outbound",
        departureLocation: "チームホームG",
        destination: "県営球場",
        gatherTime: "07:00 集合",
        routeConfig: cfg,
      });

      expect(outbound).toEqual({
        direction: "outbound",
        originLabel: "チームホームG",
        destinationLabel: "県営球場",
        waypoints: cfg.outboundWaypoints,
        timeLabel: "07:00 集合・07:10 出発",
        isTimeFallbackToOutbound: false,
        routeMemo: "東側駐車場を利用",
        isReturnCustom: false,
      });

      const ret = resolveActiveDirectionRoute({
        direction: "return",
        departureLocation: "チームホームG",
        destination: "県営球場",
        gatherTime: "07:00 集合",
        routeConfig: cfg,
      });

      expect(ret.originLabel).toBe("県営球場");
      expect(ret.destinationLabel).toBe("チームホームG");
      expect(ret.waypoints.map((w) => w.name)).toEqual([
        "インター入口",
        "コンビニ",
      ]);
      // Original order preserved
      expect(cfg.outboundWaypoints.map((w) => w.name)).toEqual([
        "コンビニ",
        "インター入口",
      ]);
      expect(ret.timeLabel).toBe("07:00 集合・07:10 出発");
      expect(ret.isTimeFallbackToOutbound).toBe(true);
      expect(ret.isReturnCustom).toBe(false);
    });

    it("resolves custom return override settings when enabled", () => {
      const cfg = sanitizeCarpoolRouteConfig({
        departureLocation: "ホームG",
        gatherTimeText: "07:00 集合",
        outboundWaypoints: [{ id: "wp_1", name: "往路経由" }],
        hasReturnRouteOverride: true,
        returnDestination: "駅前解散",
        returnDepartureTimeText: "16:30 出発予定",
        returnWaypoints: [{ id: "rwp_1", name: "復路SA" }],
      });

      const ret = resolveActiveDirectionRoute({
        direction: "return",
        departureLocation: "ホームG",
        destination: "相手球場",
        gatherTime: "07:00 集合",
        routeConfig: cfg,
      });

      expect(ret).toEqual({
        direction: "return",
        originLabel: "相手球場",
        destinationLabel: "駅前解散",
        waypoints: [{ id: "rwp_1", name: "復路SA" }],
        timeLabel: "16:30 出発予定",
        isTimeFallbackToOutbound: false,
        routeMemo: "",
        isReturnCustom: true,
      });
    });
  });

  describe("buildGoogleMapsRouteUrl", () => {
    it("returns null when destination is blank", () => {
      expect(
        buildGoogleMapsRouteUrl({ origin: "東京駅", destination: "   " })
      ).toBeNull();
    });

    it("builds driving directions URL with origin, destination, and waypoints", () => {
      const urlStr = buildGoogleMapsRouteUrl({
        origin: " ホームG ",
        destination: " 県営球場 ",
        waypoints: ["コンビニA", "", "  IC入口 ", null],
      });
      expect(urlStr).not.toBeNull();
      const parsed = new URL(urlStr!);
      expect(parsed.origin + parsed.pathname).toBe(
        "https://www.google.com/maps/dir/"
      );
      expect(parsed.searchParams.get("api")).toBe("1");
      expect(parsed.searchParams.get("origin")).toBe("ホームG");
      expect(parsed.searchParams.get("destination")).toBe("県営球場");
      expect(parsed.searchParams.get("waypoints")).toBe("コンビニA|IC入口");
      expect(parsed.searchParams.get("travelmode")).toBe("driving");
    });

    it("omits origin when fromCurrentLocation is true", () => {
      const urlStr = buildGoogleMapsRouteUrl({
        origin: "ホームG",
        destination: "県営球場",
        fromCurrentLocation: true,
      });
      const parsed = new URL(urlStr!);
      expect(parsed.searchParams.get("origin")).toBeNull();
      expect(parsed.searchParams.get("destination")).toBe("県営球場");
    });
  });

  describe("formatCarpoolJstDateAndTime", () => {
    it("formats UTC timestamps in JST (UTC+9) including day rollover", () => {
      // 2026-04-04 16:30 UTC -> 2026-04-05 01:30 JST (Sunday)
      const res = formatCarpoolJstDateAndTime("2026-04-04T16:30:00Z");
      expect(res).toEqual({
        dateLabel: "2026年4月5日(日)",
        shortDateLabel: "4/5(日)",
        timeHHMM: "01:30",
        defaultGatherTimeLabel: "01:30 集合",
      });

      // 2026-05-02 22:05 UTC -> 2026-05-03 07:05 JST (Sunday)
      const dateInput = new Date("2026-05-02T22:05:00Z");
      expect(formatCarpoolJstDateAndTime(dateInput)).toEqual({
        dateLabel: "2026年5月3日(日)",
        shortDateLabel: "5/3(日)",
        timeHHMM: "07:05",
        defaultGatherTimeLabel: "07:05 集合",
      });

      expect(formatCarpoolJstDateAndTime(dateInput.getTime()).timeHHMM).toBe(
        "07:05"
      );
    });
  });
});
