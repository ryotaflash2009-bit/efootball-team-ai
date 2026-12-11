import sharp from "sharp";
import { fetchWorldImage, PESMASTER_IMAGE_HOST } from "./player-image";

/**
 * 暫定のカード（World にまだ無い）の画像を、World のカードに近い見た目の 1 枚にする（2026-12-11・本人の指示）。
 *
 * - PES Master のカードの部品（背景 b01・枠 b07。カードの種類で決まる）に、選手の顔写真を大きく重ねる。
 * - 部品は自前のプロキシと同じ取得（許可した決まった形の URL だけ・メモリキャッシュあり）で読む。
 * - 作った画像は CDN に 1 日キャッシュされるので、重ねる処理はカード 1 枚につき 1 日 1 回程度。
 */

const BASE = `https://${PESMASTER_IMAGE_HOST}/efootball-2022/graphics/players/Variation2022`;

/** カードの種類 → PES Master の部品（背景・枠）。分からない種類は HIGHLIGHT の部品を使う。 */
export const CARD_FRAMES: Record<string, { back: string; front: string }> = {
  HIGHLIGHT: { back: "0600_0_b01", front: "0600_b07" },
  SHOWTIME: { back: "0601_0_b01", front: "0601_b07" },
  EPIC: { back: "0500_0_b01", front: "0500_b07" },
  BIGTIME: { back: "0501_0_b01", front: "0501_b07" },
  TRENDING: { back: "0300_0_b01", front: "0300_0_b07_max" },
};

export function cardFrameUrls(cardType: string | null | undefined): { back: string; front: string } {
  const f = (cardType && CARD_FRAMES[cardType]) || CARD_FRAMES.HIGHLIGHT;
  return { back: `${BASE}/${f.back}.png`, front: `${BASE}/${f.front}.png` };
}

const W = 240;
const H = 340;
const FACE = 236;
const FACE_TOP = 40;

/** 顔写真の下と左右をぼかして背景になじませる形。 */
const FACE_MASK = Buffer.from(
  `<svg width="${FACE}" height="${FACE}" xmlns="http://www.w3.org/2000/svg"><defs>` +
    `<linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0.7" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<linearGradient id="h" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.12" stop-color="#fff"/><stop offset="0.88" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<mask id="m"><rect width="100%" height="100%" fill="url(#h)"/></mask></defs>` +
    `<rect width="100%" height="100%" fill="url(#v)" mask="url(#m)"/></svg>`,
);

export type ComposeResult = { ok: true; body: Uint8Array; upstreamRequests: number } | { ok: false; reason: string; upstreamRequests: number };

/** 顔写真の URL とカードの種類から、カードの形の PNG を作る。部品が取れなければ失敗を返す（呼び出し側で顔写真だけにする）。 */
export async function composeProvisionalCard(faceUrl: string, cardType: string | null | undefined): Promise<ComposeResult> {
  const { back, front } = cardFrameUrls(cardType);
  let upstreamRequests = 0;
  const parts = [];
  for (const url of [back, faceUrl, front]) {
    const r = await fetchWorldImage(url);
    if ((r.ok && r.cache === "MISS") || !r.ok) upstreamRequests += 1;
    if (!r.ok) return { ok: false, reason: r.reason, upstreamRequests };
    parts.push(Buffer.from(r.body));
  }
  try {
    const [backBuf, faceBuf, frontBuf] = parts;
    const face = await sharp(faceBuf).resize(FACE, FACE).composite([{ input: FACE_MASK, blend: "dest-in" }]).png().toBuffer();
    const frame = await sharp(frontBuf).resize(W, H).png().toBuffer();
    const body = await sharp(backBuf)
      .resize(W, H)
      .composite([
        { input: face, left: Math.round((W - FACE) / 2), top: FACE_TOP },
        { input: frame, left: 0, top: 0 },
      ])
      .png()
      .toBuffer();
    return { ok: true, body: new Uint8Array(body), upstreamRequests };
  } catch (e) {
    return { ok: false, reason: `compose failed: ${(e as Error)?.message ?? e}`, upstreamRequests };
  }
}
