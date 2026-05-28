// SS-012: ID resolver — UUID to semantic name (INV-S007)
// Server MUST NEVER return UUIDs without semantic resolution.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class IdResolver {
  private mappings = new Map<string, string>();

  register(uuid: string, name: string): void {
    this.mappings.set(uuid.toLowerCase(), name);
  }

  registerBatch(entries: Array<{ id: string; name: string }>): void {
    for (const entry of entries) {
      this.register(entry.id, entry.name);
    }
  }

  resolve(value: string): string {
    if (!UUID_PATTERN.test(value)) return value;
    return this.mappings.get(value.toLowerCase()) ?? abbreviateUUID(value);
  }

  resolveInText(text: string): string {
    return text.replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      (match) => this.resolve(match),
    );
  }

  clear(): void {
    this.mappings.clear();
  }

  get size(): number {
    return this.mappings.size;
  }
}

function abbreviateUUID(uuid: string): string {
  return uuid.slice(0, 8) + "...";
}
