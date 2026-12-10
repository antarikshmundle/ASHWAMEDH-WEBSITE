import type { CSSProperties, ReactNode } from "react";

/**
 * Hero environment (reference panel 01, homepage only): a cinematic night over an abstract city —
 * deep sky with a faint dusk band, a fine blueprint grid, stars, slow cloud bands, a hazy far skyline
 * with drafting linework, the lit mid skyline, dark foreground silhouettes at both edges, a few
 * drifting particles and low ground fog. Abstract shapes only: not the PCE
 * campus, no people or crowds (D5). No glows, rays or flames: the depth comes from layering.
 *
 * Motion lives in components/home/hero-motion.tsx (GSAP). Each depth layer is nested boxes —
 * `data-depth` (scroll parallax) › `data-layer-intro` (entrance) › `data-layer-pointer` (desktop
 * pointer drift) — so the three motions never fight over one transform. Without JavaScript or under
 * reduced motion the scene is simply static.
 */

const sky: CSSProperties = {
  background: [
    "radial-gradient(70% 20% at 50% 77%, rgb(178 116 84 / 0.13) 0%, transparent 75%)",
    "linear-gradient(to bottom, #03060c 0%, #060e1d 36%, #0b1528 60%, #151a29 77%, #080a10 100%)",
  ].join(", "),
};

/** Soft, cool cloud bands (drift horizontally). */
const clouds: CSSProperties = {
  background: [
    "radial-gradient(28% 9% at 22% 30%, rgb(132 150 182 / 0.08) 0%, transparent 100%)",
    "radial-gradient(34% 8% at 70% 22%, rgb(132 150 182 / 0.07) 0%, transparent 100%)",
    "radial-gradient(40% 10% at 46% 46%, rgb(132 150 182 / 0.05) 0%, transparent 100%)",
  ].join(", "),
};

/** Low fog lying over the streets (drifts). */
const fog: CSSProperties = {
  background:
    "linear-gradient(to bottom, transparent 0%, rgb(120 138 168 / 0.08) 50%, rgb(8 12 20 / 0.7) 100%)",
};

const vignette: CSSProperties = {
  background:
    "linear-gradient(to bottom, rgb(3 6 11 / 0.65) 0%, transparent 24%), radial-gradient(130% 95% at 50% 55%, transparent 60%, rgb(3 6 11 / 0.6) 100%)",
};

export function HeroBackdrop() {
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden">
      <div className="absolute inset-0" style={sky} />

      {/* Blueprint grid: two scales of fine lines, faded toward the edges */}
      <Layer depth="grid">
        <div className="hero-blueprint absolute inset-0" />
      </Layer>

      <Layer depth="stars">
        <svg
          viewBox="0 0 1440 800"
          preserveAspectRatio="xMidYMin slice"
          className="absolute inset-0 h-full w-full"
        >
          <g className="fill-fg-secondary">
            {STARS.map(([x, y, r, o]) => (
              <circle key={`${x}-${y}`} data-star cx={x} cy={y} r={r} fillOpacity={o} />
            ))}
          </g>
        </svg>
      </Layer>

      <Layer depth="clouds">
        <div data-clouds className="absolute -inset-x-[20%] inset-y-0" style={clouds} />
      </Layer>

      {/* Far: hazy skyline across the whole width */}
      <Layer depth="far">
        <svg
          viewBox="0 0 1440 800"
          preserveAspectRatio="xMidYMax slice"
          className="absolute inset-x-0 bottom-0 h-[62%] w-full lg:h-full"
        >
          <path d={skylinePath(HAZE, 800)} fill="#0c1524" />
          <path
            d={skylinePath(HAZE, 800)}
            fill="none"
            className="stroke-line-strong"
            strokeOpacity="0.35"
            strokeWidth="1"
          />
        </svg>
        <div className="absolute inset-x-0 bottom-[16%] h-[26%] bg-gradient-to-b from-transparent via-[rgb(120_138_168/0.06)] to-transparent" />
      </Layer>

      {/* Drafting linework over the far skyline */}
      <Layer depth="lines">
        <Linework />
      </Layer>

      {/* Mid: lit skyline */}
      <Layer depth="mid">
        {/* Desktop / landscape (lg+): the full skyline, centre kept low for the logo and CTA. */}
        <svg
          viewBox="0 0 1440 800"
          preserveAspectRatio="xMidYMax slice"
          className="absolute inset-0 h-full w-full max-lg:hidden"
        >
          <SkylineArt gradientId="hero-far" far={FAR_TALL} near={NEAR_TALL} />
        </svg>

        {/* Portrait / tablet (< lg): one wide skyline sliced by height would show only the flat centre.
          Each half shows its own edge of the same skyline instead, so the towers frame the content;
          shorter on short screens so no tower reaches the CTA. The halves overlap by 1 px so an odd
          viewport width leaves no anti-aliased hairline at the centre. */}
        <svg
          viewBox="0 0 720 800"
          preserveAspectRatio="xMinYMax slice"
          className="absolute bottom-0 left-0 h-[72%] w-[calc(50%+1px)] md:h-[64%] lg:hidden [@media(max-height:700px)]:h-[60%]"
        >
          <SkylineArt gradientId="hero-far-left" far={FAR} near={NEAR} />
        </svg>
        <svg
          viewBox="720 0 720 800"
          preserveAspectRatio="xMaxYMax slice"
          className="absolute right-0 bottom-0 h-[72%] w-[calc(50%+1px)] md:h-[64%] lg:hidden [@media(max-height:700px)]:h-[60%]"
        >
          <SkylineArt gradientId="hero-far-right" far={FAR} near={NEAR} />
        </svg>
      </Layer>

      {/* Near: dark foreground silhouettes at both edges (short on phones, below the CTA) */}
      <Layer depth="near">
        <svg
          viewBox="0 0 420 800"
          preserveAspectRatio="xMinYMax meet"
          className="absolute bottom-0 left-0 aspect-[420/800] h-[32%] md:h-[50%] lg:h-[66%] [@media(max-height:700px)]:h-[28%]"
        >
          <ForegroundBlock d={FG_LEFT} lights={FG_LEFT_LIGHTS} />
        </svg>
        <svg
          viewBox="0 0 420 800"
          preserveAspectRatio="xMaxYMax meet"
          className="absolute right-0 bottom-0 aspect-[420/800] h-[32%] md:h-[50%] lg:h-[66%] [@media(max-height:700px)]:h-[28%]"
        >
          <ForegroundBlock d={FG_RIGHT} lights={FG_RIGHT_LIGHTS} />
        </svg>
      </Layer>

      <div className="absolute inset-0">
        {PARTICLES.map(([left, top, size, opacity]) => (
          <span
            key={`${left}-${top}`}
            data-particle
            className="hero-particle max-md:[&:nth-child(even)]:hidden"
            style={{ left: `${left}%`, top: `${top}%`, width: size, height: size, opacity }}
          />
        ))}
      </div>
      <div data-fog className="absolute -inset-x-[10%] bottom-0 h-[30%]" style={fog} />
      <div className="absolute inset-0" style={vignette} />
      <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-base to-transparent" />
      {/* Entrance curtain: shown only while the GSAP intro can run (globals.css), faded by it. */}
      <div data-curtain className="hero-curtain absolute inset-0 bg-base" />
    </div>
  );
}

/**
 * Drafting linework over the far skyline (viewBox 0 0 1440 800): a horizon datum with ruler ticks,
 * perspective lines toward a vanishing point and two dimension lines. Masked out in the centre so
 * the mark, type and CTA stay clean; `data-draw` paths are drawn in by the GSAP entrance
 * (pathLength 1). Without motion they are simply shown.
 */
function Linework() {
  const vp = { x: 720, y: 548 };
  const ticks = Array.from({ length: 37 }, (_, i) => i * 40);
  return (
    <svg
      viewBox="0 0 1440 800"
      preserveAspectRatio="xMidYMax slice"
      className="absolute inset-x-0 bottom-0 h-[62%] w-full lg:h-full"
    >
      <defs>
        <linearGradient id="hero-lines-fade" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="white" stopOpacity="0" />
          <stop offset="0.08" stopColor="white" stopOpacity="1" />
          <stop offset="0.3" stopColor="white" stopOpacity="1" />
          <stop offset="0.4" stopColor="white" stopOpacity="0" />
          <stop offset="0.6" stopColor="white" stopOpacity="0" />
          <stop offset="0.7" stopColor="white" stopOpacity="1" />
          <stop offset="0.92" stopColor="white" stopOpacity="1" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id="hero-lines-mask">
          <rect width="1440" height="800" fill="url(#hero-lines-fade)" />
        </mask>
      </defs>
      <g
        mask="url(#hero-lines-mask)"
        fill="none"
        className="stroke-line-control"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      >
        <path data-draw pathLength={1} d={`M0 ${vp.y} H1440`} strokeOpacity="0.4" />
        <path
          d={ticks.map((x) => `M${x} ${vp.y} v${x % 200 === 0 ? -14 : -6}`).join(" ")}
          strokeOpacity="0.35"
        />
        {[-900, -420, -60, 1500, 1860, 2340].map((x) => (
          <path
            key={x}
            data-draw
            pathLength={1}
            d={`M${vp.x} ${vp.y} L${x} 800`}
            strokeOpacity="0.22"
          />
        ))}
        {[200, 1240].map((x) => (
          <path
            key={x}
            data-draw
            pathLength={1}
            d={`M${x - 8} 250 H${x + 8} M${x} 250 V${vp.y - 24} M${x - 8} ${vp.y - 24} H${x + 8}`}
            strokeOpacity="0.28"
          />
        ))}
      </g>
    </svg>
  );
}

/** Drifting particles: left %, top %, size px, opacity (cool, tiny; GSAP drifts them). */
const PARTICLES: [number, number, number, number][] = [
  [8, 34, 2, 0.5],
  [16, 58, 1.5, 0.4],
  [24, 22, 2.5, 0.35],
  [31, 46, 1.5, 0.45],
  [38, 70, 2, 0.3],
  [44, 16, 1.5, 0.35],
  [57, 18, 2, 0.4],
  [63, 64, 1.5, 0.3],
  [69, 30, 2.5, 0.35],
  [76, 52, 1.5, 0.45],
  [83, 24, 2, 0.4],
  [90, 62, 1.5, 0.35],
  [12, 78, 2, 0.3],
  [88, 80, 2, 0.3],
];

/**
 * One depth layer: scroll parallax › entrance › pointer drift (see the file comment). The pointer
 * box bleeds 32 px past the sides so the drift never exposes an edge.
 */
function Layer({ depth, children }: { depth: string; children: ReactNode }) {
  return (
    <div data-depth={depth} className="absolute inset-0">
      <div data-layer-intro className="absolute inset-0">
        <div data-layer-pointer className="absolute -inset-x-8 -inset-y-4">
          <div className="absolute inset-x-8 inset-y-4">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** Lit mid skyline (viewBox 0 0 1440 800). Every fourth window is `data-twinkle` (GSAP). */
function SkylineArt({
  gradientId,
  far,
  near,
}: {
  gradientId: string;
  far: Building[];
  near: Building[];
}) {
  return (
    <>
      <defs>
        {/* Buildings sit just above the sky's value so their lit windows feel grounded. */}
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0d1a2c" />
          <stop offset="100%" stopColor="#05090f" />
        </linearGradient>
      </defs>
      <path d={skylinePath(far, 800)} fill={`url(#${gradientId})`} />
      <path
        d={skylinePath(far, 800)}
        fill="none"
        className="stroke-line-strong"
        strokeOpacity="0.55"
        strokeWidth="1"
      />
      <g className="fill-ember" fillOpacity="0.55">
        {windowsFor(far).map(([x, y], i) => (
          <rect
            key={`${x}-${y}`}
            data-twinkle={i % 4 === 0 ? "" : undefined}
            x={x}
            y={y}
            width="5"
            height="4"
            rx="0.5"
          />
        ))}
      </g>
      <path d={skylinePath(near, 800)} fill="#03060b" />
      <path
        d={skylinePath(near, 800)}
        fill="none"
        className="stroke-line-strong"
        strokeOpacity="0.4"
        strokeWidth="1"
      />
    </>
  );
}

/** One foreground silhouette: near-black body, a cool rim along the outline, a few lit windows. */
function ForegroundBlock({ d, lights }: { d: string; lights: [number, number][] }) {
  return (
    <>
      <path d={d} fill="#020306" />
      <path
        d={d}
        fill="none"
        className="stroke-line-control"
        strokeOpacity="0.45"
        strokeWidth="1.25"
      />
      <g className="fill-ember" fillOpacity="0.5">
        {lights.map(([x, y]) => (
          <rect key={`${x}-${y}`} data-twinkle x={x} y={y} width="6" height="5" rx="0.5" />
        ))}
      </g>
    </>
  );
}

/** Left edge: stepped block, a spired tower, a domed hall, low wall (viewBox 0 0 420 800). */
const FG_LEFT =
  "M0 800 L0 300 L40 300 L40 280 L96 280 L96 360 L120 360 L120 250 L132 250 L132 214 L148 150 L164 214 L164 250 L176 250 L176 430 L196 430 Q248 352 300 430 L300 520 L340 520 L340 566 L420 566 L420 800 Z";
const FG_LEFT_LIGHTS: [number, number][] = [
  [14, 330],
  [58, 312],
  [58, 372],
  [134, 280],
  [150, 320],
  [210, 470],
  [262, 470],
  [356, 600],
];
/** Right edge: tall slab, tank, antenna block, domed hall, low wall (viewBox 0 0 420 800). */
const FG_RIGHT =
  "M420 800 L420 230 L380 230 L380 260 L340 260 L340 330 L304 330 L304 312 L286 312 L286 330 L270 330 L270 380 L246 380 L246 292 L242 292 L242 380 L200 380 L200 470 L180 470 Q140 400 100 470 L100 560 L0 560 L0 800 Z";
const FG_RIGHT_LIGHTS: [number, number][] = [
  [398, 270],
  [356, 292],
  [356, 352],
  [306, 360],
  [222, 420],
  [150, 500],
  [60, 600],
];

const STARS: [number, number, number, number][] = [
  [80, 60, 1.2, 0.6],
  [210, 130, 0.8, 0.4],
  [340, 50, 1, 0.5],
  [470, 170, 0.8, 0.35],
  [560, 80, 1.3, 0.6],
  [690, 40, 0.9, 0.4],
  [820, 120, 1.1, 0.5],
  [960, 60, 0.8, 0.45],
  [1080, 150, 1.2, 0.5],
  [1190, 70, 0.9, 0.4],
  [1310, 130, 1.1, 0.55],
  [1400, 40, 0.8, 0.35],
  [140, 240, 0.8, 0.3],
  [620, 250, 0.7, 0.3],
  [1250, 260, 0.8, 0.3],
  [900, 230, 0.7, 0.25],
  [380, 300, 0.7, 0.25],
  [1020, 330, 0.6, 0.2],
  [40, 180, 0.7, 0.3],
  [300, 210, 0.9, 0.35],
  [520, 320, 0.6, 0.2],
  [760, 300, 0.7, 0.25],
  [1140, 300, 0.7, 0.25],
  [1360, 220, 0.9, 0.35],
];

/**
 * Abstract skyline (not the PCE campus). Each entry is one building:
 * x, width, roof height (y of the main roofline) and a roof variation.
 * Buildings stay low in the centre so the logo and CTA keep a clear field.
 */
type Roof = "flat" | "step" | "pitch" | "dome" | "antenna" | "tank";
type Building = { x: number; w: number; top: number; roof: Roof };

const FAR: Building[] = [
  { x: 0, w: 64, top: 560, roof: "flat" },
  { x: 64, w: 58, top: 520, roof: "tank" },
  { x: 122, w: 46, top: 548, roof: "pitch" },
  { x: 168, w: 74, top: 500, roof: "step" },
  { x: 242, w: 40, top: 535, roof: "flat" },
  { x: 282, w: 62, top: 470, roof: "antenna" },
  { x: 344, w: 52, top: 515, roof: "dome" },
  { x: 396, w: 70, top: 545, roof: "step" },
  { x: 466, w: 60, top: 596, roof: "pitch" },
  { x: 526, w: 90, top: 618, roof: "flat" },
  { x: 616, w: 70, top: 628, roof: "tank" },
  { x: 686, w: 80, top: 634, roof: "flat" },
  { x: 766, w: 66, top: 626, roof: "pitch" },
  { x: 832, w: 88, top: 616, roof: "flat" },
  { x: 920, w: 60, top: 590, roof: "dome" },
  { x: 980, w: 66, top: 540, roof: "step" },
  { x: 1046, w: 52, top: 512, roof: "tank" },
  { x: 1098, w: 44, top: 548, roof: "flat" },
  { x: 1142, w: 70, top: 482, roof: "antenna" },
  { x: 1212, w: 56, top: 520, roof: "pitch" },
  { x: 1268, w: 68, top: 452, roof: "step" },
  { x: 1336, w: 48, top: 530, roof: "dome" },
  { x: 1384, w: 56, top: 556, roof: "flat" },
];

const NEAR: Building[] = [
  { x: 0, w: 96, top: 650, roof: "step" },
  { x: 96, w: 70, top: 672, roof: "pitch" },
  { x: 166, w: 104, top: 640, roof: "flat" },
  { x: 270, w: 60, top: 662, roof: "tank" },
  { x: 330, w: 110, top: 690, roof: "flat" },
  { x: 440, w: 140, top: 708, roof: "pitch" },
  { x: 580, w: 150, top: 716, roof: "flat" },
  { x: 730, w: 140, top: 712, roof: "step" },
  { x: 870, w: 150, top: 706, roof: "flat" },
  { x: 1020, w: 90, top: 680, roof: "pitch" },
  { x: 1110, w: 80, top: 646, roof: "tank" },
  { x: 1190, w: 84, top: 664, roof: "flat" },
  { x: 1274, w: 72, top: 636, roof: "step" },
  { x: 1346, w: 94, top: 660, roof: "pitch" },
];

/**
 * Desktop skyline: side buildings lifted (up to 150 / 80 units at the outer edges, tapering to 0
 * by the centre third) so towers frame the content as in the reference; the centre stays low.
 */
const lift = (b: Building, max: number) => {
  const cx = b.x + b.w / 2;
  const edge = cx < 480 ? (480 - cx) / 480 : cx > 960 ? (cx - 960) / 480 : 0;
  return { ...b, top: Math.round(b.top - max * edge) };
};
const FAR_TALL = FAR.map((b) => lift(b, 150));
const NEAR_TALL = NEAR.map((b) => lift(b, 80));

/** Hazy far skyline: deterministic varied buildings across the full width, lower in the centre. */
const HAZE: Building[] = (() => {
  const out: Building[] = [];
  const roofs: Roof[] = ["flat", "pitch", "flat", "dome", "step", "antenna", "flat", "tank"];
  let seed = 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (let x = 0; x < 1440;) {
    const w = 28 + Math.round(rnd() * 44);
    const centre = Math.abs(x + w / 2 - 720) / 720;
    out.push({
      x,
      w,
      top: Math.round(470 + (1 - centre) * 70 - rnd() * 40),
      roof: roofs[Math.floor(rnd() * roofs.length)] ?? "flat",
    });
    x += w;
  }
  return out;
})();

/** Outline of one roof, left → right, starting at (x, top). */
function roofSegment({ x, w, top, roof }: Building): string {
  const r = x + w;
  const mid = x + w / 2;
  switch (roof) {
    case "step": {
      const inset = Math.round(w * 0.22);
      return `L${x} ${top + 14} L${x + inset} ${top + 14} L${x + inset} ${top} L${r - inset} ${top} L${r - inset} ${top + 14} L${r} ${top + 14}`;
    }
    case "pitch":
      return `L${x} ${top + 10} L${mid} ${top - 8} L${r} ${top + 10}`;
    case "dome":
      return `L${x} ${top + 6} Q${mid} ${top - 22} ${r} ${top + 6}`;
    case "antenna":
      return `L${x} ${top} L${mid - 1} ${top} L${mid - 1} ${top - 38} L${mid + 1} ${top - 38} L${mid + 1} ${top} L${r} ${top}`;
    case "tank":
      return `L${x} ${top} L${x + 10} ${top} L${x + 10} ${top - 12} L${x + 26} ${top - 12} L${x + 26} ${top} L${r} ${top}`;
    default:
      return `L${x} ${top} L${r} ${top}`;
  }
}

function skylinePath(buildings: Building[], floor: number): string {
  const first = buildings[0];
  const last = buildings[buildings.length - 1];
  if (!first || !last) return "";
  return `M${first.x} ${floor} ${buildings.map(roofSegment).join(" ")} L${last.x + last.w} ${floor} Z`;
}

/** Window lights placed only inside building bodies (deterministic, sparse). */
function windowsFor(buildings: Building[]): [number, number][] {
  const lights: [number, number][] = [];
  buildings.forEach((b, i) => {
    // Keep the centre (behind the CTA) free of lights.
    if (b.x > 440 && b.x < 1000) return;
    const bodyTop = b.top + (b.roof === "step" ? 22 : 16);
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < Math.floor((b.w - 12) / 12); col++) {
        if ((i * 7 + row * 5 + col * 3) % 6 !== 0) continue;
        const y = bodyTop + row * 14;
        if (y > 640) continue;
        lights.push([b.x + 8 + col * 12, y]);
      }
    }
  });
  return lights;
}
