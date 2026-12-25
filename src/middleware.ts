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
  // ミドルウェアも関数の CPU を使う（2026-12 は全体の約 3 割）ので、することがある応答だけ通す（2026-12-25）。値は静的な文字列だけ（Next.js の決まり）。
  // 選手画像の中継・OG 画像は Cookie も noindex も要らないので、どの場合も通さない。
  matcher: [
    // 1. ログインの Cookie がある: セッションを更新する（hasSupabaseAuthCookie と同じ名前）
    {
      source: "/((?!_next/static|_next/image|favicon.ico|api/world/player-image/|api/player-image/|og-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$).*)",
      has: [{ type: "header", key: "cookie", value: ".*sb-.*-auth-token.*" }],
    },
    // 2. 正式な URL 以外のホスト（デプロイごとの URL・手元）: noindex を付ける
    {
      source: "/((?!_next/static|_next/image|favicon.ico|api/world/player-image/|api/player-image/|og-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$).*)",
      missing: [{ type: "host", value: "efootball-team-ai.vercel.app" }],
    },
    // 3. それ以外: 検索に出す公開の画面（/・/players・/players/new・選手と監督・/compare・サイトマップ）と API は
    //    転送も noindex も無いので通さない。API の noindex は next.config.mjs が付ける。ここに無い画面は従来どおり通す。
    //    /tier/ は入れない（Vercel は大文字と小文字を区別せずに判定するので、/tier/cf → /tier/CF の転送まで止まる）。
    "/((?!$|players$|players/new$|players/world/[^/]+$|managers$|managers/[^/]+$|compare$|sitemap\\.xml$|api/|_next/static|_next/image|favicon.ico|og-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?)$).*)",
  ],
};
