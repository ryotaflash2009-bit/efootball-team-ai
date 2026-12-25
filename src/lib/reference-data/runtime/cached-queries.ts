import { unstable_cache } from "next/cache";
import { listPlayers, getFacets, getSourceMeta, getPlayerByWorldId, listRecentlyAddedPlayers } from "@/lib/world/repository";
import { getEfhubAnalysisDetail } from "@/lib/world/analysis-repository";
import { provisionalDataVersion } from "@/lib/reference-data/provisional/provisional-cards";
import { listManagers, getManagerById, getManagerCount, getManagersLatestFetchedAt } from "@/lib/managers/repository";

/**
 * 公開の参照データ（選手・監督）の照会の結果を、サーバーで共有する（2026-10-04）。
 *
 * - 対象は全員に同じ公開データだけ。利用者ごとのデータ・認証済みのデータ・ローカルのデータは入れない。
 * - key は照会の引数そのもの（検索語・絞り込み・並び順・ページ・ID）。言語で結果は変わらない（表示言語は client で切り替える）。
 * - 例外（データが使えない・不正な検索語）は cache しない（unstable_cache は成功した結果だけを保存する）。
 * - 参照データは自動更新の Apply でだけ変わる。Apply の後、一覧は最大 1 日、詳細は最大 7 日で新しい値になる。
 *   古い値を「最新」とは表示しない（画面の「取得日時」は結果に含まれる値）。
 * - ここの秒数は、使うページの作り直しの間隔（revalidate）の上限にもなる（Next.js は小さいほうに合わせる）。以前は 300 秒で、
 *   ページを 6 時間にしても 5 分ごとに作り直していた（2026-12-25・Vercel の CPU の上限対策）。ページの revalidate より短くしない。
 * - 選手の詳細はリポジトリの暫定のカードも返す。このキャッシュはデプロイをまたいで残るので、暫定のデータの版を key に入れる。
 * - 画面遷移のたびに Supabase へ同じ照会を繰り返していた待ち（遷移 0.9〜1.5 秒）を短くするため。
 */
export const REFERENCE_CACHE_SECONDS = 86_400;
export const REFERENCE_DETAIL_CACHE_SECONDS = 604_800;
const opts = { revalidate: REFERENCE_CACHE_SECONDS, tags: ["reference-data"] };
const detailOpts = { revalidate: REFERENCE_DETAIL_CACHE_SECONDS, tags: ["reference-data"] };

/**
 * 照会に失敗して欠けたまま作ったページを、長く残さない。呼ぶと、そのページの作り直しの間隔が 5 分に下がる
 * （Next.js はページと中の unstable_cache の小さいほうの秒数を使う）。
 */
export const PARTIAL_PAGE_SECONDS = 300;
export const retryPageSoon = unstable_cache(async () => true, ["reference:retryPageSoon:v1"], { revalidate: PARTIAL_PAGE_SECONDS });

export const cachedListPlayers = unstable_cache(listPlayers, ["reference:listPlayers:v2"], opts);
export const cachedGetFacets = unstable_cache(getFacets, ["reference:getFacets:v3"], opts);
export const cachedGetSourceMeta = unstable_cache(getSourceMeta, ["reference:getSourceMeta:v1"], opts);
export const cachedGetPlayerByWorldId = unstable_cache(getPlayerByWorldId, ["reference:getPlayerByWorldId:v3", provisionalDataVersion()], detailOpts);
export const cachedGetEfhubAnalysisDetail = unstable_cache(getEfhubAnalysisDetail, ["reference:getEfhubAnalysisDetail:v1"], detailOpts);
export const cachedListManagers = unstable_cache(listManagers, ["reference:listManagers:v1"], opts);
export const cachedGetManagerById = unstable_cache(getManagerById, ["reference:getManagerById:v1"], detailOpts);
export const cachedGetManagerCount = unstable_cache(getManagerCount, ["reference:getManagerCount:v1"], opts);
export const cachedGetManagersLatestFetchedAt = unstable_cache(getManagersLatestFetchedAt, ["reference:getManagersLatestFetchedAt:v1"], opts);
export const cachedListRecentlyAddedPlayers = unstable_cache(listRecentlyAddedPlayers, ["reference:listRecentlyAddedPlayers:v1"], opts);
