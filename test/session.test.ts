import { test } from "node:test";
import assert from "node:assert/strict";

import {
  hasRequiredCookies,
  humanizeAge,
  isAbckValidated,
  parseCookieHeader,
  serializeCookies,
} from "../src/opentable/session.js";
import { ChainedSessionProvider } from "../src/opentable/chainedSession.js";
import type { RefreshReason, Session, SessionProvider } from "../src/opentable/session.js";

test("parseCookieHeader splits a Cookie header into a jar", () => {
  const jar = parseCookieHeader("_abck=abc~0~z; OT-SessionId=s1; OptanonConsent=foo=bar&baz=1");
  assert.equal(jar["_abck"], "abc~0~z");
  assert.equal(jar["OT-SessionId"], "s1");
  // value containing '=' is preserved after the first '='
  assert.equal(jar["OptanonConsent"], "foo=bar&baz=1");
});

test("serializeCookies round-trips", () => {
  const jar = { a: "1", b: "2" };
  assert.equal(serializeCookies(jar), "a=1; b=2");
});

test("isAbckValidated checks the sensor-state segment", () => {
  assert.equal(isAbckValidated({ _abck: "token~0~rest~here" }), true);
  assert.equal(isAbckValidated({ _abck: "token~-1~rest" }), false);
  assert.equal(isAbckValidated({}), false);
});

test("hasRequiredCookies needs _abck plus a session/akamai cookie", () => {
  assert.equal(hasRequiredCookies({ _abck: "x", "OT-SessionId": "s" }), true);
  assert.equal(hasRequiredCookies({ _abck: "x", ak_bmsc: "y" }), true);
  assert.equal(hasRequiredCookies({ _abck: "x" }), false);
  assert.equal(hasRequiredCookies({ "OT-SessionId": "s" }), false);
});

test("humanizeAge formats seconds/minutes/hours", () => {
  assert.equal(humanizeAge(0, 30_000), "30s");
  assert.equal(humanizeAge(0, 10 * 60_000), "10m");
  assert.equal(humanizeAge(0, 3 * 3_600_000), "3h");
});

function fakeSession(source: string): Session {
  return {
    cookies: { _abck: "x~0~y", "OT-SessionId": "s" },
    csrfToken: "tok",
    apqHashes: {},
    bundleVersion: undefined,
    userAgent: "UA",
    acquiredAt: 0,
    source,
  };
}

class FakeProvider implements SessionProvider {
  constructor(
    readonly name: string,
    private readonly valid: boolean,
    private readonly throws = false,
  ) {}
  acquire(): Promise<Session> {
    if (this.throws) return Promise.reject(new Error(`${this.name} failed`));
    return Promise.resolve(fakeSession(this.name));
  }
  refresh(_c: Session, _r: RefreshReason): Promise<Session | null> {
    return Promise.resolve(fakeSession(this.name));
  }
  isLikelyValid(): boolean {
    return this.valid;
  }
}

test("ChainedSessionProvider returns the first valid session", async () => {
  const chain = new ChainedSessionProvider([
    new FakeProvider("a", false),
    new FakeProvider("b", true),
  ]);
  const session = await chain.acquire();
  assert.equal(session.source, "b");
});

test("ChainedSessionProvider skips a throwing provider", async () => {
  const chain = new ChainedSessionProvider([
    new FakeProvider("a", true, true),
    new FakeProvider("b", true),
  ]);
  const session = await chain.acquire();
  assert.equal(session.source, "b");
});

test("ChainedSessionProvider falls back to first buildable when none are valid", async () => {
  const chain = new ChainedSessionProvider([
    new FakeProvider("a", false),
    new FakeProvider("b", false),
  ]);
  const session = await chain.acquire();
  assert.equal(session.source, "a");
});

test("ChainedSessionProvider.refresh prefers a valid session over an earlier stale one", async () => {
  // Mirrors the runtime chain: a stale 'stored' must not shadow the 'headless'
  // provider that can actually mint a valid session on a block.
  const chain = new ChainedSessionProvider([
    new FakeProvider("stored", false),
    new FakeProvider("headless", true),
  ]);
  const refreshed = await chain.refresh(fakeSession("stored"), { kind: "akamai-blocked" });
  assert.equal(refreshed?.source, "headless");
});
