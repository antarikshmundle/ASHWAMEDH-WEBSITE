import { describe, expect, it } from "vitest";
import { parseYouTubeUrl } from "@/lib/youtube";

/** Homepage teaser: YouTube link validation and normalization. */

const ID = "dQw4w9WgXcQ";
const CANONICAL = {
  id: ID,
  url: `https://www.youtube.com/watch?v=${ID}`,
  embedUrl: `https://www.youtube-nocookie.com/embed/${ID}`,
};

describe("parseYouTubeUrl", () => {
  it("accepts watch, youtu.be and embed links and normalizes them", () => {
    for (const input of [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/watch?feature=share&v=${ID}&t=42s`,
      `http://www.youtube.com/watch?v=${ID}`,
      `www.youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}`,
      `https://youtu.be/${ID}?si=AbCdEf&t=10`,
      `youtu.be/${ID}`,
      `https://www.youtube.com/embed/${ID}`,
      `https://www.youtube.com/embed/${ID}?start=5`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `  https://WWW.YouTube.com/watch?v=${ID}  `,
    ])
      expect(parseYouTubeUrl(input), input).toEqual(CANONICAL);
  });

  it("rejects other hosts, look-alikes and arbitrary iframe URLs", () => {
    for (const input of [
      null,
      undefined,
      "",
      "   ",
      "https://vimeo.com/123456789",
      `https://www.youtube.com.evil.example/watch?v=${ID}`,
      `https://evil.example/embed/${ID}`,
      `https://evilyoutube.com/watch?v=${ID}`,
      `https://youtu.be.evil.example/${ID}`,
      `https://user:pass@www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com:8443/watch?v=${ID}`,
      `javascript:alert(1)//youtu.be/${ID}`,
      `data:text/html,<iframe src="https://www.youtube.com/embed/${ID}">`,
      `<iframe src="https://www.youtube.com/embed/${ID}"></iframe>`,
      `ftp://youtu.be/${ID}`,
    ])
      expect(parseYouTubeUrl(input), String(input)).toBeNull();
  });

  it("rejects malformed or missing video ids and unsupported paths", () => {
    for (const input of [
      "https://www.youtube.com/watch",
      "https://www.youtube.com/watch?v=",
      "https://www.youtube.com/watch?v=short",
      `https://www.youtube.com/watch?v=${ID}x`,
      `https://www.youtube.com/watch?v=${ID.slice(0, 10)}!`,
      `https://youtu.be/${ID}/extra`,
      "https://youtu.be/",
      `https://www.youtube.com/embed/${ID}/x`,
      `https://www.youtube.com/v/${ID}`,
      `https://www.youtube.com/channel/${ID}`,
      `https://www.youtube.com/playlist?list=${ID}`,
      `https://www-youtube-nocookie.com/watch?v=${ID}`,
      `https://www.youtube-nocookie.com/watch?v=${ID}`,
      `https://www.youtube.com/watch?v=${ID} extra`,
      `https://www.youtube.com/watch?v=${ID}&x=${"a".repeat(300)}`,
    ])
      expect(parseYouTubeUrl(input), input).toBeNull();
  });
});
