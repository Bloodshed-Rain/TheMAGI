import { useEffect, useState, type CSSProperties } from "react";
import { useReducedMotion } from "framer-motion";
import { CHARACTER_ANIMATIONS, CHARACTER_IMAGE_URLS } from "../characterMeta";

/** How many times an animated wireframe's mask is stacked (see CharacterCardImage). */
const LOOP_MASK_LAYERS = 3;

/**
 * The loop's URL once the browser has it decoded, otherwise null. The caller
 * shows the poster until then, so the figure never blinks out while a
 * multi-megabyte file loads, and a loop nobody asked for is never fetched.
 */
function useLoadedLoop(loop: string | undefined, wanted: boolean): string | null {
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => {
    if (!loop || !wanted) return;
    let cancelled = false;
    const img = new Image();
    img.src = loop;
    img.decode().then(
      () => {
        if (!cancelled) setLoaded(loop);
      },
      () => {
        // The poster stays up; a loop that cannot be decoded is not an error worth surfacing.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [loop, wanted]);
  return wanted && loaded === loop ? loaded : null;
}

/** Character wireframe art: the image is a mask over a flat color (falls back to nothing when a character has no art). */
export function CharacterCardImage({
  character,
  variant = "bg",
  color,
  idle = false,
  scanColor,
  playing,
}: {
  character: string;
  variant?: "bg" | "portrait";
  color?: string;
  /**
   * Wireframe idle: a ring of color radiates out through the wires (always on for the
   * hero portrait, on hover for a tile). Needs a positioned parent, which the
   * hero stage and the character tiles are.
   */
  idle?: boolean;
  /** Color of the ring's leading edge; defaults to white (dark text in Light). */
  scanColor?: string;
  /**
   * Whether an animated wireframe plays its loop. Defaults to always for the
   * portrait and never for a tile, which passes true while it is hovered or
   * focused so the grid never runs every loop at once.
   */
  playing?: boolean;
}) {
  const animation = CHARACTER_ANIMATIONS[character];
  const reduceMotion = useReducedMotion();
  const still = CHARACTER_IMAGE_URLS[character];
  const wantsLoop = (playing ?? variant === "portrait") && !reduceMotion;
  const loop = useLoadedLoop(animation?.loop, wantsLoop);
  const src = loop ?? animation?.poster ?? still;
  if (!src) return null;
  const className = variant === "portrait" ? "char-hero-portrait" : "char-card-bg-img";
  // The animated exports are drawn with hairlines that are mostly partial alpha,
  // so the mask is stacked: layers add, which firms the wires up without
  // touching the file. The stills are already drawn at full weight.
  const layers = Array.from({ length: animation ? LOOP_MASK_LAYERS : 1 }, () => `url(${src})`).join(", ");
  const mask: CSSProperties = { WebkitMaskImage: layers, maskImage: layers };
  return (
    <>
      <div className={className} style={{ ...mask, backgroundColor: color ?? "var(--text)" }} aria-hidden />
      {idle && (
        // The art is a mask over a flat color, so color painted behind the same
        // mask only shows on the wires. It is a separate layer so the glow
        // filter on the art above is not redrawn on every frame of the sweep.
        <div
          className={`wire-scan-mask wire-scan-mask--${variant}`}
          style={{ ...mask, ...(scanColor ? { "--wire-scan": scanColor } : {}) } as CSSProperties}
          aria-hidden
        >
          <span className="wire-scan" />
        </div>
      )}
    </>
  );
}
