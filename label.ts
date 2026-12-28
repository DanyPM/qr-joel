const MAX_FONT_SIZE = 40;
const MIN_FONT_SIZE = 16;
// Average glyph width of DejaVu Sans Bold, relative to the font size.
const GLYPH_WIDTH_RATIO = 0.72;

/** Font size, and text shortened if needed, that fit a label on one line. */
export function fitLabel(
  label: string,
  availableWidth: number,
): { text: string; fontSize: number } {
  const chars = Array.from(label);
  const maxChars = Math.floor(
    availableWidth / (MIN_FONT_SIZE * GLYPH_WIDTH_RATIO),
  );
  if (chars.length > maxChars)
    return {
      text: chars.slice(0, maxChars - 1).join("") + "…",
      fontSize: MIN_FONT_SIZE,
    };
  const fontSize = Math.floor(
    availableWidth / (Math.max(chars.length, 1) * GLYPH_WIDTH_RATIO),
  );
  return { text: label, fontSize: Math.min(fontSize, MAX_FONT_SIZE) };
}
