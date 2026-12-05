package httpapi

import (
	"maps"
	"regexp"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// Authenticator resolves the caller's tenant from a trusted credential (ADR-0003).
type Authenticator interface {
	ResolveTenant(authorization string) (domain.TenantID, bool)
}

// bearerPattern: `Authorization: Bearer <token>`, scheme case-insensitive (RFC 9110 §11.1), exactly one
// space, a token without whitespace, nothing after it (behavioral-contract §1).
var bearerPattern = regexp.MustCompile(`^(?i:Bearer) (\S+)$`)

// bearerToken returns the token of a well-formed Bearer header.
func bearerToken(authorization string) (string, bool) {
	match := bearerPattern.FindStringSubmatch(authorization)
	if match == nil {
		return "", false
	}
	return match[1], true
}

// StaticTokenAuth is the test-mode adapter: a static, injected table of opaque bearer tokens.
type StaticTokenAuth struct {
	tenantsByToken map[string]domain.TenantID
}

// NewStaticTokenAuth returns an adapter over a copy of the token table.
func NewStaticTokenAuth(tenantsByToken map[string]domain.TenantID) StaticTokenAuth {
	return StaticTokenAuth{tenantsByToken: maps.Clone(tenantsByToken)}
}

// ResolveTenant maps a well-formed bearer token to its tenant.
func (a StaticTokenAuth) ResolveTenant(authorization string) (domain.TenantID, bool) {
	token, ok := bearerToken(authorization)
	if !ok {
		return "", false
	}
	tenantID, ok := a.tenantsByToken[token]
	return tenantID, ok
}
