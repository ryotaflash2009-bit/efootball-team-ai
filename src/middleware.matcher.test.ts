import { describe, it, expect } from "vitest";
import * as staticInfo from "next/dist/build/analysis/get-page-static-info";
import { getMiddlewareRouteMatcher } from "next/dist/shared/lib/router/utils/middleware-route-matcher";
import { config } from "./middleware";

// Next.js がビルドで使う変換と同じもので、どの応答がミドルウェアを通るかを確かめる（CPU の上限対策・2026-12-25）
const { getMiddlewareMatchers } = staticInfo as unknown as { getMiddlewareMatchers: (matcher: unknown, nextConfig: unknown) => unknown };
const match = getMiddlewareRouteMatcher(getMiddlewareMatchers(config.matcher, {}) as never);
const runs = (path: string, opts: { cookie?: string; host?: string } = {}) => {
  const url = new URL(path, "https://x.test");
  const headers: Record<string, string> = { host: opts.host ?? "efootball-team-ai.vercel.app" };
  if (opts.cookie) headers.cookie = opts.cookie;
  return match(url.pathname, { headers } as never, Object.fromEntries(url.searchParams));
};

const PUBLIC = ["/", "/players", "/players?q=messi", "/players/new", "/players/world/89138556575063", "/managers", "/managers/123", "/compare?ids=1,2", "/sitemap.xml", "/api/world/players?q=a", "/api/managers"];

describe("middleware の matcher", () => {
  it("検索に出す公開の画面と API は、Cookie が無ければ通さない", () => {
    for (const p of PUBLIC) expect(runs(p), p).toBe(false);
    expect(runs("/players", { cookie: "theme=dark; _ga=1" })).toBe(false);
  });
  it("ログインの Cookie があれば、どの画面と API でも通す", () => {
    for (const cookie of ["sb-abc-auth-token=x", "a=1; sb-abc-auth-token.0=x; b=2", "sb-abc-auth-token-code-verifier=x"]) {
      for (const p of PUBLIC) expect(runs(p, { cookie }), `${p} ${cookie}`).toBe(true);
    }
  });
  it("正式な URL 以外のホストは通す（noindex を付けるため）", () => {
    for (const p of PUBLIC) expect(runs(p, { host: "efootball-team-ai-abc.vercel.app" }), p).toBe(true);
  });
  it("転送・noindex・内部の 404 がある画面は今までどおり通す", () => {
    for (const p of ["/tier", "/tier?position=cf", "/tier/cf", "/tier/CF", "/account", "/my-team", "/share/compare", "/squads/abc", "/release-readiness", "/account/rls-test", "/players/123", "/players/guide/draft", "/auth/callback"]) {
      expect(runs(p), p).toBe(true);
    }
  });
  it("Vercel と同じく大文字と小文字を区別しない判定でも、小文字の /tier/xx の転送が通る", () => {
    const matchers = getMiddlewareMatchers(config.matcher, {}) as { regexp: string }[];
    expect(matchers.some((m) => new RegExp(m.regexp, "i").test("/tier/cf"))).toBe(true);
    expect(new RegExp(matchers[2].regexp, "i").test("/tier/cf")).toBe(true);
  });
  it("画像と静的なファイルは、どの場合も通さない", () => {
    for (const p of ["/api/world/player-image/1", "/_next/static/a.js", "/icon.svg"]) {
      expect(runs(p, { cookie: "sb-abc-auth-token=x" }), p).toBe(false);
    }
  });
});
