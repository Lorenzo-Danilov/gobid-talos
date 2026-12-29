import { currentToolName } from "../core/former-names.js";
import type { RegisteredTool, Tool, ToolDef } from "../core/types.js";
import { MiddlewareRegistry } from "../extensions/middleware.js";
import { isToolVisibleToModel, toolInputSchema } from "../mcp/protocol.js";
import { randomBytes } from "node:crypto";
import { NATIVE_CALL_TOOLS, PROTOCOL_TOOLS } from "./capabilities.js";

export interface ToolRegistryOptions {
  readonly canRegister?: (name: string) => boolean;
  readonly directTools?: ReadonlySet<string>;
  readonly compact?: boolean;
  readonly neverDefer?: boolean;
  readonly parent?: ToolRegistry;
  readonly denied?: ReadonlySet<string>;
}

export interface ToolScope {
  readonly allow?: readonly string[];
  readonly deny?: readonly string[];
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly deferred = new Set<string>();
  private readonly descriptionLoaded = new Set<string>();
  private readonly descriptionPlacements = new Map<string, boolean>();
  private readonly baselineDeferred = new Set<string>();
  private phase: string | undefined;
  private definitions: readonly ToolDef[] | null = null;
  private deferredDefinitions: readonly ToolDef[] | null = null;
  private readonly identity = randomBytes(8).toString("hex");
  private generation = 0;
  private readonly observers = new Set<(name: string) => void>();
  private readonly skillTools = new Map<string, readonly string[]>();

  mirrorTo(target: ToolRegistry, accept: (name: string) => boolean): () => void {
    if (target === this) throw new Error("Un registro non può rispecchiare se stesso");
    const update = (name: string) => {
      if (!accept(name)) return;
      const tool = this.get(name);
      if (tool) target.register(tool, this.deferred.has(name));
      else target.remove(name);
    };
    this.observers.add(update);
    for (const name of this.names()) update(name);
    return () => { this.observers.delete(update); };
  }

  get revision(): string { return `${this.identity}.${this.generation}`; }
  get compact(): boolean { return this.options.compact === true; }

  private invalidate(): void {
    this.definitions = null;
    this.deferredDefinitions = null;
  }

  constructor(private readonly options: ToolRegistryOptions = {}, readonly middleware = new MiddlewareRegistry()) {}

  register(tool: Tool, deferred = false): void {
    if (this.options.canRegister && !this.options.canRegister(tool.name)) return;
    this.install(tool, deferred);
    for (const observer of this.observers) observer(tool.name);
  }

  accepts(name: string): boolean { return !this.options.canRegister || this.options.canRegister(name); }
  get root(): ToolRegistry { return this.options.parent?.root ?? this; }
  setSkillTools(skill: string, names: readonly string[]): void { this.skillTools.set(skill, names); }

  grantSkillTools(skill: string, assigned = false): readonly string[] {
    return (this.root.skillTools.get(skill) ?? []).filter(name => {
      if (this.tools.has(name)) return true;
      const tool = this.root.tools.get(name), parent = this.options.parent;
      if (!tool || !parent || !this.accepts(name) && !(assigned && parent.accepts(name) && !this.options.denied?.has(name))) return false;
      this.install(tool, false);
      return true;
    });
  }

  private install(tool: Tool, deferred: boolean): void {
    const inputSchema = toolInputSchema(tool);
    const normalized: RegisteredTool = { ...tool, inputSchema, schema: inputSchema };
    this.tools.set(tool.name, normalized);
    this.descriptionLoaded.delete(tool.name);
    this.descriptionPlacements.delete(tool.name);
    this.generation++;
    this.invalidate();
    if (this.compact) {
      const direct = PROTOCOL_TOOLS.has(tool.name) || NATIVE_CALL_TOOLS.has(tool.name) || tool.requiresNativeCall || tool.alwaysLoad;
      if (direct) { this.deferred.delete(tool.name); this.baselineDeferred.delete(tool.name); }
      else { this.deferred.add(tool.name); this.baselineDeferred.add(tool.name); }
      return;
    }
    if (this.options.neverDefer) return;
    if (tool.alwaysLoad) deferred = false;
    if (this.options.directTools !== undefined) {
      if (tool.alwaysLoad || this.options.directTools.has(tool.name)) this.deferred.delete(tool.name);
      else this.deferred.add(tool.name);
      if (this.deferred.has(tool.name)) this.baselineDeferred.add(tool.name);
      else this.baselineDeferred.delete(tool.name);
      return;
    }
    if (deferred) this.deferred.add(tool.name);
    else this.deferred.delete(tool.name);
    if (deferred) this.baselineDeferred.add(tool.name);
    else this.baselineDeferred.delete(tool.name);
  }

  remove(name: string): boolean {
    this.descriptionLoaded.delete(name);
    this.descriptionPlacements.delete(name);
    this.deferred.delete(name);
    this.baselineDeferred.delete(name);
    const removed = this.tools.delete(name);
    if (removed) { this.generation++; this.invalidate(); for (const observer of this.observers) observer(name); }
    return removed;
  }

  promote(name: string): boolean {
    if (this.compact) return false;
    if (!this.tools.has(name) || !this.isDeferred(name)) return false;
    this.descriptionLoaded.add(name);
    this.descriptionPlacements.delete(name);
    this.deferred.delete(name);
    this.invalidate();
    return true;
  }

  get(name: string): RegisteredTool | undefined {
    const current = currentToolName(name);
    return this.tools.get(current === "danilov_addrooms" ? "danilov_addtasks" : current);
  }

  isDeferred(name: string): boolean {
    return this.descriptionPlacements.get(name) ?? this.deferred.has(name);
  }

  descriptionPlacementBase(name: string): boolean { return this.deferred.has(name); }
  setDescriptionPlacement(name: string, deferred?: boolean): void {
    const tool = this.tools.get(name); if (!tool) return;
    if (deferred === true && !this.deferred.has(name) && (PROTOCOL_TOOLS.has(name) || NATIVE_CALL_TOOLS.has(name) || tool.requiresNativeCall)) throw new Error("Tool di protocollo/native non differibile: " + name);
    if (deferred === undefined) this.descriptionPlacements.delete(name); else this.descriptionPlacements.set(name, deferred && !this.descriptionLoaded.has(name));
    this.invalidate();
  }
  clearDescriptionPlacements(): void {
    this.descriptionLoaded.clear();
    if (!this.descriptionPlacements.size) return;
    this.descriptionPlacements.clear(); this.invalidate();
  }

  defs(): readonly ToolDef[] {
    return this.definitions ??= Object.freeze([...this.tools.values()]
      .filter((t) => !this.isDeferred(t.name) && isToolVisibleToModel(t._meta))
      .map((tool) => Object.freeze(toolDefinition(tool))));
  }

  catalog(): readonly ToolDef[] {
    return this.deferredDefinitions ??= Object.freeze([...this.tools.values()]
      .filter((t) => this.isDeferred(t.name) && isToolVisibleToModel(t._meta))
      .map((tool) => Object.freeze(toolDefinition(tool))));
  }

  names(): readonly string[] {
    return [...this.tools.keys()];
  }

  setActive(names: readonly string[]): void {
    if (this.compact) return;
    const active = new Set(names);
    let changed = false;
    for (const name of this.tools.keys()) {
      if (active.has(name) === this.deferred.has(name)) changed = true;
      if (active.has(name)) this.deferred.delete(name);
      else this.deferred.add(name);
    }
    this.baselineDeferred.clear();
    for (const name of this.deferred) this.baselineDeferred.add(name);
    if (changed) this.invalidate();
  }

  enterPhase(phase: string): void {
    if (this.phase === phase) return;
    if (this.phase !== undefined) {
      this.descriptionLoaded.clear();
      this.deferred.clear();
      for (const name of this.baselineDeferred) this.deferred.add(name);
      this.invalidate();
    }
    this.phase = phase;
  }

  activeNames(): readonly string[] {
    return [...this.tools.keys()].filter((name) => !this.isDeferred(name));
  }

  scoped(scope: ToolScope = {}): ToolRegistry {
    const allow = scope.allow ? new Set(scope.allow.map(currentToolName)) : null;
    const deny = new Set((scope.deny ?? []).map(currentToolName));
    const compact = this.compact && [...PROTOCOL_TOOLS].every(name => this.get(name) && !deny.has(name));
    const next = new ToolRegistry({ compact, parent: this, denied: deny, ...(this.options.neverDefer ? { neverDefer: true } : {}), canRegister: name => (!this.options.canRegister || this.options.canRegister(name)) && !deny.has(name) && (!allow || allow.has(name) || compact && PROTOCOL_TOOLS.has(name)) }, this.middleware);
    for (const [name, tool] of this.tools) {
      if ((allow && !allow.has(name) && !(compact && PROTOCOL_TOOLS.has(name))) || deny.has(name)) continue;
      next.register(tool, this.compact && !compact ? false : this.deferred.has(name));
    }
    return next;
  }
}

function toolDefinition(tool: RegisteredTool): ToolDef {
  return {
    name: tool.name,
    ...(tool.title ? { title: tool.title } : {}),
    description: tool.description,
    inputSchema: tool.inputSchema,
    schema: tool.inputSchema,
    ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
    ...(tool._meta ? { _meta: tool._meta } : {}),
  };
}
