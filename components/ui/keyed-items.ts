export function keyedItems<Item>(
  items: readonly Item[],
  identify: (item: Item) => string
) {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const identity = identify(item);
    const occurrence = (counts.get(identity) ?? 0) + 1;
    counts.set(identity, occurrence);
    return { item, key: JSON.stringify([identity, occurrence]) };
  });
}
