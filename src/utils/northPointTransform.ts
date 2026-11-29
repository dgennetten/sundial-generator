/** Center of NorthPoint.svg (viewBox "0 0 920.07 1200"). */
export const NORTH_POINT_CX = 460.035;
export const NORTH_POINT_CY = 600;

/**
 * Fold the North Point's 4-part transform chain into a shorter equivalent
 * that svg2pdf.js and html2canvas can render.
 *
 * On-screen the group is:
 *   translate(tx, ty) scale(s) translate(-cx, -cy) [rotate(180 cx cy)]
 *
 * The rotate (180° about the rose center) is required so the rose's N agrees
 * with the dial's noon/north line. A previous PDF helper dropped it and kept
 * only translate+scale, which flipped N and S in PDF exports.
 *
 * svg2pdf.js still chokes on rotate(angle cx cy) in this chain (the rose
 * vanishes from the PDF). A uniform negative scale is a point reflection —
 * the same as that 180° rotate — and svg2pdf can paint it:
 *   translate(tx + cx*s, ty + cy*s) scale(-s)
 *
 * Without a rotate, the simpler form is used:
 *   translate(tx - cx*s, ty - cy*s) scale(s)
 */
export function simplifyNorthPointTransform(transform: string): string | null {
  if (
    !transform.includes('translate') ||
    !transform.includes('scale') ||
    !transform.includes('-460.035')
  ) {
    return null;
  }

  const translateMatch = transform.match(/translate\(\s*([^)]+)\)/);
  const scaleMatch = transform.match(/scale\(\s*([^)]+)\)/);
  if (!translateMatch || !scaleMatch) return null;

  const translateParts = translateMatch[1].split(/[,\s]+/).map(s => parseFloat(s.trim())).filter(n => !Number.isNaN(n));
  const scaleParts = scaleMatch[1].split(/[,\s]+/).map(s => parseFloat(s.trim())).filter(n => !Number.isNaN(n));
  if (translateParts.length < 2 || scaleParts.length < 1) return null;

  const [tx, ty] = translateParts;
  const scaleFactor = scaleParts[0];
  if (![tx, ty, scaleFactor].every(Number.isFinite)) return null;

  const rotateMatch = transform.match(/rotate\(\s*([^)]+)\)/);
  if (rotateMatch) {
    const angle = parseFloat(rotateMatch[1].trim());
    if (Number.isFinite(angle)) {
      const normalized = ((angle % 360) + 360) % 360;
      if (Math.abs(normalized - 180) < 1e-6) {
        // Bake rotate(180 cx cy) into a point reflection through the placed center.
        const finalTx = tx + NORTH_POINT_CX * scaleFactor;
        const finalTy = ty + NORTH_POINT_CY * scaleFactor;
        return `translate(${finalTx}, ${finalTy}) scale(${-scaleFactor})`;
      }
    }
    // Unusual angle: keep the rotate token (may still be dropped by svg2pdf).
    const finalTx = tx + (-NORTH_POINT_CX * scaleFactor);
    const finalTy = ty + (-NORTH_POINT_CY * scaleFactor);
    return `translate(${finalTx}, ${finalTy}) scale(${scaleFactor}) ${rotateMatch[0]}`;
  }

  const finalTx = tx + (-NORTH_POINT_CX * scaleFactor);
  const finalTy = ty + (-NORTH_POINT_CY * scaleFactor);
  return `translate(${finalTx}, ${finalTy}) scale(${scaleFactor})`;
}
