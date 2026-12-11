import { describe, it, expect, vi, beforeEach } from "vitest";
import sharp from "sharp";

const png = (w: number, h: number, color: string) => sharp({ create: { width: w, height: h, channels: 4, background: color } }).png().toBuffer();

vi.mock("./player-image", async (orig) => {
  const actual = await orig<typeof import("./player-image")>();
  return { ...actual, fetchWorldImage: vi.fn() };
});

describe("composeProvisionalCard", () => {
  beforeEach(() => vi.resetAllMocks());

  it("背景・顔写真・枠を重ねて 240x340 の PNG にする", async () => {
    const { fetchWorldImage } = await import("./player-image");
    const { composeProvisionalCard } = await import("./provisional-card-image");
    const bodies = [await png(240, 340, "#000"), await png(180, 180, "#f00"), await png(240, 340, "#0000")];
    vi.mocked(fetchWorldImage).mockImplementation(async () => ({ ok: true, body: new Uint8Array(bodies.shift()!), contentType: "image/png", etag: null, cache: "MISS" }));
    const r = await composeProvisionalCard("https://www.pesmaster.com/efootball-2022/graphics/players/Variation2022/105898861241781_.png", "HIGHLIGHT");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const meta = await sharp(Buffer.from(r.body)).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([240, 340, "png"]);
    expect(r.upstreamRequests).toBe(3);
  });

  it("部品が取れなければ失敗を返す", async () => {
    const { fetchWorldImage } = await import("./player-image");
    const { composeProvisionalCard } = await import("./provisional-card-image");
    vi.mocked(fetchWorldImage).mockResolvedValue({ ok: false, reason: "upstream status 404", status: 404 });
    const r = await composeProvisionalCard("https://www.pesmaster.com/efootball-2022/graphics/players/Variation2022/105898861241781_.png", "EPIC");
    expect(r.ok).toBe(false);
  });
});
