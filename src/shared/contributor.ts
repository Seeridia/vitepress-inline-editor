export interface Contributor {
  name: string;
  email: string;
}

/** Accept only self-reported fields. Account identifiers belong to the server. */
export function contributorFrom(input: unknown): Contributor | null {
  if (!input || typeof input !== "object") return null;
  const { name, email } = input as Partial<Contributor>;
  if (typeof name !== "string" || typeof email !== "string") return null;
  const display = name.trim();
  const address = email.trim();
  if (
    !display ||
    display.length > 80 ||
    /[\x00-\x1f\x7f]/u.test(display) ||
    address.length > 254 ||
    !/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/u.test(address)
  )
    return null;
  return { name: display, email: address };
}
