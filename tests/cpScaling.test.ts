import { afterEach, describe, expect, it } from "vitest";

import {
  calculateBattleFormStats,
  calculateCP,
  calculatePvPStat,
  calculateStats,
  clearJudgeRankCacheForTests,
  formatStatsEntry,
  getJudgeRankCacheKeysForTests,
  parseStatsEntry,
  parseStatsList,
  renderJudgeHtml,
  renderPvpStatHtml,
  type BaseStats
} from "../src/lib/pogo/parity";
import { buildPokemonCatalog, normalizeMasterfile } from "../src/lib/pogo/pokedex";
import { buildPvpbpResult, type PvpbpInput } from "../src/lib/pogo/pvpbp";

const CHARIZARD = { attack: 223, defense: 173, stamina: 186 };
const MEGA_CHARIZARD_Y = { attack: 319, defense: 212, stamina: 186 };
const MINIOR_CORE = { attack: 218, defense: 131, stamina: 155 };
const MINIOR_METEOR = { attack: 116, defense: 194, stamina: 155 };
const AEGISLASH_SHIELD = { attack: 97, defense: 272, stamina: 155 };
const AEGISLASH_BLADE = { attack: 272, defense: 97, stamina: 155 };
const PVPSTAT_URL = new URL("https://rotomata.mygod.be/pvpstat");
const JUDGE_CAPS = { cpCaps: [500, 1500, 2500, 50000], lvCaps: [50, 51, 60], ivFloor: 0 };

afterEach(() => {
  clearJudgeRankCacheForTests();
});

function pvpbpResult(statsString: string) {
  const input: PvpbpInput = {
    stats: parseStatsEntry(statsString),
    statsString,
    cpCap: 1500,
    lvCap: 50,
    ivFloor: 0,
    suboptimal: true,
    minCp: 0,
    maxLevel: Infinity,
    minIv: 0,
    floorAtk: NaN,
    floorDef: NaN,
    floorSta: NaN
  };
  return buildPvpbpResult(input, PVPSTAT_URL);
}

function judgeText(statsList: string, ivs: [number, number, number], currentCp: number): string {
  const html = renderJudgeHtml(
    { ...JUDGE_CAPS, statsList: parseStatsList(statsList), ivAtk: ivs[0], ivDef: ivs[1], ivSta: ivs[2], currentCp },
    PVPSTAT_URL
  );
  return html.replace(/<[^>]+>/g, "\n").replace(/\n+/g, "\n").trim();
}

describe("stats entry tokens", () => {
  it("parses plain, Mega, and battle-only form tokens and formats them back", () => {
    expect(parseStatsEntry("223/173/186")).toEqual(CHARIZARD);
    expect(parseStatsEntry("M319/212/186")).toEqual({ ...MEGA_CHARIZARD_Y, mega: true });
    expect(parseStatsEntry(" m319/212/186")).toEqual({ ...MEGA_CHARIZARD_Y, mega: true });
    expect(parseStatsEntry("218/131/155>116/194/155")).toEqual({ ...MINIOR_METEOR, storedStats: MINIOR_CORE });
    for (const token of ["223/173/186", "M319/212/186", "218/131/155>116/194/155"]) {
      expect(formatStatsEntry(parseStatsEntry(token))).toBe(token);
    }
  });
});

describe("battle-only form scaling", () => {
  // Player readings collected in pvpoke/pvpoke#404 and jgmcelwain/go-iv#50.
  it.each<[string, BaseStats, BaseStats, [number, number, number], number, number, number, number]>([
    ["Minior 2/8/13 Lv25 in Great League", MINIOR_CORE, MINIOR_METEOR, [2, 8, 13], 25, 1500, 48, 1498],
    ["Minior 2/8/13 Lv25 in Ultra League", MINIOR_CORE, MINIOR_METEOR, [2, 8, 13], 25, 2500, 37.5, 1309],
    ["Minior 14/15/9 Lv34 in Ultra League", MINIOR_CORE, MINIOR_METEOR, [14, 15, 9], 34, 2500, 55, 1802],
    ["Minior 15/15/13 Lv50 stopping at the level 55 multiplier", MINIOR_CORE, MINIOR_METEOR, [15, 15, 13], 50, 2500, 55, 1837],
    ["Aegislash 15/15/15 Lv20 in Great League", AEGISLASH_SHIELD, AEGISLASH_BLADE, [15, 15, 15], 20, 1500, 11.5, 812],
    ["Aegislash 15/15/15 Lv20 in Ultra League", AEGISLASH_SHIELD, AEGISLASH_BLADE, [15, 15, 15], 20, 2500, 10.5, 742],
    ["Aegislash 15/15/15 Lv20 in Master League", AEGISLASH_SHIELD, AEGISLASH_BLADE, [15, 15, 15], 20, 10000, 20.5, 1448]
  ])("matches the %s reading", (_, stored, battle, [a, d, s], storedLevel, cap, battleLv, battleCp) => {
    const result = calculateBattleFormStats(stored, battle, a, d, s, storedLevel, cap);
    expect(result.battleLv).toBe(battleLv);
    expect(result.battleCp).toBe(battleCp);
    expect(result.lv).toBe(storedLevel);
    expect(result.cp).toBe(calculateCP(stored, a, d, s, storedLevel));
    expect(result.sta).toBe(calculateStats(stored, a, d, s, storedLevel).sta);
  });

  // In-game readings from jgmcelwain/go-iv#48: Core level, CP cap, Core CP, then Meteor CP in battle.
  it.each<[[number, number, number], number, number, number, number]>([
    [[2, 12, 14], 24.5, 1500, 1495, 1499],
    [[10, 6, 10], 24.5, 1500, 1498, 1493],
    [[8, 6, 5], 25, 1500, 1492, 1492],
    [[3, 14, 14], 24, 1500, 1481, 1492],
    [[7, 13, 13], 24, 1500, 1498, 1496],
    [[1, 3, 13], 25.5, 1500, 1495, 1494],
    // Cores showing exactly 1500 CP fight as Meteors over the cap, so cap levels use CP before flooring.
    [[12, 1, 7], 25, 1500, 1500, 1502],
    [[12, 14, 12], 23.5, 1500, 1500, 1508],
    [[7, 13, 13], 24, 10000, 1498, 1002],
    [[10, 6, 10], 24.5, 10000, 1498, 1021]
  ])("matches the go-iv#48 Minior %j Lv%s reading under %s CP", ([a, d, s], level, cap, coreCp, meteorCp) => {
    expect(calculateCP(MINIOR_CORE, a, d, s, level)).toBe(coreCp);
    expect(calculateBattleFormStats(MINIOR_CORE, MINIOR_METEOR, a, d, s, level, cap).battleCp).toBe(meteorCp);
  });

  it("keeps the Core's HP, as go-iv#48's 52 one-damage Tackles on a 104 HP 9/3/1 showed", () => {
    expect(calculateBattleFormStats(MINIOR_CORE, MINIOR_METEOR, 9, 3, 1, 25, 1500).sta).toBe(104);
  });

  // The one known miss in both pvpoke#404 and go-iv#50: the formula gives 1474.
  it.fails("matches the go-iv#48 Minior 9/3/1 Lv25 reading of 1492 CP", () => {
    expect(calculateBattleFormStats(MINIOR_CORE, MINIOR_METEOR, 9, 3, 1, 25, 1500).battleCp).toBe(1492);
  });

  it("matches the theoretical Little Cup row from pvpoke#404", () => {
    const result = calculateBattleFormStats(AEGISLASH_SHIELD, AEGISLASH_BLADE, 15, 15, 15, 11, 500);
    expect([result.battleLv, result.battleCp]).toEqual([7, 482]);
  });

  it("judges a battle-only form from its stored form's level", () => {
    const text = judgeText("218/131/155,218/131/155>116/194/155", [2, 8, 13], calculateCP(MINIOR_CORE, 2, 8, 13, 25));
    expect(text).toContain("218/131/155 @ 1499/1500CP Lv25 Rank+24/320");
    expect(text).toContain("218/131/155>116/194/155 @ 1499/1500CP Lv25 (battle Lv48 1498CP) Rank+32/374");
    expect(getJudgeRankCacheKeysForTests()).toContain("218/131/155>116/194/155|1500|50|0");
  });

  it("keeps capped leagues for battle-only forms even when the stored form never reaches the cap", () => {
    const text = judgeText("97/272/155,97/272/155>272/97/155", [0, 15, 15], 0);
    expect(text).not.toMatch(/^97\/272\/155 @ \d+\/2500CP/m);
    expect(text).toContain("97/272/155>272/97/155 @ 1530/2500CP Lv51/51 (battle Lv29 1942CP)");
  });

  it("links battle-only form results to a matching PvP stat breakdown", () => {
    const html = renderPvpStatHtml({
      stats: parseStatsEntry("218/131/155>116/194/155"),
      cpCap: 1500,
      lvCap: 50,
      ivFloor: 0,
      ivAtk: 2,
      ivDef: 8,
      ivSta: 13
    });
    expect(html.startsWith("<div>Lv25 CP1499 (battle Lv48 CP1498) Rank+32/374</div>")).toBe(true);
  });
});

describe("PvP filter table with scaled stats", () => {
  it("shows stored and battle level and CP for battle-only forms", () => {
    const row = pvpbpResult("218/131/155>116/194/155").rows.find((candidate) => candidate.iv === "2/8/13");
    expect(row).toMatchObject({
      level: "25→48",
      cp: "1499→1498",
      hp: String(calculateStats(MINIOR_CORE, 2, 8, 13, 25).sta),
      cp20: String(calculateCP(MINIOR_CORE, 2, 8, 13, 20)),
      cp25: "1499"
    });
    expect(new URL(row?.detailHref ?? "").searchParams.get("stats")).toBe("218/131/155>116/194/155");
  });

  it("ranks Megas exactly like their plain stats", () => {
    const mega = pvpbpResult("M319/212/186");
    const plain = pvpbpResult("319/212/186");
    const withoutLinks = (rows: typeof mega.rows) => rows.map(({ detailHref: _, ...row }) => row);
    expect(withoutLinks(mega.rows)).toEqual(withoutLinks(plain.rows));
    expect(new URL(mega.rows[0].detailHref).searchParams.get("stats")).toBe("M319/212/186");
  });
});

describe("Mega downscaling", () => {
  it("scales the report's Mega Charizard Y example down to the Great League cap", () => {
    expect(calculateCP(MEGA_CHARIZARD_Y, 15, 15, 15, 50)).toBe(5037);
    expect(calculatePvPStat(MEGA_CHARIZARD_Y, 15, 15, 15, 1500, 50)).toMatchObject({ lv: 11.5, cp: 1464 });
  });

  it("ranks a maxed Mega in capped leagues instead of calling it overleveled", () => {
    const currentCp = calculateCP(CHARIZARD, 1, 15, 15, 50);
    expect(judgeText("223/173/186,319/212/186", [1, 15, 15], currentCp)).toContain(
      "Wow what a trash Pokemon plz trade/transfer"
    );
    expect(judgeText("223/173/186,M319/212/186", [1, 15, 15], currentCp)).toContain(
      "M319/212/186 @ 2500/2500CP Lv20.5 (scaled from Lv50) Rank+1/178"
    );
    expect(getJudgeRankCacheKeysForTests()).toContain("319/212/186|2500|50|0");
  });

  it("still treats a Mega as overleveled when the level cap binds instead of the CP cap", () => {
    const text = judgeText("M319/212/186", [15, 15, 14], calculateCP(MEGA_CHARIZARD_Y, 15, 15, 14, 51));
    expect(text).not.toContain("Lv50/50");
    expect(text).toContain("M319/212/186 @ 5085/50000CP Lv51/51 Rank+1/1");
  });
});

describe("scaled stats in the Pokemon picker", () => {
  const masterfile = {
    pokemon: {
      "680": {
        name: "Doublade",
        pokedexId: 680,
        defaultFormId: 2638,
        stats: { attack: 188, defense: 206, stamina: 153 },
        forms: {
          "2638": { name: "Normal", form: 2638, evolutions: { "681": { pokemon: 681, form: 2639 } } }
        }
      },
      "681": {
        name: "Aegislash",
        pokedexId: 681,
        defaultFormId: 2639,
        stats: AEGISLASH_SHIELD,
        forms: {
          "2639": { name: "Shield", form: 2639 },
          "2640": { name: "Blade", form: 2640, stats: AEGISLASH_BLADE }
        }
      }
    },
    types: {},
    moves: {}
  };

  it("pairs battle-only forms with their stored form", () => {
    const catalog = buildPokemonCatalog(masterfile);
    expect(catalog.judgeEntries.map((entry) => [entry.value, entry.stats, entry.familyStats])).toEqual([
      ["#680: Doublade", "188/206/153", ["188/206/153", "97/272/155", "97/272/155>272/97/155"]],
      ["#681: Aegislash", "97/272/155", ["97/272/155", "97/272/155>272/97/155"]],
      ["#681: Aegislash (Blade)", "97/272/155>272/97/155", ["97/272/155>272/97/155", "97/272/155"]]
    ]);
    expect(normalizeMasterfile(masterfile).find((entry) => entry.name === "Aegislash (Blade)")?.token).toBe(
      "97/272/155>272/97/155"
    );
  });
});
