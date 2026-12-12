import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import VenuePage from "@/app/venue/page";
import { VenueMap } from "@/components/sections/venue-map";
import { venue } from "@/data/venue";

const anchorsIn = (html: string) => [...html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/g)];
const accessibleName = (inner: string) =>
  inner.replace(/<svg\b.*?<\/svg>/g, "").replace(/<[^>]+>/g, "");
const navigatorLinks = (html: string) =>
  anchorsIn(html).filter(([, attrs]) => attrs?.includes(`href="${venue.campusNavigatorUrl}"`));
const venueLinks = (html: string) =>
  anchorsIn(html).filter(([, attrs]) => attrs?.includes('href="/venue"'));
const iframesIn = (html: string) => html.match(/<iframe\b[^>]*>/g) ?? [];

/** The embedded Campus Navigator: only the deployed app, lazy, named, with what it needs. */
function expectNavigatorFrame(html: string) {
  const frames = iframesIn(html);
  expect(frames).toHaveLength(1);
  const frame = frames[0]!;
  expect(frame).toContain(`src="${venue.campusNavigatorUrl}"`);
  expect(frame).toContain(`title="${venue.campusNavigatorTitle}"`);
  expect(venue.campusNavigatorTitle.trim()).not.toBe("");
  expect(frame).toContain('loading="lazy"');
  expect(frame).toContain('allow="geolocation; clipboard-write; fullscreen"');
  expect(frame).toMatch(/\ballowFullScreen=""/);
  expect(frame).toContain('referrerPolicy="strict-origin-when-cross-origin"');
  // Fills a responsive box; not sandboxed (the Navigator opens Google Maps in a new tab).
  expect(frame).toContain("absolute inset-0 size-full");
  expect(frame).not.toContain("sandbox");
  expect(html).toMatch(/aspect-\[3\/4\][^"]*sm:aspect-\[16\/9\][^"]*lg:aspect-\[21\/9\]/);
}

/** "Open Campus Navigator": once, the primary button, after the frame, opening in a new tab. */
function expectPrimaryNavigatorCta(html: string) {
  expect(venue.campusNavigatorUrl).toBe("https://pce-campus-navigator.vercel.app");
  const links = navigatorLinks(html);
  expect(links).toHaveLength(1);
  const [[, attrs = "", inner = ""] = []] = links;
  expect(attrs).toContain('target="_blank"');
  expect(attrs).toContain('rel="noopener noreferrer"');
  expect(attrs).toContain("bg-accent-strong"); // primary treatment
  expect(attrs).toContain("h-12");
  expect(accessibleName(inner)).toBe("Open Campus Navigator(opens in new tab)");
  expect(html.indexOf("<iframe")).toBeLessThan(html.indexOf(`href="${venue.campusNavigatorUrl}"`));
}

/** No placeholder status, fallback warning or caption under the map. */
function expectNoPlaceholderCopy(html: string) {
  expect(html).not.toContain("Venue details coming soon.");
  expect(html).not.toContain("Map not loading?");
  expect(html).not.toContain("<figcaption");
}

describe("/venue — Campus Navigator embed and primary action (OD-06 exception)", () => {
  const html = renderToStaticMarkup(<VenuePage />);

  it("embeds the real Campus Navigator under the page heading", () => {
    expect(html).toMatch(/<h1\b[^>]*>Campus Map<\/h1>/);
    expectNavigatorFrame(html);
    expect(html.indexOf("Campus Map</h1>")).toBeLessThan(html.indexOf("<iframe"));
  });

  it("offers Open Campus Navigator once, as the primary action in a new tab", () => {
    expectPrimaryNavigatorCta(html);
  });

  it("does not link to itself (no View Campus Map) and shows no placeholder copy", () => {
    expect(venueLinks(html)).toHaveLength(0);
    expect(html).not.toContain("View Campus Map");
    expectNoPlaceholderCopy(html);
    expect(anchorsIn(html)).toHaveLength(1); // only the Navigator
  });
});

describe("homepage Campus Map preview (VenueMap showLink)", () => {
  const html = renderToStaticMarkup(<VenueMap showLink />);

  it("embeds the same Campus Navigator frame under an h2", () => {
    expect(html).toMatch(/<h2\b[^>]*id="venue-title"[^>]*>Campus Map<\/h2>/);
    expectNavigatorFrame(html);
  });

  it("primary Open Campus Navigator, then View Campus Map to /venue (same height, same tab)", () => {
    expectPrimaryNavigatorCta(html);
    const toVenue = venueLinks(html);
    expect(toVenue).toHaveLength(1);
    const [[, attrs = "", inner = ""] = []] = toVenue;
    expect(accessibleName(inner)).toBe("View Campus Map");
    expect(attrs).not.toContain('target="_blank"');
    expect(attrs).toContain("h-12"); // matches the primary button height
    expect(attrs).toContain("border-line-control"); // secondary treatment
    expect(html.indexOf(`href="${venue.campusNavigatorUrl}"`)).toBeLessThan(
      html.indexOf('href="/venue"'),
    );
    expectNoPlaceholderCopy(html);
  });

  it("without showLink only the Navigator action is rendered", () => {
    const plain = renderToStaticMarkup(<VenueMap />);
    expectNavigatorFrame(plain);
    expectPrimaryNavigatorCta(plain);
    expect(venueLinks(plain)).toHaveLength(0);
    expect(anchorsIn(plain)).toHaveLength(1);
  });
});
