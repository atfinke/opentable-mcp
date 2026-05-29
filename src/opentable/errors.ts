/**
 * Machine-readable error codes surfaced in MCP tool results so the calling
 * assistant can route automatically — e.g. silently retry on a deploy-related
 * `PERSISTED_QUERY_NOT_FOUND`, but prompt the human to re-capture cookies on
 * `AKAMAI_BLOCKED`.
 */
export type OpenTableErrorCode =
  | "AKAMAI_BLOCKED"
  | "PERSISTED_QUERY_NOT_FOUND"
  | "CSRF_REJECTED"
  | "SESSION_UNAVAILABLE"
  | "GRAPHQL_ERROR"
  | "PARSE_ERROR"
  | "NETWORK_ERROR"
  | "HTTP_ERROR";

export class OpenTableError extends Error {
  readonly code: OpenTableErrorCode;
  /** Optional remediation hint shown to the user. */
  readonly remediation: string | undefined;
  readonly cause: unknown;

  constructor(
    code: OpenTableErrorCode,
    message: string,
    options: { remediation?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause instanceof Error ? { cause: options.cause } : undefined);
    this.name = "OpenTableError";
    this.code = code;
    this.remediation = options.remediation;
    this.cause = options.cause;
  }

  toResult(): { error: { code: OpenTableErrorCode; message: string; remediation?: string } } {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.remediation !== undefined && { remediation: this.remediation }),
      },
    };
  }
}

const RECAPTURE_HINT =
  "Open Proxyman (or browser DevTools), load opentable.com while logged out, and copy a fresh Cookie header " +
  "(especially _abck, bm_sz, ak_bmsc) into OPENTABLE_COOKIE, plus the x-csrf-token into OPENTABLE_CSRF_TOKEN.";

export function akamaiBlocked(detail: string, sessionAge?: string): OpenTableError {
  const age = sessionAge ? ` Last good session was minted ${sessionAge} ago.` : "";
  return new OpenTableError(
    "AKAMAI_BLOCKED",
    `OpenTable's bot protection (Akamai) rejected the request: ${detail}. The saved session cookies are likely expired.${age}`,
    { remediation: RECAPTURE_HINT },
  );
}

export function persistedQueryNotFound(operationName: string): OpenTableError {
  return new OpenTableError(
    "PERSISTED_QUERY_NOT_FOUND",
    `OpenTable deployed a new site bundle, so the saved GraphQL query hash for "${operationName}" is stale. ` +
      `This is a code-side issue, not a cookie problem.`,
    {
      remediation:
        "The client tries to re-scrape hashes from the live JS bundle automatically. If this persists, the " +
        "hardcoded hash table or the bundle-scrape pattern in persistedQueries.ts needs updating.",
    },
  );
}

export function csrfRejected(): OpenTableError {
  return new OpenTableError("CSRF_REJECTED", "The x-csrf-token was rejected by OpenTable.", {
    remediation:
      "The client will re-mint a token on retry. If it repeats, paste a fresh x-csrf-token from Proxyman into OPENTABLE_CSRF_TOKEN.",
  });
}

export function sessionUnavailable(providerNames: string[]): OpenTableError {
  return new OpenTableError(
    "SESSION_UNAVAILABLE",
    `No usable OpenTable session could be established (tried: ${providerNames.join(", ") || "none"}).`,
    { remediation: RECAPTURE_HINT },
  );
}
