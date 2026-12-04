# ADR 0009: Official distribution and the hosted bridge endpoint

- Status: Accepted 2026-12-03 (owner, after reviewing the wording).
  Implementation is checked separately in Phase 13 (below)
- Date: 2026-12-02 (accepted 2026-12-03)
- Decision owner: Charles Toepfer

## Context

The application may contain an optional sync client that speaks the public
sync protocol ([SYNC_PROTOCOL.md](../SYNC_PROTOCOL.md)) to a hosted service
([ADR 0002](0002-open-core-boundary.md)). The protocol and the client are
public and Apache-2.0, so anyone may build a compatible service or a client
for one. The official hosted service is private and separate
([PUBLIC_PRIVATE_BOUNDARY.md](../PUBLIC_PRIVATE_BOUNDARY.md)).

Two different questions were blurred in the sync outline, which said the
user "enters (or picks)" a service base URL:

1. what the **protocol** supports: any compatible service at any base URL;
2. what the **official build** of the application exposes to its users.

This ADR answers the second and leaves the first to the protocol.

## Decision

1. **The official build connects only to the official hosted service.** It
   offers no field for another service address, no service picker, and no
   automatic discovery of services.
2. **The endpoint is distribution configuration, not code.** The endpoint's
   domain carries the brand, and brand names stay out of code
   ([NAMING.md](../NAMING.md) rule 1). The endpoint is set in a distribution
   section of `identity/identity.json` (or an equivalent release
   configuration file) when the service domain is chosen, and recorded in
   NAMING's register. Protocol paths stay brand-neutral (`{base}/sync/v0`).
3. **Public source has no endpoint.** A build made from this repository has
   no bridge connection until its builder configures one. The official
   release configuration supplies the official endpoint. Forks don't
   silently point at the official service, and this repository builds and
   tests without it (invariant 9).
4. **Official release builds have no override.** No settings field,
   environment variable or command-line option changes the endpoint in an
   official release build.
   Reading `{base}/sync/v0/capabilities` from the one configured endpoint is
   not discovery and stays.
5. **Opt-in is unchanged.** The connection is used only after the user signs
   in and chooses what to sync (ADR 0002, decision 6). With no account, or
   with the service unreachable, the application works fully offline.
6. **AI is outside this rule** ([ADR 0007](0007-ai-integration-tiers.md)):
   - tier 1, the in-app assistant: local models and the user's own provider
     key; **provider addresses stay user-configurable**;
   - tier 2, the local AI connector: unchanged;
   - tier 3, the other direction: supported cloud assistants connect **to**
     the official hosted service.

   This ADR limits only which sync service the official build talks to.
7. **The protocol stays independent of any endpoint.** SYNC_PROTOCOL doesn't
   name, assume or prefer a service, and doesn't specify how a client
   obtains its base URL.

   | | Sync protocol (public contract) | Official build |
   |---|---|---|
   | Which service | Any compatible service at any base URL | The official hosted service only |
   | How the base URL is set | Not specified: the client is given one | Fixed by the official release configuration; no field, picker, discovery or override |
   | Capabilities document | `{base}/sync/v0/capabilities` | The same, from the one configured base |
   | Default in public source | — | No endpoint |
   | AI provider addresses (tier 1) | Not part of the protocol | User-configurable |

8. **This is a property of the official build, not an access control, and it
   doesn't restrict forks.** The official client is open source and its
   OAuth client is public (PKCE, no secret: SYNC_PROTOCOL §3), so a service
   can't reliably tell the official build from a modified one. Access to the
   official service is governed by its accounts, permissions, rate limits
   and terms. A fork may change its own bridge behaviour
   ([PUBLIC_PRIVATE_BOUNDARY.md, "Forks"](../PUBLIC_PRIVATE_BOUNDARY.md#forks-and-their-bridge-behaviour)).
9. **Shops are separate.** Invariant 10 (vendor-neutral shop connections, no
   default shop) is about shop connectors and is unaffected.

## Alternatives considered

- **A user-entered service URL in the official build** (the sync outline's
  first wording). Not chosen for the official build (owner direction,
  2026-12-02). Forks may still offer it.
- **Third-party connections behind an explicit user choice.** Not chosen
  for the official build.
- **A picker of known services, or automatic discovery.** Not chosen for the
  official build. Forks may still offer either.
- **A hard-coded endpoint in source.** Rejected: it would put the brand in
  code (NAMING rule 1) and point every build from public source at the
  official service.

## Consequences

- SYNC_PROTOCOL §2 states that obtaining the base URL is outside the
  protocol.
- PUBLIC_PRIVATE_BOUNDARY says compatible services are for other clients and
  forks, and carries the forks statement.
- Phase 13 adds a distribution section to `identity/identity.json` with the
  endpoint, and a release check that an official release build has exactly
  one endpoint and no override path (criteria below). Whether development builds
  may use a local test endpoint, and how, stays open for Phase 13.
- A build without a configured endpoint has no bridge entry.

## Acceptance

Accepted 2026-12-03 on the owner's review of the wording. Accepting the
policy didn't wait for the sync client; the criteria below are checked when
it is built.

## Implementation acceptance criteria (Phase 13 sync client)

Not yet checked: there is no sync client. Checked when it is built, separately from accepting this ADR:

- The endpoint is read from the official release configuration, not from
  code.
- An official release build has exactly one endpoint and no runtime
  override: no
  settings field, picker, discovery, environment variable or command-line
  option.
- A build from public source has no endpoint, shows no bridge entry, and
  passes all tests.
- In-app AI provider addresses stay user-configurable.

Open for Phase 13: whether development builds may use a local test
endpoint, and how.
