import type { TenantId } from '../domain/ids.ts';

// Resolves the caller's tenant from a trusted credential (ADR-0003). null = unauthenticated.
export interface AuthAdapter {
  resolveTenant(authorization: string | undefined): TenantId | null;
}

// `Authorization: Bearer <token>`: scheme case-insensitive (RFC 9110 §11.1), exactly one space,
// a token without whitespace, nothing after it.
const BEARER_PATTERN = /^Bearer (\S+)$/i;

export function bearerToken(authorization: string | undefined): string | null {
  return BEARER_PATTERN.exec(authorization ?? '')?.[1] ?? null;
}

// Test-mode adapter: a static, injected table of opaque bearer tokens (behavioral-contract §1).
export class StaticTokenAuthAdapter implements AuthAdapter {
  readonly #tenantsByToken: ReadonlyMap<string, TenantId>;

  constructor(tenantsByToken: ReadonlyMap<string, TenantId>) {
    this.#tenantsByToken = tenantsByToken;
  }

  resolveTenant(authorization: string | undefined): TenantId | null {
    const token = bearerToken(authorization);
    // A Map, not a plain object: an inherited key such as "constructor" must never resolve.
    return token === null ? null : (this.#tenantsByToken.get(token) ?? null);
  }
}
