package httpapi

import (
	"encoding/json"
	"net/url"
	"regexp"
	"strconv"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// Environment variables shared by the Node and Go servers (behavioral-contract §1.1, README).
const (
	// TestAppEnv is the only APP_ENV value that enables FIXED_NOW and TEST_AUTH_TOKENS.
	TestAppEnv  = "test"
	DefaultPort = 3000
	maxPort     = 65535
	// minDatabasePort: a DATABASE_URL port must be 1–65535 (an omitted port means 5432).
	minDatabasePort    = 1
	invalidDatabaseURL = "DATABASE_URL is required and must be a postgres:// or postgresql:// URL (port 1-65535, sslmode one of disable, allow, prefer, require, verify-ca, verify-full)"
)

// sslModes are libpq's sslmode values: the ones both drivers (node-postgres, pgx) understand.
var sslModes = map[string]bool{
	"disable": true, "allow": true, "prefer": true, "require": true, "verify-ca": true, "verify-full": true,
}

var (
	portPattern        = regexp.MustCompile(`^\d+$`)
	postgresURLPattern = regexp.MustCompile(`^postgres(ql)?://`)
	tokenPattern       = regexp.MustCompile(`^\S+$`)
)

// Config is the server configuration read from the environment.
type Config struct {
	AppEnv      string
	Port        int
	DatabaseURL string
	// Test mode only (APP_ENV=test): a frozen clock (nil = system clock) and the static bearer-token
	// table (nil = no token is valid).
	FixedNow       *time.Time
	TestAuthTokens map[string]domain.TenantID
}

// ConfigError names the variable that is missing or invalid. It never echoes a value: DATABASE_URL may
// hold a password.
type ConfigError struct {
	message string
}

func (e *ConfigError) Error() string { return e.message }

func configError(message string) *ConfigError { return &ConfigError{message: message} }

// NewConfigError reports a configuration problem found after LoadConfig, e.g. by the database driver.
// The message must name the variable and must not echo its value.
func NewConfigError(message string) *ConfigError { return configError(message) }

// LookupFunc reads one environment variable; os.LookupEnv is one. A variable counts as set when it is
// present at all, even empty.
type LookupFunc func(name string) (string, bool)

// LoadConfig reads and validates the environment, failing fast with a *ConfigError.
func LoadConfig(lookup LookupFunc) (Config, error) {
	appEnv, _ := lookup("APP_ENV")
	if appEnv == "" {
		return Config{}, configError(`APP_ENV is required (for example "test" or "production")`)
	}
	isTestMode := appEnv == TestAppEnv
	config := Config{AppEnv: appEnv}
	var err error
	if config.Port, err = parsePort(lookup("PORT")); err != nil {
		return Config{}, err
	}
	if config.DatabaseURL, err = parseDatabaseURL(lookup("DATABASE_URL")); err != nil {
		return Config{}, err
	}
	if config.FixedNow, err = testOnly(lookup, "FIXED_NOW", isTestMode, parseFixedNow); err != nil {
		return Config{}, err
	}
	if config.TestAuthTokens, err = testOnly(lookup, "TEST_AUTH_TOKENS", isTestMode, parseTestAuthTokens); err != nil {
		return Config{}, err
	}
	return config, nil
}

// testOnly parses a test-only variable; present outside test mode, it refuses to start.
func testOnly[T any](lookup LookupFunc, name string, isTestMode bool, parse func(string) (T, error)) (T, error) {
	var zero T
	raw, present := lookup(name)
	if !present {
		return zero, nil
	}
	if !isTestMode {
		return zero, configError(name + " is only allowed when APP_ENV=" + TestAppEnv + "; refusing to start")
	}
	return parse(raw)
}

func parsePort(raw string, present bool) (int, error) {
	if !present {
		return DefaultPort, nil
	}
	port, err := strconv.Atoi(raw)
	if !portPattern.MatchString(raw) || err != nil || port > maxPort {
		return 0, configError("PORT must be an integer from 0 to " + strconv.Itoa(maxPort))
	}
	return port, nil
}

// parseDatabaseURL makes the checks the driver would otherwise only make when the pool is created, so
// the process refuses to start with the contract's configuration error. The URL is never echoed.
func parseDatabaseURL(raw string, present bool) (string, error) {
	if !present || !postgresURLPattern.MatchString(raw) {
		return "", configError(invalidDatabaseURL)
	}
	parsed, err := url.Parse(raw)
	if err != nil || !hasValidDatabasePort(parsed) || !hasValidSSLMode(parsed) {
		return "", configError(invalidDatabaseURL)
	}
	return raw, nil
}

// hasValidDatabasePort: url.Parse already rejects a non-numeric port, not one outside 1–65535.
func hasValidDatabasePort(parsed *url.URL) bool {
	if parsed.Port() == "" {
		return true
	}
	port, err := strconv.Atoi(parsed.Port())
	return err == nil && port >= minDatabasePort && port <= maxPort
}

func hasValidSSLMode(parsed *url.URL) bool {
	query, err := url.ParseQuery(parsed.RawQuery)
	if err != nil {
		return false
	}
	modes, present := query["sslmode"]
	return !present || (len(modes) == 1 && sslModes[modes[0]])
}

func parseFixedNow(raw string) (*time.Time, error) {
	instant, ok := ParseRFC3339(raw)
	if !ok {
		return nil, configError("FIXED_NOW must be an RFC 3339 date-time with an offset, e.g. 2030-01-15T13:00:00Z")
	}
	return &instant, nil
}

// parseTestAuthTokens reads {"<token>": "<tenant uuid>", …}; tokens are non-empty, without whitespace
// (they travel in a Bearer header), and tenant UUIDs are normalized to lower case.
func parseTestAuthTokens(raw string) (map[string]domain.TenantID, error) {
	invalid := configError("TEST_AUTH_TOKENS must be a JSON object mapping non-empty tokens to tenant UUIDs")
	var table map[string]string
	if err := json.Unmarshal([]byte(raw), &table); err != nil || table == nil {
		return nil, invalid
	}
	tenants := make(map[string]domain.TenantID, len(table))
	for token, tenant := range table {
		tenantID, ok := parseUUID(tenant)
		if !ok || !tokenPattern.MatchString(token) {
			return nil, invalid
		}
		tenants[token] = domain.TenantID(tenantID)
	}
	return tenants, nil
}
