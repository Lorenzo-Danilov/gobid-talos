export const Fragment = Symbol.for("talos.mod.ui.fragment");
export const ClientRegion = Symbol.for("talos.mod.ui.client-region");
export interface ModUiElement { readonly type: string | typeof Fragment | typeof ClientRegion; readonly props: Readonly<Record<string, unknown>> }
export type ModUiChild = ModUiElement | string | number | boolean | null | undefined | readonly ModUiChild[];
export function jsx(type: unknown, properties: Record<string, unknown> | null, key?: unknown): ModUiElement {
  const props = Object.freeze({ ...properties, ...(key !== undefined ? { key } : {}) });
  if (typeof type === "function") return type(props) as ModUiElement;
  if (type !== Fragment && type !== "Svg" && !["Box", "Text", "Button", "Input", "Select", "Markdown", "Code", "Link", "Progress", "Client", "Raster", "Image"].includes(String(type))) throw new Error("Elemento UI mod non supportato: " + String(type));
  return Object.freeze({ type: type as ModUiElement["type"], props });
}
export const jsxs = jsx;
export const jsxDEV = jsx;
const elements = Object.freeze(Object.fromEntries(["Box", "Text", "Button", "Input", "Select", "Markdown", "Code", "Link", "Progress", "Client", "Raster", "Image"].map(type => [type, (props: Record<string, unknown>) => jsx(type, props)])));
const editorElements = Object.freeze(Object.fromEntries(["Box", "Text", "Button", "Input", "Select", "Markdown", "Code", "Link", "Progress", "Image", "Svg"].map(type => [type, (props: Record<string, unknown>) => jsx(type, props)])));
export function resolveModUiElements(event: { surface?: string; component?: string }): Readonly<Record<string, (props: Record<string, unknown>) => ModUiElement>> {
  const chat=["UserMessage","AssistantMessage","ToolUse","ToolResult","InfoNotice","CommandOutput","Spinner","AskUserQuestion","ToolGroup","Placed","PromptHint","SessionMode","TurnDuration","ToolProgress","AgentRow","AbovePromptList","BesidePrompt","BesidePromptList","Underlay","UnderlayList"].includes(String(event.component));
  const pluginComponent=/^[a-z][\w-]{0,63}$/.test(String(event.component));
  if (event.surface === "vscode" && event.component === "Pane") return new Proxy(editorElements, { get(target, name) { if (typeof name === "symbol" || name === "then" || name === "toJSON") return undefined; if (Object.hasOwn(target, name)) return target[name]; throw new Error("Elemento UI mod non supportato su vscode: " + String(name)); } });
  if (event.surface !== "terminal" || !chat&&!pluginComponent&&!["Pane","AbovePrompt"].includes(String(event.component))) throw new Error("Superficie UI mod non supportata: " + String(event.surface) + "/" + String(event.component));
  const table=chat?Object.fromEntries(Object.entries(elements).filter(([name])=>["Box","Text","Code","Markdown",...(event.component==="AskUserQuestion"?["Button","Input","Select"]:[])].includes(name))):elements;
  return new Proxy(table, { get(target, name) { if (typeof name === "symbol" || name === "then" || name === "toJSON") return undefined; if (Object.hasOwn(target, name)) return target[name]; throw new Error("Elemento UI mod non supportato: " + name); } });
}
