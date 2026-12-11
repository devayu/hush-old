/** Time-ordered UUIDv7, used for every primary key. */
export function newId(): string {
  return Bun.randomUUIDv7();
}
