import { loadFestivalSettings } from "@/lib/cms/settings";
import { parseYouTubeUrl } from "@/lib/youtube";

/**
 * Homepage teaser video (admin-managed: Festival settings → Homepage Teaser Video). Renders nothing
 * unless a valid YouTube link is saved. The player address is built from the video id only
 * (youtube-nocookie.com), and the iframe loads lazily, so the homepage pays nothing until the
 * visitor scrolls near it. `data-home-panel` lets HomeMotion reveal it like the other panels; it
 * is fully visible without motion.
 */
export async function HomeTeaser() {
  const { homepageTeaserUrl } = await loadFestivalSettings();
  const video = parseYouTubeUrl(homepageTeaserUrl);
  if (!video) return null;

  return (
    <section data-vertical="brand" aria-labelledby="teaser-title" className="pt-16 md:pt-20">
      <div className="container-site max-w-5xl">
        <figure
          data-home-panel
          className="overflow-hidden rounded-xl border border-line bg-surface shadow-[0_24px_60px_rgb(0_0_0/0.5),0_0_48px_color-mix(in_oklab,var(--accent)_10%,transparent)]"
        >
          <div className="relative aspect-video w-full bg-surface-2">
            <iframe
              src={video.embedUrl}
              title="ASHWAMEDH 2026 teaser video (YouTube)"
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="absolute inset-0 size-full border-0"
            />
          </div>
          <figcaption className="flex flex-col gap-1 border-t border-line-subtle px-5 py-4 sm:px-6">
            <h2 id="teaser-title" className="type-title text-fg">
              Official teaser
            </h2>
            <p className="type-body-sm text-fg-muted">ASHWAMEDH 2026</p>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
