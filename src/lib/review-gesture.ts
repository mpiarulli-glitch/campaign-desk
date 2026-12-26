/** Allow small finger jitter, but never treat scrolling or dragging as a pin tap. */
export function isReviewTap(start: { x: number; y: number }, end: { x: number; y: number }): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) <= 10;
}
