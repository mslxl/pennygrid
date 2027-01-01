// The signatures exchanges ask of a request, by the runtime's WebCrypto.

export const utf8 = (value: string) => new Uint8Array(new TextEncoder().encode(value));

export function toBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export async function sha256(message: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", message));
}

export async function hmac(
  hash: "SHA-256" | "SHA-512",
  secret: Uint8Array<ArrayBuffer>,
  message: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
}

const base64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The DER of an ES256 key as PKCS #8, which is all WebCrypto reads. */
function pkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const der = fromBase64(pem.replace(/\\n/g, "").replace(/-----[^-]+-----/g, "").replace(/\s/g, ""));
  if (!pem.includes("EC PRIVATE KEY")) return der;
  // SEC 1: wrapped with the algorithm, EC on P-256.
  const algorithm = [0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
  // The key is under 128 bytes, and the whole under 256.
  const key = [0x04, der.length, ...der];
  const content = [0x02, 0x01, 0x00, ...algorithm, ...key];
  return new Uint8Array([0x30, ...(content.length < 128 ? [] : [0x81]), content.length, ...content]);
}

/** A JWT signed with an ES256 key in PEM. */
export async function es256Jwt(pem: string, header: object, payload: object): Promise<string> {
  const key = await crypto.subtle.importKey("pkcs8", pkcs8(pem), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (value: object) => base64Url(utf8(JSON.stringify(value)));
  const content = `${part({ alg: "ES256", typ: "JWT", ...header })}.${part(payload)}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(content));
  return `${content}.${base64Url(new Uint8Array(signature))}`;
}
