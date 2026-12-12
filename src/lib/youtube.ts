/**
 * YouTube teaser video links (homepage teaser). Accepts only YouTube video links in these forms:
 *   https://www.youtube.com/watch?v=<id>   (also youtube.com / m.youtube.com, extra params ignored)
 *   https://youtu.be/<id>
 *   https://www.youtube.com/embed/<id>     (also youtube-nocookie.com)
 * and normalizes them to one canonical watch URL. The player URL is built only from the 11-character
 * video id, so no other iframe address can ever be embedded. Pure — usable on server and client.
 */

export interface YouTubeVideo {
  id: string;
  /** Canonical form stored in the CMS: https://www.youtube.com/watch?v=<id> */
  url: string;
  /** Privacy-enhanced player URL built from the id only. */
  embedUrl: string;
}

export const YOUTUBE_URL_MAX = 300;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const WATCH_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const EMBED_HOSTS = new Set([...WATCH_HOSTS, "youtube-nocookie.com", "www.youtube-nocookie.com"]);

export function parseYouTubeUrl(raw: string | null | undefined): YouTubeVideo | null {
  const value = raw?.trim();
  if (!value || value.length > YOUTUBE_URL_MAX || /\s/.test(value)) return null;
  // A pasted link without a scheme ("youtu.be/…") is read as https.
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;

  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null = null;
  if (host === "youtu.be" && parts.length === 1) id = parts[0]!;
  else if (WATCH_HOSTS.has(host) && url.pathname === "/watch") id = url.searchParams.get("v");
  else if (EMBED_HOSTS.has(host) && parts.length === 2 && parts[0] === "embed") id = parts[1]!;
  if (!id || !VIDEO_ID.test(id)) return null;

  return {
    id,
    url: `https://www.youtube.com/watch?v=${id}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
  };
}
