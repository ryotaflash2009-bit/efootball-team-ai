/**
 * 暫定のカードの同期（2026-10-15）。PES Master の注目カードのうち、TeamAIXI（eFootball World）にまだ無いカードを
 * src/lib/reference-data/provisional/data/provisional-cards.json に入れる。World に載ったカードは外す。
 *
 *   node scripts/provisional-cards-sync.mjs [--dry-run] [--site https://efootball-team-ai.vercel.app] [--since YYYY-MM-DD]
 *
 * - 外部: PES Master の注目カードのページ 1 回 + 取り直しが要るカードのページ（1 枚ごとに 2 秒あける・1 回 80 枚まで）。
 * - 既にあるかの確認・リーグと地域の引き当ては TeamAIXI の公開 API（読み取りだけ）。Secret・Production の DB には触れない。
 * - TeamAIXI のサイトが止まっていても（例: Vercel の上限で 402）続ける。前に World にあると確かめた ID（JSON の inWorld）と、持っている暫定のカードの値で補う。
 * - 書くのは上の JSON だけ。変更が無ければ書かない。
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import {
  PESMASTER_FEATURED_URL,
  PESMASTER_ORIGIN,
  PROVISIONAL_SCHEMA,
  PROVISIONAL_SOURCE,
  parseFeaturedIds,
  readFeaturedWeeks,
  knownFromProvisional,
  extractPesMasterPlayer,
  mapPesMasterPlayer,
  nextProvisionalCards,
  idsToFetch,
  provisionalContentChanged,
  personKey,
  learnAliases,
} from "./lib/pesmaster-provisional.mjs";

const FILE = "src/lib/reference-data/provisional/data/provisional-cards.json";
const UA = "TeamAIXI-provisional-sync/1.0 (+https://efootball-team-ai.vercel.app)";
const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
/** 読んだ時刻の記録（commit しない・Actions cache に置く）。無ければ JSON の fetched_at だけで決める。 */
const stateFile = argv.includes("--state") ? argv[argv.indexOf("--state") + 1] : null;
const site = argv.includes("--site") ? argv[argv.indexOf("--site") + 1] : "https://efootball-team-ai.vercel.app";
/** この日付より新しい週をすべて読み直す（取りこぼしの取り込みに使う・例: --since 2026-10-15）。 */
const since = argv.includes("--since") ? argv[argv.indexOf("--since") + 1] : null;
const now = new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 一時的な失敗（429・5xx・通信の失敗）は 2 回まで待って読み直す（2026-10-18: 本番 API の一時的な 500 で同期全体が失敗した）。4xx は読み直さない。 */
async function fetchWithRetry(url, init) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await sleep(attempt * 3_000);
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(25_000) });
      if (res.ok) return res;
      lastError = new Error(`http_${res.status}`);
      if (res.status < 500 && res.status !== 429) break; // 429（混雑）と 5xx だけ読み直す
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}
async function getText(url) {
  return (await fetchWithRetry(url, { headers: { "user-agent": UA } })).text();
}
async function getJson(url) {
  return (await fetchWithRetry(url, {})).json();
}

const previousFile = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { cards: [] };
const previous = Array.isArray(previousFile.cards) ? previousFile.cards : [];

// 1. 注目カード（今週と前の週・2026-10-24。さらに前は、まだ読み終えていない週だけ・2026-12-31）
let pages = 0;
const { weeks, complete: weeksComplete } = await readFeaturedWeeks({
  lastWeek: since ?? (typeof previousFile.lastWeek === "string" ? previousFile.lastWeek : null),
  load: async (date) => {
    if (pages++ > 0) await sleep(2000);
    return getText(date ? `${PESMASTER_FEATURED_URL}?date=${date}` : PESMASTER_FEATURED_URL);
  },
});
const featuredIds = [...new Set(weeks.flatMap((w) => w.ids))];
if (weeks[0].ids.length === 0) {
  console.log(JSON.stringify({ status: "stopped", reason: "featured_page_unparsable" }));
  process.exit(1);
}
// 前の週より古い週から取り込むカードは、その週の日付を「見つけた日」にする
const firstSeenById = new Map();
for (const w of weeks.slice(2)) for (const id of w.ids) firstSeenById.set(id, `${w.date}T00:00:00.000Z`);
for (const w of weeks.slice(0, 2)) for (const id of w.ids) firstSeenById.delete(id);

// 2. TeamAIXI に既にある ID（World）。本番のサイトが止まっていても続ける（2026-12-31）: World にあると前に確かめた ID だけを除く。
const candidates = [...new Set([...featuredIds, ...previous.map((r) => r.world_card_id)])];
const knownInWorld = Array.isArray(previousFile.inWorld) ? previousFile.inWorld.map(String) : [];
const worldIds = new Set();
const officialById = new Map();
let siteError = null;
try {
  for (let i = 0; i < candidates.length; i += 100) {
    const j = await getJson(`${site}/api/world/players/by-ids?ids=${candidates.slice(i, i + 100).join(",")}`);
    // by-ids は暫定のカードも返すため、World の行（provisional でない）だけを数える
    for (const p of j.players ?? []) {
      if (p.provisional) continue;
      worldIds.add(p.worldCardId);
      officialById.set(p.worldCardId, p);
    }
  }
} catch (e) {
  siteError = e?.message ?? "error";
}
const siteOk = siteError == null;
for (const id of knownInWorld) worldIds.add(id);
const known = knownFromProvisional(previous);

// 2b. 正式なデータに置き換わったカードから、表記の対応（国籍・リーグ）を学ぶ
const aliases = learnAliases({
  aliases: previousFile.aliases,
  graduated: previous.filter((r) => officialById.has(r.world_card_id)).map((r) => ({ row: r, official: officialById.get(r.world_card_id) })),
});

/** 同じ人物の別のカード（World）: 日本語名・国籍・地域は人物ごとに同じ（人物のキー＝カード ID の下位 20 ビット・食い違い 0 件）。 */
async function samePersonCard(id, nameEn) {
  if (!nameEn || !siteOk) return null;
  try {
    const j = await getJson(`${site}/api/world/players?pageSize=100&q=${encodeURIComponent(nameEn)}`);
    return (j.players ?? []).find((p) => !p.provisional && p.worldCardId !== id && personKey(p.worldCardId) === personKey(id)) ?? null;
  } catch {
    return null;
  }
}

// 3. 取り直しが要るカードを PES Master から読む
let checkedAt = {};
if (stateFile && existsSync(stateFile)) {
  try {
    const st = JSON.parse(readFileSync(stateFile, "utf8"));
    if (st && typeof st.checkedAt === "object") checkedAt = st.checkedAt;
  } catch {
    checkedAt = {};
  }
}
const toFetch = idsToFetch({ featuredIds, previous, worldIds, now, checkedAt });
const leagueByTeam = new Map();
const regionByNat = new Map();
const leagueByName = new Map();
async function lookup(map, key, param, field) {
  if (!key || !siteOk) return null;
  if (map.has(key)) return map.get(key);
  let v = null;
  try {
    const j = await getJson(`${site}/api/world/players?pageSize=1&${param}=${encodeURIComponent(key)}`);
    const p = (j.players ?? [])[0];
    v = p && !p.provisional ? (p[field] ?? null) : null;
  } catch {
    v = null;
  }
  map.set(key, v);
  return v;
}
const fetched = [];
const rejected = [];
for (const id of toFetch) {
  try {
    const pm = extractPesMasterPlayer(await getText(`${PESMASTER_ORIGIN}/x/efootball-2022/player/${id}/`));
    const team = typeof pm?.team_name === "string" ? pm.team_name : null;
    const pmNat = typeof pm?.nat_name === "string" ? pm.nat_name : null;
    const pmLeague = typeof pm?.league_name === "string" ? pm.league_name : null;
    const same = await samePersonCard(id, typeof pm?.name === "string" ? pm.name : null);
    const have = known.lookup(id, team, pmNat ? (aliases.nationality[pmNat] ?? pmNat) : null);
    const nat = same?.nationality ?? have.nationality ?? (pmNat ? (aliases.nationality[pmNat] ?? pmNat) : null);
    const league = (await lookup(leagueByTeam, team, "team", "league")) ?? have.league ?? (pmLeague ? (aliases.league[pmLeague] ?? (await lookup(leagueByName, pmLeague, "league", "league"))) : null);
    const r = mapPesMasterPlayer(pm, {
      fetchedAt: now,
      league,
      region: same?.region ?? (await lookup(regionByNat, nat, "nationality", "region")) ?? have.region,
      nationality: nat,
      nameJa: same?.nameJa ?? have.nameJa,
    });
    if (r.ok) fetched.push(r.row);
    else rejected.push({ id, reason: r.reason });
  } catch (e) {
    rejected.push({ id, reason: e?.message ?? "error" });
  }
  await sleep(2000);
}

// 4. 次の一覧
const cards = nextProvisionalCards({ previous, fetched, worldIds, now, firstSeenById });
// 読み終えた最新の週: 途中の週も含めてすべてのカードが入った（World か暫定）ときだけ進める
const have = new Set([...worldIds, ...cards.map((r) => r.world_card_id), ...rejected.filter((r) => !/^http_|error|timeout|fetch/i.test(r.reason)).map((r) => r.id)]);
const pending = featuredIds.filter((id) => !have.has(id)).length;
const lastWeek = weeksComplete && pending === 0 ? (weeks[0].date ?? previousFile.lastWeek ?? null) : (since ?? previousFile.lastWeek ?? null);
const inWorld = [...worldIds].sort();
// 中身が変わったときだけ書く（時刻だけの違いでは書かない＝本番のデプロイを起こさない・2026-12-13）。
const changed = provisionalContentChanged({ previousCards: previous, nextCards: cards, previousAliases: previousFile.aliases, nextAliases: aliases });
const summary = {
  status: "ok",
  featured: featuredIds.length,
  weeks: weeks.map((w) => w.date),
  lastWeek,
  pending,
  site: siteOk ? "ok" : siteError,
  alreadyInWorld: featuredIds.filter((id) => worldIds.has(id)).length,
  fetched: fetched.length,
  rejected,
  provisional: cards.length,
  removedBecauseInWorld: previous.filter((r) => worldIds.has(r.world_card_id)).length,
  withMaxLevel: cards.filter((r) => r.maximum_level != null).length,
  unknownCardType: cards.filter((r) => r.card_type == null).length,
  withNameJa: cards.filter((r) => r.name_ja).length,
  learnedAliases: Object.keys(aliases.nationality).length + Object.keys(aliases.league).length,
  changed,
};
console.log(JSON.stringify(summary));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `provisional cards: ${JSON.stringify(summary)}\n`);
if (!dryRun && stateFile) {
  const ids = new Set(cards.map((r) => r.world_card_id));
  const next = Object.fromEntries(Object.entries(checkedAt).filter(([id]) => ids.has(id)));
  for (const r of fetched) next[r.world_card_id] = now;
  writeFileSync(stateFile, JSON.stringify({ checkedAt: next }) + "\n");
}
if (!dryRun && changed) {
  writeFileSync(FILE, JSON.stringify({ schema: PROVISIONAL_SCHEMA, source: PROVISIONAL_SOURCE, updatedAt: now, lastWeek, inWorld, aliases, cards }, null, 1) + "\n");
  console.log(`wrote ${FILE}`);
}
