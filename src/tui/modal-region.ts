export interface ModalBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
export interface ModalRegion { readonly key: string; readonly row: number; readonly start: number; readonly end: number }

export function regionAt<T extends ModalRegion>(regions: readonly T[], x: number, y: number): T | undefined {
  const column = x - 1, row = y - 1;
  return regions.find(item => item.row === row && column >= item.start && column <= item.end);
}

export function insideBox(box: ModalBox, x: number, y: number): boolean {
  const column = x - 1, row = y - 1;
  return column >= box.left && column < box.left + box.width && row >= box.top && row < box.top + box.height;
}

export function scrolledOffset(offset: number, delta: number, total: number, page: number): number {
  const limit = Math.max(0, total - page);
  return Math.max(0, Math.min(limit, Number.isFinite(delta) ? offset + delta : delta > 0 ? limit : 0));
}
