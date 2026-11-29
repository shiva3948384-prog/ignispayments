import { BrandMark } from "./icons";

/**
 * Animated brand loader.
 *
 * Replaces plain "Loading..." text everywhere: a spinning accent ring around
 * the IgnisPayments mark with a gentle pulse. Purely decorative, so the accessible
 * label lives on `role="status"` instead of visible text.
 */
export function Loader({
  label = "Loading",
  size = 26,
  block = false,
}: {
  label?: string;
  size?: number;
  block?: boolean;
}) {
  const mark = (
    <span className="loader" role="status" aria-label={label}>
      <span
        className="loader-ring"
        style={{ width: size + 16, height: size + 16 }}
      >
        <BrandMark size={size} />
      </span>
    </span>
  );

  return block ? <div className="loader-block">{mark}</div> : mark;
}