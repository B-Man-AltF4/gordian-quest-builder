# Gordian Quest Builder — Reference

Working notes for building a party / skill-grid / talent / gear (BiS) planner for **Gordian Quest**, with save + share.
Data was extracted on 2026-12-09. **The Android build (1.0.1) is the source of truth**; the PC build is used only to cross-check the extraction.
Paths are relative to this project folder unless absolute.

---

## 1. Goal & scope

A static web app (build and test locally first, then host on GitHub Pages) that lets a player:

1. Build a **party** of 1–4 heroes, each with a **specialization** (index 0–3).
2. Plan the **skill grid** like in game: 1 skill point per node, nodes unlock along a path from the start node, new 13-node blocks open at the game's spend thresholds.
3. Fill **talent sockets** (tier 1/2/3), gated by Str/Dex/Int requirements.
4. Build the **deck** from skills learned on the grid (ranks, mastery).
5. Equip **gear** per slot: base item + rarity + prefix/suffix affixes within real tier ranges + **sockets** (rune sockets by colour, skill sockets by type) + runes.
6. Show **derived stats** and **live card numbers** using the game's formulas (§7).
7. **Save** builds locally and **share** them via a URL that encodes the whole build.

No such tool exists (see §12).

---

## 2. Data sources

| Source | Location | Version | Code | Role |
|---|---|---|---|---|
| **Android XAPK** | `Gordian+Quest_1.0.1_APKPure.xapk` | 1.0.1 (versionCode 74), Unity 2022.3.62f2, IL2CPP metadata **v31** | native ARM64 `libil2cpp.so` + `global-metadata.dat` | **Source of truth** |
| PC (GOG via Lutris) | `~/Lutris/Gordian Quest/` | Jul 2023 build, Unity 2021.3.6f1 | Mono `Assembly-CSharp.dll` (readable C#) | Cross-check + readable logic reference |

The PC decompile is still the best place to *read* game logic, because the Android code is compiled to machine code. The Android extraction confirms that player-facing logic is the same (§10).

---

## 3. Pipeline (one command)

```bash
tools/run_pipeline.sh            # XAPK -> extract/android/* -> web/data/*.json   (~5.5 min, deterministic)
```

Steps:
1. Unzip the XAPK splits (`com.GordianGP.apk`, `base_assets.apk`, `config.arm64_v8a.apk`) into `extract/android/unpacked/`.
2. **Cpp2IL 2022.1.0-pre-release.21** (`tools/bin/Cpp2IL`, wrapper `tools/cpp2il_android.sh`):
   - `isil` output: used **only for method start addresses**. Its ARM64 bodies are misaligned by 0x4000 on this binary, so don't trust them.
   - `diffable-cs` output: field offsets, field types, enums and static field layouts.
   - (`dll_il_recovery` does not work for ARM64: bodies come out as `throw null`.)
3. `tools/extract_i2.py`: the I2Languages localization asset → `extract/android/strings_en.json` (12,773 terms; raw parse, because the typetree generator fails on this asset).
4. `tools/extract_android.py`: **emulates** the IL2CPP methods (below) → `extract/android/data/*_raw.json`.
5. `tools/build_data.py`: cleans and joins the raw data with the English text → **`web/data/*.json`** (what the app loads).

### The emulator (`tools/il2cpp_emu.py`, `il2cpp_meta.py`, `il2cpp_metadata.py`)
A small concrete/symbolic ARM64 interpreter (Capstone). For a method it tracks registers and object memory, follows branches, jump tables and linker veneers, and records:
- stores into `this` → fields (decoded by type/enum from diffable-cs),
- every call with its argument registers (e.g. `ResultValueEntity(type, value, eff, dmg)` then `valueDict.Add(key, obj)`),
- `RuntimeHelpers.InitializeArray` blobs, resolved through `.rela.dyn` → metadata-usage token → `fieldRefs` → `<PrivateImplementationDetails>` field default data,
- static fields: every `.cctor` is emulated once (cache: `extract/android/statics.pkl`), so constants such as `CardConstants.RangerStatusDmg = 3` resolve,
- SIMD lane maths (`dup`, `neg`, `shl`, `ushl`, `mla`, …) that the compiler uses for per-tier affix ranges.

What gets emulated: `Card_*.Init`, `Talent_*.Init`, `Item_*.Init(id, tier)` (+ rune `GQ_*` hooks), `ItemMod_*.Init(tier)` for tiers 1–5, `Unit_Hero*.Init / GetStartingStats(i) / GetStartingHeroCards(i)`, `UnitSkillsData.SetDefaultSkills`, and the static tables in `CardFactory.cctor`, `TalentFactory.cctor` and `CraftFactory.Init`.

Validation tools: `tools/extract_pc.py` (regex over PC C#), `tools/diff_cards.py`, `tools/diff_generic.py`.

### Folder map
```
tools/                    pipeline + emulator (Python venv in tools/.venv: UnityPy, TypeTreeGeneratorAPI, capstone, pyelftools)
tools/bin/Cpp2IL          Cpp2IL 2022.1.0-pre-release.21 (Linux)
extract/android/          unpacked/ (1.3 GB, deletable, re-created by the pipeline), isil/, cs/, data/*_raw.json, strings_en.json
extract/pc-decompiled/    ILSpy C# of PC Assembly-CSharp.dll (readable logic reference)
extract/pc/               PC strings + PC raw data (for diffs)
web/data/                 FINAL builder data (see §4)
~/.dotnet                 .NET 8 SDK + ilspycmd (only needed to re-decompile PC)
```
`Cpp2IL-2022.0.7-Linux` in the project root is unused: it only supports metadata v24–29 and can be deleted.

---

## 4. Builder data files (`web/data/`)

| File | Contents |
|---|---|
| `heroes.json` | 10 heroes: class, name, desc, base stats (HP/AP/Init/Str/Dex/Int), preferred row, 3 schools, 4 specializations (`stats`, 12-card starting `deck`, `focus` school), camp talents |
| `schools.json` | 30 schools: name, desc, path name, card pools per tier (`tiers`), `rankable` and `codex` subsets |
| `cards.json` | 857 player cards (school pools ∪ starting decks ∪ item cards ∪ synergy cards): name, desc (`#D1#`/`#E1#` placeholders), masteredDesc, tier, school, stat, cardType, AP/SP costs, mastered AP, expendable flags, `values` / `masteredValues` (`{type, value, eff, dmg, status}`), tags, hoverTerms, modifiers, requiredHero1/2 + synergyRank (duo cards), maxRank, rankable |
| `keywords.json` | hover terms and modifiers → name + description (`UI/<id>`, `UI/<id>_desc`) |
| `talents.json` | 160 talents: name, desc, `tiers` (which tier lists it appears in; Tier1 has duplicates = weighting), type (Normal/Camp/Battle/…), `req` {str/dex/int}, owning hero for camp talents |
| `items.json` | 436 equippable items: name, flavor, type, legal `slots`, rarity, `req`, `cards` granted, `innateMods` (legendaries; with min/max overrides), two-handed flag |
| `affixes.json` | 530 affixes: text (`{0}` = rolled value), affix name, Prefix/Suffix, maxTiers, per-tier `{min,max}`; plus `pools`: weighted affix pools per item class (HeadgearPrefixes, Melee2HSuffixes, …, AugmentMods, TalismanModPool1–3) |
| `sockets.json` | socket rules by item type, colours, socket types, 55 runes (name, desc, `actualEffects` where the code differs from the text) |
| `grid.json` | grid rules (§6) incl. block shape, links, starting block, per-block special pools, filler pool, node values, node text |

Text placeholders: `#D1#`, `#E1#` … refer to keys in `values` and are computed with §7. `*Word*` marks a keyword (look it up in `keywords.json`). `<sprite name="Fire">` marks an inline icon.

---

## 5. Heroes (Android)

| Hero | Class | HP | Init | Row | Schools (tree 0 / 1 / 2) |
|---|---|---|---|---|---|
| HeroSwordhand | Swordhand | 24 | 12 | Front | Swordsmanship / Warrior / Leadership |
| HeroCleric | Cleric (Catherin) | 22 | 10 | Front | Divine / HolyWarrior / SpiritHealer |
| HeroRanger | Ranger | 17 | 13 | Mid | Sharpshooter / Trapper / Sentry |
| HeroScoundrel | Scoundrel | 19 | 13 | Mid | Assassin / Sabotage / Subterfuge |
| HeroSpellbinder | Spellbinder | 16 | 10 | Mid | Evocation / Force / Conjuration |
| HeroDruid | Druid (Ida) | 21 | 12 | Mid | Primal / Elemental / AnimalKinship |
| HeroBard | Bard (Naran) | 16 | 13 | Mid | Mettle / Tempo / Glamor |
| HeroWarlock | Warlock | 18 | 10 | Mid | BloodMagic / Malediction / Reaping |
| HeroGolemancer | Golemancer (Jendaya) | 12 | 13 | Mid | Geomancy / CommandRocky / Synthesis |
| HeroMonk | Monk (Stroud) | 19 | 14 | Front | PathOfTheBody / PathOfTheMind / PathOfTheSpirit |

AP = 3 for all. Each specialization sets the **starting Str/Dex/Int** (`GetStartingStats(i)`, e.g. Swordhand 13/13/9, 12/14/9, 14/12/9, 10/11/14) and a starting deck. Spec 0 is balanced; specs 1/2/3 focus tree 0/1/2, which also skews the starting block's school distribution. **Confirmed:** a new hero uses the spec stats (`HeroRenownData.ApplyStatBonuses`); the `baseStrength…` values in `Init` are overwritten. Base initiative = class initiative + Dex mod of the starting stats. Spec display name = class name for spec 0, otherwise `Skills/<focus school>_path` (e.g. Cleric spec 2 = "Enforcer").

Leveling: max level 100. Each level gives **+1 skill point** and **+1 max HP**. Talent points at levels 3, 6, …, 30 (legacy).

---

## 6. Skill grid rules (verified identical on Android)

**Block** = 13 nodes in a diamond, centre = 6:
```
            0
        1   2   3
    4   5   6   7   8
        9  10  11
           12
```
In-block links: 0–2, 1–2, 1–5, 2–3, 2–6, 3–7, 4–5, 5–6, 5–9, 6–7, 6–10, 7–8, 7–11, 9–10, 10–11, 10–12.
Blocks attach **diagonally**. Cross links (old→new): top-right 0→4, 3→9, 8→12; bottom-right 8→0, 11→1, 12→4; bottom-left 4→0, 9→3, 12→8; top-left 0→8, 1→11, 4→12.

- Start node = block 0, node 6. A node can be unlocked if every node on the shortest path from the start node is unlocked (or the block's centre is `Core_FreeConnect`).
- **1 skill point per node.** A **new block** is granted when spent points reach **4, 8, 12, 17, 22, 27, 33, 39, 45, 53, 61, 70, 79, 89, 99**, then every 10. The player picks 1 of 3 rolled blocks (one per tree) and places it.
- **Starting block:** corners 0/4/8/12 = TalentTier1, IncreaseSkillRank, IncreaseSkillRank, HP (fixed order); inner 2/5/7/10 = AddStatPoint, AddStatPoint, HP, Initiative (fixed order); edges 1/3/9/11 = {RandomSkillFromAllSchools ×2, HP, Initiative} shuffled.
- **Rolled block N:** a guaranteed special pool (`grid.json → specialPools`), filled to 13 from the filler pool (IncreaseSkillRank ×5, RandomSkillFromAllSchools ×2, HP, Initiative, AddStatPoint ×2, RareSkill), then shuffled. Rare/Common skill nodes get a school (4 per tree); Epic nodes get an innate school weighted by spec.
- Node values: HP **+5**, Initiative **+3**, AP **+1**, stat point +1 / +2.
- Node effects: RefineSkill = +2 respec points; ReducedMinimumDeckSize = min deck −1; CloneSkill = min deck +1; AssimilateSkill = consume a skill → Str +2 HP × rank, Dex +3 Init × rank, Int +5% max SP × rank, otherwise +0.1 SP at battle start.

**Randomness (verified on Android, 2026-12-09):** `RandomExtensions` wraps an unseeded `new System.Random()` (PvP battles excepted); `RollSkillBlock` calls the `Shuffle<SkillNodeType/CardSchool>` instantiation (`0x27ddb18`, which calls `RandomExtensions.Range`) 3× and `CreateStartingBlock` 2×, the same as the PC code. Blocks still *look* alike because (a) 9 of the 13 starting-block nodes have fixed positions, (b) every block number has a fixed guaranteed node set plus a filler pool that is mostly Increase Skill Rank, and (c) the 3 offers are rolled once when the upgrade is earned and stored in the save (`storedBlocks`), so they stay the same until one is placed or rerolled.

**Builder implication:** grids are random in game. The planner should let the user choose each block's nodes from that block's legal pool (strict mode), with an optional free mode.

---

## 7. Stats & card math (implemented in `web/js/stats.js`, `web/js/cards.js`)

- **Derived stats** (`UnitStatsData.CalculateDerivedStats`): `maxHp = trunc((baseHp + (level−1) + hpFromStatIncrease + hpFromItems) × hpMult/100) + StrMod`; `maxAp = baseAp + apFromStatIncrease + apFromItems`; `maxSp = 3 + maxSPFromItems + maxSPFromStatIncrease`; initiative shown = baseInitiative (class + starting DexMod) + DexMod + initiativeFromStatIncrease + initiativeFromItems; hand 5 (+items), summons 2 (+addedMaxSummonLimit), fury/agility/channel charges 3 (+items); fire/cold/lightning resist = items + IntMod/2; min deck 12 (Golemancer 20) ± grid nodes. Talents whose stat requirements are unmet are removed (`CheckTalentPrerequisites`).
- **Affix / talent / rune stat effects** were extracted by emulating `GQ_PrecalculateStats` / `GQ_PostcalculateStats` / `GQ_ApplyRuneEffectToPrecalculateStats` on Android against a zeroed stats object (`extract_android.py stateffects`): affixes as `perValue × value + flat`, talents as flat deltas, runes per socket colour. 89 affixes have stat effects; `ItemMod_Talent_*` affixes grant a talent.

- **Stat modifier:** `mod = floor((stat − 10) / 2)` if stat ≥ 10, else `floor((stat − 11) / 2)`. Android `CalculateMod` uses the same constants.
- **Card rank:** `rank = min(level, maxRank) + bonus ranks (items/runes/talisman)`. `maxRank` = 4, or 1 for `stat == Universal`. Power runes allow rank 4/5/6.
- **Rank multiplier** (`SkillEntity.GetBaseValueForId`, PC L1418–1560; Android constants match: 0.33, 0.5, 0.2, 3.0, 0.25):
  - `step1 = 0.33`, `step2 = 0.5`. Overrides for step1: ScaledStatusValue on a card with scalable base value → 0.2; FlatTurns → 1 (or 0 if scalable); IncrementalRank/IncrementalCardDraw → 1; FlatTurnsIncrementWhenMastered → 0; TurnsReducable → −1 (or −0.5); Turns/ChannelCharge/NumberOfTargets Incrementable → 1 (or 0.5).
  - `bonus = rank ≤ 4 ? (rank − 1) × step1 : (rank − 4) × step2 + 3 × step1`; `+0.25` when `rank > 1 && rank ≥ maxRank`.
  - D1–D3 ScaledDamage: `ceil(base × (1 + bonus + addedValueEffectiveness))`. E-values: Scaled* / EffectPercent use the same multiplier; other EffectTypeInfo rules are in the function. Port it verbatim.
- **Stat scaling** (`GetScaledValue`): `value + floor(mod(card.stat) × (eff + addedStatEff + (multipliedStatEff − 1)))`, then `ceil(× resultMultiplier)`. `Versatile` or `White` cards use the highest mod. Applies to Scaled Damage/Guard/Heal/StatusValue/Burn/Chill/Poison/Shock/Bleed.
- **Costs:** a card has `baseAPCost` (default 0) and/or `baseSPCost`. Openers usually cost 0 AP + 1 SP (e.g. Keen Strike).

---

## 8. Talents

`req` thresholds used: 10, 12, 14, 16, 19, 21, 22, 25. Tier lists: 39 / 24 / 21 entries (Tier1 has duplicates, i.e. it's weighted). Stat talents are easy to model (e.g. Raw Strength: req Str 10, +4 Str); effects are code, so other talents show text only. Each hero has 3 camp talents.

---

## 9. Items, affixes, sockets, runes

- **Slots:** Headgear, BodyArmor, Gloves, Boots, MainHand, Offhand, Amulet, Ring1, Ring2, Belt, Talisman (+2 consumables).
- **Rarity:** Common, Magic (1 affix: prefix or suffix), Rare (1 prefix + 1 suffix), Legendary (fixed `innateMods`). Augment adds a prefix or positive mod (30%) and maybe a negative mod (50%). Max 6 mods.
- **Affix values:** pick a tier 1…`maxTiers`, roll in `[min, max]`. Pools by item class are weighted (`affixes.json → pools`). `ReducedStatRequirements` lowers item requirements.
- **Sockets:** body armour 2–3, head/boots/gloves 2, jewellery/focus/combat gear 1, one-handed weapons/shields 2, two-handed 2–3. Max 3. Skill sockets (≥1 with 70% chance; never forced on legendaries) take a card of the socket type (Melee/Ranged/Defense/Move/Spell/Any). Rune sockets are Red/Green/Blue (⅓ each) or White (rare).
- **Runes (55):** stat runes (+1/+2/+3), Speed, Life, Resistance (resist type depends on socket colour), Power (+rank, cap 4/5/6), Conviction/Grace/Judgement (convert stat, +0/10/25% scaling), on-use runes (Blade, Guard, Might, Stealth, Spirit, Sustain), modifier runes (Focus, Memory, Potency, Purity, Recall, Gambit, Mirror, Void, Efficacy).
- **Rune ↔ socket colour** (`RuneSelectionDock`): Strength runes fit Red/White sockets, Dexterity runes Green/White, Intelligence runes Blue/White, universal runes any. Runes with `runeRequiresAttachedCard` need an item that grants a card. Rune type/tier come from `ItemEntity.GetRuneType` (emulated on Android): 15 red, 17 green, 13 blue, 10 universal; tiers Lesser/Greater/Grand.
- **Talent sockets:** a tier-N socket accepts talents of tier ≤ N (`TalentTreeView`).
- **Game text that is wrong** (code values are in `sockets.json → actualEffects`): Lesser Blade Rune says 3 Critical, actually **7**; Greater Blade Rune says 7, actually **9**; Stealth Rune says 1 Stealth, actually **2**.

---

## 10. Verification: Android vs PC

| Domain | Android records | Identical to PC | Remaining differences |
|---|---|---|---|
| Cards | 1,573 | **1,548** | named constants on PC (same values), Werewolf enemy cards reworked on Android, a few AI-only fields |
| Talents | 160 | **160** | — |
| Items | 529 | **495** | rune hover-term arrays (unused), random Talisman mods, 1–2 legendaries with an extra innate mod on Android |
| Affixes | 530 | **436** (+ remaining are PC-parser artefacts; tier ranges checked by hand) | — |
| Heroes / specs / decks / schools | 10 | ✓ | — |
| Grid thresholds, block pools, filler pool | — | ✓ identical | — |
| Rank/stat formula constants | — | ✓ | — |

Content removed on Android: the Werewolf encounter (enemy cards and units, items Eyes/Fangs of Bloodlust). Text: 96 strings changed, mostly line endings (`extract/strings_diff_pc_vs_android.json`).

---

## 11. The website (`web/`)

Run locally: `python3 tools/serve.py` (from the project folder; it sends no-cache headers so the browser never mixes old and new JS files), then open http://127.0.0.1:8765. It needs to be served over HTTP; opening `index.html` as a file won't work.

| Screen | What it does |
|---|---|
| Party | 3 slots: recruit a hero, pick a specialization (with its starting stats), set the level (1–100). Shows Str/Dex/Int, HP, AP, SP and Initiative live. |
| Hero → Equipment | Laid out like the game's equipment page: crest + name (spec) + stats header, party portraits with HP badges, slot columns around the hero, bottom stats panel (HP/AP/SP/Initiative, hand draw, retained, summons, min deck, charges, resists). Click a slot to open the item editor: search or filter items, pick item tier I–V, rarity (Common/Magic/Rare, Augmented), affixes from the real weighted pools with value sliders, legendary innate values, socket count and type/colour, and runes (colour rules enforced). The hover tooltip mirrors the in-game item tooltip, including the granted card with the hero's stat scaling. |
| Hero → Skill Grid | The game's grid: 13-node diamond blocks, unlock along paths (1 point per node, points = level − 1 + bonus), blocks earned at 4/8/12/17/…, pick one of 3 rolled offers (rerollable) and place it on a free diagonal. Stat, talent, skill and assimilate nodes ask for a choice. Refund a node if nothing depends on it. "Edit layout" changes node types so you can copy your real in-game grid. |
| Hero → Talents | All talent sockets (tier, locked/empty/filled), item-granted talents, camp talents and a browser of all talents. Inactive talents are faded. |
| Summary | Side-by-side table of all party stats, plus each hero's talents, equipment (with tooltips), learned skills and warnings (unmet item/talent requirements). |
| Save / Load / Share | Save keeps parties in browser storage (several named parties). Share produces a link with the whole party compressed into the URL (deflate + base64url, ~500–2000 characters). |

Files: `index.html`, `css/app.css`, `js/app.js` (routing, save/share), `js/model.js` (party/grid/gear model, game rules), `js/stats.js`, `js/cards.js`, `js/views/{party,hero,gear,grid,talents,summary}.js`, `data/*.json` (from the pipeline), `assets/` (game art from `tools/extract_art.py`; **local use only**, since the art belongs to Mixed Realms, so get permission before publishing it).

Testing: `tools/browse.mjs` drives Playwright's headless Chromium over the DevTools protocol (no npm install needed) for scripted clicks and screenshots.

### Talent tree
`tools/extract_talent_tree.py` reads the in-game TalentTreeView prefab (Android `level1`, `#StrGrid/#DexGrid/#IntGrid` TalentNodes; the talent id is at raw offset 112, and GameObject names are unreliable copy-pastes) into `web/data/talenttree.json`: 83 talents in 8 rows (10/12/14/hybrid = tier I, 16/19 = tier II, 21/25 = tier III). The Talents tab and the socket picker render this exactly like the game. Talents can be marked as planned (★); community builds fill the plan.

### Export / import
Export gives a `GQB1:<code>` string (the same compressed format as share links) or a `.gqbuild.json` download. Import is **paste only** (no file upload, by request): it accepts a code, a share link or pasted JSON, then validates and sanitizes before loading.

### Community builds and voting
- **2026-12-09: curated builds are off the site.** The Community page now shows only player-published parties, mostly imported from real saves, which carry full grids, gear and decks. `tools/build_community.py` writes an empty `community.json` (tag values only) by default. Run `build_community.py --with-curated` to bring the guide builds/teams back; the page shows the Teams / Hero builds tabs again automatically.
- Curated content (kept, not published): `tools/community_sources.json` (paraphrased summaries with author, title, link and date) → `tools/build_community.py` (matches every talent/card/item/rune name to game ids, derives the specialization from the build's schools, reports misses) → `web/data/community.json`. Currently 20 hero builds (2 per hero) and 5 teams from the Build Examples guide (sandman25dcsss), Jendaya guide (Cadaver), Naran guide (Sh1nes), Ida guide (B4D41M), Pocket Gamer builds and teams articles, and a Steam forum thread. Reddit blocks automated access (HTTP 403), so no Reddit content was collected. Add more by editing the sources file and rerunning the script.
- Votes and player-published builds go through `web/js/community-backend.js`:
  - **Local mode** (default): stored in the visitor's browser only. The page shows a banner.
  - **Shared mode**: create a free Supabase project, run `web/supabase/schema.sql`, enable *Authentication → Providers → Anonymous sign-ins*, then put the project URL and anon key in `web/config.js`. Every browser gets an anonymous user, row-level security allows one vote per build per user, and players can publish or delete their own parties. The anon key is meant to be public, and the policies in the schema are what protect the data.

### Rules confirmed during review (2026-12-09)
- **Card art** (`SkillCard.LoadCardArt`): art named after the card id, else the school's generic `_<School>` sprite (Enemy/Ally cards use `_Enemy`). 41 player cards have no own art in either build and 5 differ only in letter case (`UpShot`); `cards.json → art` holds the resolved name.
- **Equip slots** (`ItemEntity.BelongsInSlot` + `FitsInOffhand`): weapons go in the main hand, and one-handed weapons (incl. wands, one-handed spears) also fit the off-hand; off-hand items are OffhandItem/ArcaneFocus/Shield/CombatGear/SpecialTools/Quiver; **Curios go in ring slots**; two-handed weapons block the off-hand.
- Talent prerequisites are re-checked until stable (dropping one talent can disable another).
- Imports, share links and community parties are validated and sanitized (unknown items, affixes, runes, talents and cards are dropped; numbers clamped).
- Card text `$CardId$` references render as card names.

### Skill-node card pools (verified on Android, 2026-12-09)
From `SkillGridView.ButtonEvent_Unlock` → `DeckPicker` → `DeckVisual` → `SelectorModal.DrawFromSchool`. Pools come from `CardFactory.<School>Tier1/2/3` (`GetList(tier, includeLower)`); the game shuffles the pool and offers the first N cards.

| Node | Pool | Offered (Android 1.0.1) | PC 2023 build |
|---|---|---|---|
| Learn Skill (`RandomSkillFromAllSchools`) | choose 1 of the hero's 3 school decks → that school's tier I + II | 3 | 3 |
| School skill (`RandomSkillFromSchool`) | that school, tiers I + II + III | 3 | 5 |
| Rare Skill (`RareSkill`) | that school, tier II only | 3 | 4 |
| Epic Skill (`EpicSkill`) | that school, tier III only | 3 | 3 |

The builder's picker follows this: a deck choice for Learn Skill, the pool grouped by tier (bronze/silver/gold), and a "Draw 3 like the game" button.

### Build tags
Curated builds and teams carry `tags: {complexity, modes[], difficulty[], estimated}`. Complexity is Beginner/Intermediate/Advanced. Modes: Campaign, Adventure Mode, Realm: Quick Run, Realm: Endless Run, Realm: Daily Challenge, Realm: Nightmare, Realm: Solo, PvP. Difficulty: Easy/Normal/Hard/Nightmare/Torment (the game's `Difficulty` enum). The whitelist lives in `community-backend.js → TAG_VALUES`; anything else is dropped. `estimated: true` means the source did not say, and the UI labels these tags "estimated". Players choose tags when publishing; the Supabase `builds` table has a `tags jsonb` column (the schema file adds it to existing tables too).

### Game save import (`web/js/saveimport.js`, `web/js/views/saves.js`, page `#/saves`)
The save is **read in the browser and never uploaded or stored**. Only the converted party (and progress tags) is kept, and only when the player opens it in the builder or publishes it.

**Where saves live** (5 slots, N = 0–4):
- Windows (Steam/GOG): `%USERPROFILE%\AppData\LocalLow\MixedRealms\GordianQuest\Saves\Default`
- Linux/Steam Deck (Proton): `…/compatdata/981430/pfx/drive_c/users/steamuser/AppData/LocalLow/MixedRealms/GordianQuest/Saves/Default` (umu/GOG prefixes have the same path under their own `pfx`)
- Android: `Android/data/com.GordianGP/files/Saves/Default` (copy to a PC over USB first)
- Files: `Profile000N.autosave` (meta-progress: renown, hero specs, discovered cards/items, cleared acts), `Campaign000N.autosave` (current campaign run), `Realm000N.autosave` (current Realm run).

**Format**: plain Newtonsoft JSON with `$id`/`$ref` references, enums written as ints, default values omitted. Android's `EncryptUtil` only encrypts achievements and purchases, so Android and PC saves are the same format, and their enums are identical.

**Validation**: each file must be ≤ 40 MB, parse as JSON, and contain the expected root fields (hero list, grid blocks, ids that exist in `data/`). Slots with problems are shown with the reason. A slot with a partly unknown hero still imports what is valid, and unknown ids are dropped by `sanitizeParty`.

**Conversion** (verified against the author's Act III save, where builder stats match the game exactly, e.g. Cleric Str 11 / Dex 11 / Int 31, HP 57, AP 4, SP 3, Init 23):
- Grid blocks: placement from `gridX`/`gridY` relative to the start block; nodes from `nodeType`/`index`/`isUnlocked`. Talent sockets use `socketedTalent`; stat nodes use `value` 0/1/2 → Str/Dex/Int.
- Items: innate affixes are matched by position to `innateMods`; Augment affixes mark the item augmented; sockets carry type, colour and `insertedRune`.
- Spec: from the profile's `heroRenown`. Bonus SP = spent + unspent − (level − 1). Deck: `{id, rank, mastered}` (shown on the Summary).

**Progress tags** (`progressTags`): where the run is (`TroubleInWestmire` = Act I, `TheLoneAndLevelSands` = Act II, `IntoTheMawOfMadness` = Act III, `AKingdomAdrift` = Act IV, Adventure Mode, Realm Mode with `RealmModeVariant` Endless/Quick/Daily), difficulty, hardcore, hours and battles this run, acts cleared, renown, and cards/items discovered.

**Completion %** is an estimate: Steam/Play achievements are not stored in the save, so it is 50 % acts cleared + 25 % codex cards discovered + 25 % items discovered. The UI labels it "~N % complete" with a tooltip explaining this.

**Specialization**: the run file has no spec field, but `stats.baseStrength/Dexterity/Intelligence` = spec stats + grid stat nodes, so the spec is recovered from the stats. The Profile's `specializationIndex` is only the hero's *current* spec (a Realm run keeps the spec it started with), so the run's stats win when they disagree. Without a Profile file the stat match is used and the UI says "(from stats)" (or "spec unsure" if it is ambiguous).

**File names**: browser downloads add ` (1)`. `Campaign0000 (1).autosave` and `… copy` names are accepted.

**Accuracy check (2026-12-09)**: 4 real saves (the author's Act III run, plus 3 shared on Reddit: Act IV Normal Lv 44–52, Adventure Mode Lv 53–61, and a Torment profile with all acts cleared). The builder's max HP, AP, max SP, hand size and minimum deck size were compared with the game's saved values for all 35 levelled heroes. Every build-related value matches. The only differences are run **artifacts** (`strFromArtifacts`, `dexFromArtifacts`, `intFromArtifacts`, `initiativeFromArtifacts`): party-wide relics from the current run, which are not part of a build and are left out on purpose. This check found that "+1 Str/Dex/Int per X cards in deck" affixes (Ancestral Guard, Mangler, …) were missing. They now use the save's deck size, or for hand-made builds an estimate (starting deck + skills learned on the grid), shown in the item tooltip.

Earlier, no public Gordian Quest save files were found online (checked Steam guides and forums; Reddit blocks automated access). The only test save is the author's (`samples/user-act3/`). Long-play saves (Act IV, Realm endless, hundreds of hours) are still needed to test the late-game paths.

### Notes, team plan, "as played vs improved" (2026-12-09)
- `party.teamNote`: how the team works together (Party page). `hero.notes`: how to pilot that hero (hero **Notes** tab). Plain text, max 3000 characters each, rendered with `views/notesfmt.js` (paragraphs and `- ` bullets, never as HTML).
- `hero.asPlayed`: a frozen copy of the build. It is set automatically for every hero imported from a save, or by "Mark this as my played build" for hand-made ones. Edit the hero freely: `compare.js → heroDiff` lists gear, talent, skill, grid-stat, level and spec changes plus the stat differences. The Notes tab offers Revert to played and Set current as played. Heroes with changes get an "Improved · N changes" chip.
- `packParty()` (used by Share, Export and Publish) drops `asPlayed` when it is identical to the build (sorted-key comparison), so unchanged heroes cost nothing extra.
- Community cards show the team plan and an expandable "pilot notes / improvements" section. Authors can **Edit** their own post: it opens in the builder with `publishedId`, and Publish then offers **Update** (keeps votes and link) or Publish as new. Supabase: `grant update (title, author, description, heroes, data, tags)` with a own-row policy and the `builds_edit_guard` trigger (owner/id/created_at fixed, `updated_at` stamped, 5 s between edits).

### Deck tab and ownership (2026-12-09)
- **Deck tab** (`views/deck.js`): `deckOf(hero)` (in `stats.js`) is the hero's own deck (`hero.deck`, from a save or edited) or the automatic deck: the specialization's starting deck plus the skills learned on the grid. The tab shows cards with the hero's stat bonuses applied, cost/type/school counts, grid budgets (rank-up and mastery nodes; shown in red only for decks built in the builder, since saves also get ranks from runes, events and items), sorting, card/list views, rank −/+, master, remove, and "Add card" from the hero's three schools. Cards granted by equipped items are listed separately. Deck edits count as improvements (`compare.js`), and "Restore played deck" / "Reset to automatic" undo them.
- **Ownership**: on Supabase each browser has an anonymous identity, and RLS lets only that identity update or delete its builds. The identity is replaced only when the auth server rejects it (HTTP 400/401/403), never on a network error. If a player clears their browser data, their builds stay up permanently. Delete asks for confirmation, reports when the build is not yours, and the `builds_cleanup_votes` trigger removes the build's votes.

### Deck vs sideboard, item cards, synergy; Save/Undo (2026-12-09)
- **Sideboard**: each card in a save's `innateDeck` with `disabledFromDeck: true` is on the sideboard (greyed out in the game's Edit deck). It is imported as `{off: true}`. Checked against the author's in-game Edit deck screenshot (Alphonse: deck size 11, minimum 11, 6 on the sideboard).
- **Deck size** (as the game shows it) = own cards not on the sideboard + item cards in the deck. Synergy cards (`unit.synergy.skill1..3`, e.g. `Synergy_Shift`, imported as `hero.synergy`) are in play but not counted.
- **Item cards**: an equipped item adds its card only if it has **no skill socket**. Across 101 equipped items in 5 saves, no item with a skill socket ever had its card played. Power runes in the item's sockets rank the card up. Item cards can be moved to the sideboard (`hero.itemOff`, a list of slots).
- **Minimum innate deck size** = 12 (Jendaya 20) + Clone nodes − Reduce Minimum Deck Size nodes. No item or affix changes it, and it matched the game's saved value for all 35 levelled heroes.
- "+1 stat per X cards in deck" counts **every** owned card, sideboard included (s2 Warlock: 11 owned / 6 active, and the game applied the +1 from X = 9).
- **Save / Undo**:
  - Save and Undo appear in the top bar and the Party header. They are greyed out when there's nothing to save or undo, and a status reads "Unsaved changes" / "Saved ✓".
  - Unsaved changes are detected by comparing (sorted keys) with the copy saved in this browser.
  - Undo keeps 60 steps; typing within 1.2 s counts as one step; Ctrl+Z works outside text fields.
  - Undo keeps the party's link to its saved copy and community post (`uid`, `publishedId`, …) unless it goes back past loading a different party.
  - A party linked to your own community post (via Edit, Publish from the builder, or "Open it in the builder" after publishing from a save) shows **Save & update post**, which also updates the post (votes kept). The Community list reloads after any of your own writes (`API.lastWrite`).

### Card mastery and ranks (2026-12-10)
- **How the game does it**:
  - A Skill Mastery node lets you master one card. `CardMasteringView.GetMasteryList(card)` builds a list of upgrades from the card's properties, and the game offers the **first two**.
  - The save stores the pick as `masteryIndex` (0 is omitted) and appends the chosen `SkillModifierId` to the card's `modifiers`. That list also holds the card's own modifiers (e.g. Noxious Bomb is natively Potent).
  - `mastered` holds the rank at the time of mastering.
  - SkillModifierId numbering is identical on PC and Android (77 values; e.g. 1 = ValueBoost "Power", 4 = Potent, 40 = Retain, 46 = IncreaseHits "Additional hit").
- **Data** (`tools/extract_mastery.py` → `web/data/mastery.json`, pipeline step 7):
  - `tools/mastery/Mastery.cs` is compiled against the PC `Assembly-CSharp.dll` and run with the system Mono runtime, using only the game's own DLLs, not its Windows mscorlib. It calls the game's `CardFactory.Create` and `GetMasteryList` for all 857 player cards.
  - Names and descriptions come from the Android strings `UI/Mastery_<id>` / `_desc`.
  - **Verified on 5 real saves: 117 of 117 mastered cards picked exactly the option at their `masteryIndex`.**
- **Values**:
  - `cards.js → MOD_EFFECTS` ports `SkillEntity.ApplyModifier`: base value % (`addedValueEffectiveness`), stat scaling (`addedStatEffectiveness`), +hits / +draw / +duration / +targets, and AP/SP cost changes.
  - It is applied to the mastery pick and to extra modifiers. Native modifiers are assumed to be already in the extracted base values.
  - Example: Venomous Edge with Power becomes 17 damage / 14 Poison; with Additional hit it becomes "3 times".
- **Deck entry**: `{id, rank, mastered, mi?: 0|1, x?: [extra modifiers]}`. `mi` picks the option and `x` holds modifiers beyond native and mastery (e.g. from Refine or events).
- **UI**:
  - Cards show ✦ before the name when mastered, gold rank diamonds on the art, and modifier lines under the text ("Potent.", "✦ Power: …").
  - Deck tab controls per card: clickable rank pips (n/max), a **✦ Master…** / **✦ <pick> ▾** button that opens a picker with Now → Option 1 / Option 2 previews (with the real numbers), Unmaster, then To sideboard / Remove.
  - The Notes comparison lists mastery and rank changes per card.

### UI conventions (polish pass, 2026-12-10)
- **App shell**:
  - One-row top bar: brand, page tabs (hero tabs show portraits; the row scrolls, never wraps), and Undo · Save · Share · **☰ Party** menu. The menu holds New party, Saved parties, Import code, Export code and Import game save (`dom.js → menuButton`).
  - Under 1180 px the buttons are icon-only; under 760 px the tabs get their own swipeable row.
  - No page scrolls sideways at 420 px; checked on every page.
- **Buttons**:
  - Gold = the one primary action in an area (Save turns gold only when there are unsaved changes, then reads "Saved ✓" greyed out).
  - Plain = secondary; red outline = destructive.
  - Rarely used actions go in "⋯" menus (party card: Move to bench, Remove).
- **Shortcuts**: Ctrl+S save, Ctrl+Z undo (outside text fields), Esc closes the top-most dialog only. Dialogs focus their first field and give focus back when closed; keyboard focus shows a gold outline (`:focus-visible`).
- **Party page**:
  - Header: Undo · name · Save, plus a status and a summary line.
  - An empty party shows "Get started" (import save / build from scratch / community).
  - Hero cards end in five page tabs (Equipment, Skill Grid, Talents, Deck, Notes).
- **Equipment**:
  - Every slot has a caption: the item name in its rarity colour, or the slot name.
  - Empty slots show "+". Consumable slots and the unused Talisman slot are dimmed and explain why; no item in the data fits Talisman, and curios use the ring slots.
  - Sockets have their own tooltips.
- **Skill grid**: a collapsible **Node guide** in the side panel (each node type with its in-game icon and the game's description, plus how the grid works). "Bonus skill points" has an explanation.
- **Import save**: three numbered steps (find folder with Copy buttons → choose → pick heroes) and a privacy callout.
- **Community**: the "offline community" note is in plain language; developer setup hints appear only on localhost.
- **Footer**: fan-made / not affiliated notice and the shortcuts.
- **New version notice**: `tools/stamp_version.py` writes `web/version.json`. Open pages show "A newer version is available → Reload".

### Release features (2026-12-10)
- **Accuracy**:
  - Per-level affixes (`LEVEL_GRANTS`), artifacts as editable **run bonuses** (`hero.runBonus`, added like item stats, imported from `*FromArtifacts`).
  - Item cards: +item tier ranks, Power/Greater/Grand rune caps 4/5/6, Mirror +1 copy, Void none, Efficacy −1 AP.
  - Gear- and level-dependent talents (`TALENT_CODE`: Curio Attunement, Staff/Dual Wield proficiencies, Vainglorious, Physical Conditioning, Calculated Actions).
  - Synergy sockets are editable.
  - `tools/validate_saves.py`: **35 of 35** heroes match.
- **UI**:
  - Keyword hover tooltips (`data-kw` on card text; glossary under cards in tooltips).
  - "Best for …" item finder (stat deltas vs equipped, tier, usable-only).
  - Deck draw odds (hypergeometric, opening hand / by turn 2, average AP).
  - Compare page (`#/compare`), Encyclopedia (`#/codex/<tab>`), Share as image (canvas PNG; download/copy), link-preview banner `assets/og.png` + Open Graph tags.
- **Community**:
  - Search and filters (progress, difficulty, completion, sort by completion / discussion).
  - ⚑ reports, 💬 comments, Copy to my builds (`party.basedOn` credit), ⇄ Compare.
  - Word filter `js/moderation.js` (mirrors `public.text_is_clean`).
- **Database**: `hidden` flag, `reports` (3 different reporters hide a build/comment), `comments` (+ `comment_counts` view), ownership checks.
  - Tested on Postgres 16 + PostgREST 12 (`tools/dbtest/`): SQL scenarios, plus the real website as several anonymous users through `mock_supabase.py`.
  - This found and fixed empty-body (`return=minimal`) handling in `community-backend.js`.
- **Ops**:
  - `config.js` gains `githubRepo` (footer link, 🐞 Report a bug → pre-filled GitHub issue) and `goatcounter` (cookie-free visit counts).
  - `tools/build_site.py` + `.github/workflows/deploy.yml` (cache-busted GitHub Pages deploy).
  - `docs/SETUP.md`, `README.md`, `docs/KNOWN_LIMITATIONS.md` (from `tools/gen_limitations.py`).
  - `.gitignore` keeps `samples/`, `extract/`, APKs and the Cpp2IL binary out of the public repo. Inline comments are not allowed in .gitignore; verified with `git add`.

### Free hosting and storage limits
- **Site**: static files (GitHub Pages / Cloudflare Pages / Netlify free tier). The extracted game art under `web/assets/` is for local use. Decide before going public whether to ship it.
- **Database**: Supabase free tier: 500 MB database, 5 GB egress/month, 50k monthly active users. Free projects **pause after 7 days without activity**, so `.github/workflows/supabase-keepalive.yml` makes one read a week (set repo secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY`).
- **Size of one build**: a full 3-hero party is about 16 KB of JSON (≈ 5 KB on disk after Postgres TOAST compression), plus row and index overhead.
- **Capacity**: about 40,000 builds is roughly 80 % of the 500 MB, which leaves room for votes. Egress: the list query returns 200 rows, about 1–3 MB, so 5 GB covers roughly 2,000–4,000 community-page loads a month. If traffic grows, switch the list to a light column set and load `data` on demand.
- **Team + bench builds**: a party can carry a bench of up to 7 more heroes. Imports from a save bring every played hero; Save, Load and Export keep the bench; share links are team only. When publishing, players can tick "Also publish my other heroes" so a player with several teams posts the whole roster. Measured sizes from real saves: a late-game 3-hero team is ~22 KB of JSON (3.5 KB gzipped), and a full 10-hero roster is ~69 KB (9 KB gzipped).
- **Limits enforced in `schema.sql`** (trigger `builds_guard`, server-side so they cannot be bypassed):
  - 25 builds per player
  - 20 s between publishes
  - 150 KB of JSON per build, and 1–10 hero ids (team + bench)
  - 40,000 builds total, **or** 400 MB for the builds table, whichever comes first (full rosters take 2–4× the space of a team)
  - `created_at` set by the server
  - no UPDATE (delete and re-publish instead)
- Local mode applies the same 25-build limit.
- Cloudflare D1 (5 GB free) is the fallback if 40k is ever too few, but it needs a small Worker in front.

Known simplifications: consumable slots are shown but not editable; card values in tooltips use rank 1; behavioural talents and affixes show their text (only stat effects are computed); skill-socket cards are not tracked; the 5 "per level" affixes (`LevelGrants*`) don't add stats yet.

## 12. Former plan (kept for reference)

```
web/
  index.html          single-page app (vanilla JS / Preact via CDN; no build step)
  data/*.json         from the pipeline
  js/grid.js          block/node model, path unlock, thresholds, block placement
  js/stats.js         CalculateMod, derived stats, card value math (§7)
  js/build-codec.js   build <-> compact binary -> base64url in the URL hash (#b=v1.<payload>)
  js/storage.js       localStorage "My Builds"
```
- Share: the whole build lives in the URL hash (versioned). No server needed.
- Save: a list in localStorage. A public gallery can come later on a free DB tier.
- Hosting: GitHub Pages. Local test: `python3 tools/serve.py` (from the project folder; it sends no-cache headers so the browser never mixes old and new JS files).
- Art: icons are in the asset bundles (`itemart`, `battlecardart`, `skilltreeicons`, `talents`, `statusicons`, `headshots`). Fine for local testing; ask Mixed Realms before publishing their art publicly, or use text/placeholder icons.

---

## 13. External references

- Fandom wiki: https://gordian-quest.fandom.com/wiki/Gordian_Quest_Wiki
- Steam guide "Build Examples": https://steamcommunity.com/sharedfiles/filedetails/?id=2646512420
- PocketGamer best builds: https://www.pocketgamer.com/gordian-quest/best-builds/
- Patch history: https://steampeaks.com/app/981430/gordian-quest/patches
- Cpp2IL: https://github.com/SamboyCoding/Cpp2IL

---

## 14. Open items

1. ~~Confirm which starting stats a new hero uses~~ → spec stats (see §5).
2. Synergy (duo) cards: rank/cost rules (`UnitSynergyData`: synergy points, rank costs, level requirements).
3. Rune ↔ socket colour rule (whether any rune is colour-restricted; Resistance runes change by colour).
4. Port `GetBaseValueForId` + `GetScaledValue` to JS and spot-check against in-game numbers.
5. Talent effects beyond stat bonuses (text only for now).
6. Icons: extract from bundles for local use, or use placeholders.
