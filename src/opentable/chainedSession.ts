import { sessionUnavailable } from "./errors.js";
import type { RefreshReason, Session, SessionProvider } from "./session.js";

/**
 * Tries each provider in order until one yields a session it considers valid.
 * Order matters: put the HTTP bootstrap first (fresh tokens + deploy-resilient
 * hashes, overlaid with the captured `_abck`), then the verbatim captured replay
 * as the fallback, then optionally a headless provider.
 */
export class ChainedSessionProvider implements SessionProvider {
  readonly name = "chained";

  constructor(private readonly providers: SessionProvider[]) {}

  async acquire(): Promise<Session> {
    const errors: string[] = [];
    for (const provider of this.providers) {
      try {
        const session = await provider.acquire();
        if (provider.isLikelyValid(session)) return session;
        errors.push(`${provider.name}: produced an unusable session`);
      } catch (error) {
        errors.push(`${provider.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // Nothing passed isLikelyValid — return the first session we *could* build,
    // so the actual request gets a chance and surfaces a real server error.
    for (const provider of this.providers) {
      try {
        return await provider.acquire();
      } catch {
        // keep trying
      }
    }
    throw sessionUnavailable(this.providers.map((p) => p.name));
  }

  async refresh(current: Session, reason: RefreshReason): Promise<Session | null> {
    // Prefer the first provider that yields a *valid* session; only fall back to
    // a non-null-but-invalid one if nothing better is available. (Without this,
    // a stale stored/captured session would shadow the headless provider that
    // can actually mint a fresh, validated one.)
    let fallback: Session | null = null;
    for (const provider of this.providers) {
      try {
        const session = await provider.refresh(current, reason);
        if (!session) continue;
        if (provider.isLikelyValid(session)) return session;
        fallback ??= session;
      } catch {
        // try the next provider
      }
    }
    return fallback;
  }

  isLikelyValid(session: Session): boolean {
    return this.providers.some((p) => p.isLikelyValid(session));
  }
}
