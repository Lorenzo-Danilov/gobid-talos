export class MemoryEventSink<E extends { readonly type: string }> {
  private readonly events: E[] = [];

  emit(event: E): void {
    this.events.push(event);
  }

  all(): readonly E[] {
    return this.events;
  }

  ofType(type: E["type"]): readonly E[] {
    return this.events.filter((event) => event.type === type);
  }
}
