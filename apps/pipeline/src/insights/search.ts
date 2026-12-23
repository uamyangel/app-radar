/** iTunes Search：每个词最多返回 200 个，按 Apple 的相关度排。限流约每分钟 20 次，调用方按 3 秒一次排队 */
import { z } from "zod";

const SearchResults = z.object({
  results: z.array(z.object({
    trackId: z.number(), trackName: z.string(), primaryGenreId: z.number().optional(), releaseDate: z.string().optional(),
    userRatingCount: z.number().optional(), price: z.number().optional(), currency: z.string().optional(), kind: z.string().optional(),
    description: z.string().optional(), artistName: z.string().optional(),
  }).passthrough()),
});
type Hit = { appId: number; name: string; genre: number | null; released: string | null; ratings: number; price: number; currency: string | null; desc?: string; developer?: string };

export const searchUrl = (term: string, cc: string) =>
  `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${cc}&entity=software&limit=200${cc === "jp" ? "&lang=ja_jp" : ""}`;

export function parseSearch(text: string): Hit[] {
  return SearchResults.parse(JSON.parse(text.replace(/\u0000/g, ""))).results
    .filter((r) => !r.kind || r.kind === "software")
    .map((r) => ({
      appId: r.trackId, name: r.trackName, genre: r.primaryGenreId ?? null, released: r.releaseDate?.slice(0, 10) ?? null,
      ratings: r.userRatingCount ?? 0, price: r.price ?? 0, currency: r.currency ?? null,
      desc: (r.description ?? "").replace(/\s+/g, " ").slice(0, 90), developer: r.artistName ?? "",
    }));
}
