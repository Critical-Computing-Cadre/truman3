/**
 * How far down a page someone has seen, from 0 to 1: the bottom of the screen over the page's
 * height. A page that fits on the screen has been seen all the way down.
 */
export function scrollDepth(scrollTop: number, viewport: number, height: number): number {
  if (height <= viewport) {
    return 1;
  }
  return Math.min(1, Math.max(0, (scrollTop + viewport) / height));
}
