/** The C0 range and DEL. Preserve Unicode and ordinary spaces. */
export function isAsciiControl(character: string): boolean {
  const code = character.charCodeAt(0);
  return code < 32 || code === 127;
}

export function stripAsciiControls(value: string): string {
  return [...value].filter((character) => !isAsciiControl(character)).join("");
}
