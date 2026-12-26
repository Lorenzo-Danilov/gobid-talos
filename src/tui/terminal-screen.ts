export interface ScreenKey {
  readonly name?: string;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly shift?: boolean;
}

export interface ScreenPointer { readonly type: "down" | "move" | "up"; readonly button?: "left" | "middle" | "right"; readonly shift?:true; readonly alt?:true; readonly ctrl?:true }

export interface TerminalScreen {
  graphics?():readonly import("./terminal-graphics.js").TerminalImage[];
  readonly capturesPointer?:boolean;
  dispose?(): void;
  render(width: number, height: number): readonly string[];
  key(text: string, key: ScreenKey): "close" | void;
  scroll(delta: number): void;
  scrollHorizontal?(direction: -1 | 1): void;
  paste?(text: string): void;
  pointerEvent?(x:number,y:number,event:ScreenPointer):boolean;
  pointer?(x: number, y: number, press: boolean): boolean;
}
