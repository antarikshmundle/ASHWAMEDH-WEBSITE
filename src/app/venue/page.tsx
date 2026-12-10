import type { Metadata } from "next";
import { VenueMap } from "@/components/sections/venue-map";

export const metadata: Metadata = {
  title: "Venue",
  alternates: { canonical: "/venue" },
};

/**
 * Venue / campus map (reference panel 08). No pins, labels or legend of our own (OD-06); the
 * approved exception is the existing PCE Campus Navigator — embedded in the map and opened in full
 * from the map's own "Open Campus Navigator" action (owner request 2026-12-09).
 */
export default function VenuePage() {
  return (
    <div data-vertical="brand" className="container-site pt-8 pb-16 lg:pt-12 lg:pb-24">
      <VenueMap headingAs="h1" />
    </div>
  );
}
