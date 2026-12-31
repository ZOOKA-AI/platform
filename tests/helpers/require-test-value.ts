export function requireTestValue<T>(value: T): NonNullable<T> {
  if (value === undefined || value === null) {
    throw new Error("Expected the test fixture to return a value");
  }
  return value;
}
