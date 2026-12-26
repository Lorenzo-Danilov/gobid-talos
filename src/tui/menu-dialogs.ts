import { tr } from "./i18n.js";
import { selectOption } from "./selector.js";

export type MenuFrame = Omit<Parameters<typeof selectOption<unknown>>[0], "title" | "options">;

export async function showMessage(frame: MenuFrame, title: string, detail: string, choose: typeof selectOption = selectOption): Promise<void> {
  await choose<unknown>({ ...frame, title, messageView: true, initialDetails: true, options: [{ label: "", detail, value: "close" }] });
}

export async function askConfirm(frame: MenuFrame, title: string, detail: string, accept: string): Promise<boolean> {
  const choice = await selectOption<unknown>({ ...frame, title, initialDetails: true, options: [
    { label: accept, detail, value: true }, { label: tr("Annulla", "Cancel"), detail: "", value: false },
  ] });
  return choice?.value === true;
}
