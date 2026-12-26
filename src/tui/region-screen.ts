import { insideBox, regionAt, scrolledOffset, type ModalBox, type ModalRegion } from "./modal-region.js";

export abstract class RegionScreen<Action> {
  readonly capturesPointer = true;
  protected offset = 0;
  protected page = 1;
  protected total = 0;
  protected focus = -1;
  protected hover: string | undefined;
  protected regions: (ModalRegion & { readonly action: Action })[] = [];
  protected box: ModalBox = { left: 0, top: 0, width: 0, height: 0 };

  protected abstract run(action: Action): "close" | void;
  protected abstract dismiss(): void;

  scroll(delta: number): void {
    this.offset = scrolledOffset(this.offset, delta, this.total, this.page);
  }

  pointer(x: number, y: number, press: boolean): boolean {
    const region = regionAt(this.regions, x, y);
    const changed = region?.key !== this.hover;
    this.hover = region?.key;
    if (!press) return changed;
    if (!region && !insideBox(this.box, x, y)) { this.dismiss(); return true; }
    if (region && this.run(region.action) === "close") this.dismiss();
    return true;
  }
}
