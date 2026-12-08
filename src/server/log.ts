// Failure logging that survives minification and cannot leak. Production builds
// rename classes, and messages may quote an address or a token, so only a short
// code field is ever written.

// Too short for a link token, and no "@" for an address.
const CODE = /^[A-Za-z0-9_]{1,40}$/;

type Coded = { type?: unknown; code?: unknown; cause?: { err?: Coded } };

/** For example "AccessDenied", "P1001" or "AdapterError/ECONNREFUSED". */
export function errorCode(error: unknown): string {
  const { type, code, cause } = (error ?? {}) as Coded;
  const parts = [type, code, cause?.err?.code].filter(
    (part): part is string => typeof part === "string" && CODE.test(part),
  );
  return parts.join("/") || "unknown";
}

export function logFailure(event: string, error: unknown): void {
  console.error(`[auth] event=${event} code=${errorCode(error)}`);
}

/** An Error whose cause can still be told apart in the log. */
export function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}
