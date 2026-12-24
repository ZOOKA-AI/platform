/** Fail at the point an expected fixture is missing rather than trusting a non-null assertion. */
export function requireTestFixture<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error("Required test fixture is missing.");
  }
  return value;
}

/** Assert a fixture method exists and keep the original call receiver. */
export function requireTestMethod<T extends object, K extends keyof T>(
  receiver: T,
  key: K
): NonNullable<T[K]> {
  const method = requireTestFixture(receiver[key]);
  if (typeof method !== "function") {
    throw new Error("Required test fixture method is missing.");
  }
  return method.bind(receiver) as NonNullable<T[K]>;
}
