import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { REFERENCE_CACHE_SECONDS, REFERENCE_DETAIL_CACHE_SECONDS } from "./cached-queries";

// Next.js は、ページの revalidate と中の unstable_cache の秒数の小さいほうを使う。照会のキャッシュが短いと、
// ページの設定が効かず作り直しが増える（2026-12-25: 6 時間のはずのページが 5 分ごとに作り直されていた）。
const revalidateOf = (file: string) => Number(/export const revalidate = (\d+);/.exec(readFileSync(file, "utf8"))?.[1]);

describe("ページの作り直しの間隔が、照会のキャッシュで短くならない", () => {
  it("一覧を使うページ", () => {
    for (const f of ["src/app/page.tsx", "src/app/players/new/page.tsx", "src/app/tier/[position]/page.tsx"]) {
      expect(revalidateOf(f), f).toBeGreaterThanOrEqual(21600);
      expect(revalidateOf(f), f).toBeLessThanOrEqual(REFERENCE_CACHE_SECONDS);
    }
  });
  it("詳細のページ", () => {
    for (const f of ["src/app/players/world/[worldCardId]/page.tsx", "src/app/managers/[managerId]/page.tsx"]) {
      expect(revalidateOf(f), f).toBe(REFERENCE_DETAIL_CACHE_SECONDS);
    }
  });
});
