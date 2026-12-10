import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { repositorySettings, type FestivalSettings } from "@/lib/festival-settings";

/** Homepage teaser video: shown only for a valid saved YouTube link, embedded from its id only. */

let settings: FestivalSettings = repositorySettings;
vi.mock("@/lib/cms/settings", () => ({ loadFestivalSettings: async () => settings }));

const render = async (homepageTeaserUrl: string | null) => {
  settings = { ...repositorySettings, homepageTeaserUrl };
  const { HomeTeaser } = await import("@/components/home/home-teaser");
  const node = await HomeTeaser();
  return node ? renderToString(node) : "";
};

beforeEach(() => {
  settings = repositorySettings;
});

describe("HomeTeaser", () => {
  it("renders nothing without a configured teaser (repository default)", async () => {
    expect(await render(null)).toBe("");
  });

  it("renders nothing for a value that is not a valid YouTube link", async () => {
    for (const bad of ["https://evil.example/embed/dQw4w9WgXcQ", "not a url", ""])
      expect(await render(bad), bad).toBe("");
  });

  it("embeds the saved video lazily from youtube-nocookie.com, with a caption", async () => {
    const markup = await render("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    const iframes = markup.match(/<iframe[^>]*>/g) ?? [];
    expect(iframes).toHaveLength(1);
    expect(iframes[0]).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"');
    expect(iframes[0]).toContain('loading="lazy"');
    expect(iframes[0]).toContain('title="ASHWAMEDH 2026 teaser video (YouTube)"');
    expect(iframes[0]).toContain("allowFullScreen");
    expect(markup).toContain('aria-labelledby="teaser-title"');
    expect(markup).toMatch(/<figcaption[^>]*>.*Official teaser/);
    expect(markup).toContain("aspect-video");
    expect(markup).toContain("rounded-xl");
  });

  it("shows a newly saved video (rendered from the current settings)", async () => {
    expect(await render("https://youtu.be/aaaaaaaaaaa")).toContain("/embed/aaaaaaaaaaa");
    expect(await render("https://www.youtube.com/watch?v=bbbbbbbbbbb")).toContain(
      "/embed/bbbbbbbbbbb",
    );
  });

  it("sits between the hero and the verticals; the other sections keep their order", () => {
    const page = readFileSync("src/app/page.tsx", "utf8");
    const order = [
      "<HomeHero />",
      "<HomeTeaser />",
      "<HomeVerticals",
      "<SchedulePanel />",
      "<CulturalNightBand",
      "<VenueMap",
    ].map((tag) => page.indexOf(tag));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
