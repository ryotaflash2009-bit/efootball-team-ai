import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { areInternalPagesVisible, isInternalPagePath } from "@/lib/public-info/internal-pages";
import { xRobotsTagFor } from "@/lib/public-info/search-indexing";
import { tierRedirectTarget } from "@/lib/tier/tier-redirect";

/** 存在しないpath。ここへrewriteするとアプリ共通のnot-found画面がHTTP 404で返る。 */
const HIDDEN_INTERNAL_PAGE_REWRITE = "/__internal-page-not-available";

/**
 * Supabase Authのセッションを更新するミドルウェア(公式パターン)。
 *
 * - `supabase.auth.getUser()`を呼ぶことで、期限切れ間近のセッションCookieを
 *   Supabase Auth側との実通信で検証・更新する(`getSession()`だけを信頼しない)。
 * - 環境変数が未設定/不正な場合は何もせずリクエストをそのまま通す
 *   (「未設定環境でもクラッシュしない」というSection 16の必須要件)。
 * - ここでは認可(ページ単位のログイン必須化)は行わない。各ページ側が
 *   未ログイン状態を安全に表示する(本PoCの方針)。
 */
export async function middleware(request: NextRequest) {
  return withIndexingHeader(request, await handle(request));
}

/** 検索の公開中でも、非公開・端末だけ・内部・下書きの画面と、正式な URL 以外のホストは個別に noindex（search-indexing.ts）。 */
function withIndexingHeader(request: NextRequest, response: NextResponse): NextResponse {
  const tag = xRobotsTagFor({ pathname: request.nextUrl.pathname, host: request.headers.get("host") });
  if (tag) response.headers.set("X-Robots-Tag", tag);
  return response;
}

async function handle(request: NextRequest): Promise<NextResponse> {
  // ティアリスト: /tier・?position=・小文字の /tier/xx を /tier/XX へ（308・2026-10-24）
  const tierTarget = tierRedirectTarget(request.nextUrl.pathname, request.nextUrl.searchParams.get("position"));
  if (tierTarget) return NextResponse.redirect(new URL(tierTarget, request.url), 308);

  // 開発者向け内部ページは、表示不可の環境ではレンダリング前に404にする(fail-closed)。
  // ページ側のnotFound()だけでは、loading.tsxによるstreaming開始後でHTTP statusが200のままになるため。
  if (isInternalPagePath(request.nextUrl.pathname.replace(/\/+$/, "") || "/") && !areInternalPagesVisible()) {
    return NextResponse.rewrite(new URL(HIDDEN_INTERNAL_PAGE_REWRITE, request.url), { status: 404 });
  }

  const env = getSupabaseEnv();
  if (!env.ok) {
    return NextResponse.next({ request });
  }

  // ログインの Cookie が無い人（ほとんどの訪問者と検索・AI のクローラー）は、確かめるセッションが無いので Supabase を呼ばない。
  // 全リクエストで呼ぶと関数の CPU を使い切り、Hobby の上限で本番が止まった（2026-11-09）。
  if (!hasSupabaseAuthCookie(request)) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.config.url, env.config.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  await supabase.auth.getUser();

  return response;
}

/** @supabase/ssr の既定の Cookie 名は `sb-<project>-auth-token`（長いと `.0` `.1` に分かれる。PKCE の `-code-verifier` も含む）。 */
export function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies.getAll().some(({ name }) => name.startsWith("sb-") && name.includes("-auth-token"));
}

export const config = {
  // 選手画像の中継・OG 画像は Cookie も noindex も要らない（/api/ は robots.txt で除外済み）ので、ミドルウェアを通さない。
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/world/player-image/|api/player-image/|og-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$).*)"],
};
