package httpapi_test

import (
	"errors"
	"maps"
	"strings"
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
	"github.com/andrecury/backend-testing-lab/go/internal/httpapi"
)

const databaseURL = "postgres://app:s3cret-password@db.internal:5432/appointments?sslmode=disable"

type environment map[string]string

func (e environment) lookup(name string) (string, bool) {
	value, ok := e[name]
	return value, ok
}

func (e environment) with(name, value string) environment {
	copied := maps.Clone(e)
	copied[name] = value
	return copied
}

func (e environment) without(name string) environment {
	copied := maps.Clone(e)
	delete(copied, name)
	return copied
}

var (
	testEnv = environment{
		"APP_ENV":          "test",
		"PORT":             "0",
		"DATABASE_URL":     databaseURL,
		"FIXED_NOW":        "2030-01-15T13:00:00Z",
		"TEST_AUTH_TOKENS": `{"token-a":"` + string(apptest.TenantA) + `","token-b":"` + strings.ToUpper(string(apptest.TenantB)) + `"}`,
	}
	productionEnv = environment{"APP_ENV": "production", "PORT": "8080", "DATABASE_URL": databaseURL}
)

// Behavioral-contract §1.1: the same variables, with the same meaning, as the Node server.
func TestLoadConfig_ReadsACompleteTestModeEnvironment(t *testing.T) {
	config, err := httpapi.LoadConfig(testEnv.lookup)

	if err != nil {
		t.Fatalf("LoadConfig() error = %v", err)
	}
	wantNow := time.Date(2030, time.January, 15, 13, 0, 0, 0, time.UTC)
	wantTokens := map[string]domain.TenantID{"token-a": apptest.TenantA, "token-b": apptest.TenantB}
	if config.AppEnv != "test" || config.Port != 0 || config.DatabaseURL != databaseURL ||
		config.FixedNow == nil || !config.FixedNow.Equal(wantNow) || !maps.Equal(config.TestAuthTokens, wantTokens) {
		t.Fatalf("config = %+v, want test mode on port 0 with FIXED_NOW %v and tokens %v", config, wantNow, wantTokens)
	}
}

func TestLoadConfig_RunsOutsideTestModeWithoutTestSettingsAndDefaultsThePortTo3000(t *testing.T) {
	config, err := httpapi.LoadConfig(productionEnv.without("PORT").lookup)

	if err != nil || config.AppEnv != "production" || config.Port != 3000 || config.FixedNow != nil || config.TestAuthTokens != nil {
		t.Fatalf("LoadConfig() = %+v, %v; want production on 3000 without test settings", config, err)
	}
}

func TestLoadConfig_RefusesTestOnlySettingsOutsideTestMode(t *testing.T) {
	cases := []struct {
		variable string
		env      environment
	}{
		{"FIXED_NOW", productionEnv.with("FIXED_NOW", "2030-01-15T13:00:00Z")},
		{"TEST_AUTH_TOKENS", productionEnv.with("TEST_AUTH_TOKENS", `{"t":"`+string(apptest.TenantA)+`"}`)},
		{"FIXED_NOW", productionEnv.with("APP_ENV", "TEST").with("FIXED_NOW", "2030-01-15T13:00:00Z")},
		{"TEST_AUTH_TOKENS", productionEnv.with("APP_ENV", "development").with("TEST_AUTH_TOKENS", "")},
	}
	for _, tc := range cases {
		expectConfigError(t, tc.env, tc.variable)
	}
}

func TestLoadConfig_RejectsInvalidValuesNamingTheVariable(t *testing.T) {
	cases := []struct {
		variable string
		env      environment
	}{
		{"APP_ENV", productionEnv.without("APP_ENV")},
		{"APP_ENV", productionEnv.with("APP_ENV", "")},
		{"DATABASE_URL", productionEnv.without("DATABASE_URL")},
		{"DATABASE_URL", productionEnv.with("DATABASE_URL", "mysql://db/appointments")},
		{"DATABASE_URL", productionEnv.with("DATABASE_URL", "postgres://user:s3cret@db:notaport/appointments")},
		{"DATABASE_URL", productionEnv.with("DATABASE_URL", "postgres://user:s3cret@db:0/appointments")},
		{"DATABASE_URL", productionEnv.with("DATABASE_URL", "postgres://user:s3cret@db:65536/appointments")},
		{"DATABASE_URL", productionEnv.with("DATABASE_URL", "postgres://user:s3cret@db/appointments?sslmode=bogus")},
		{"DATABASE_URL", productionEnv.with("DATABASE_URL", "postgres://user:s3cret@db/appointments?sslmode=")},
		{"DATABASE_URL", productionEnv.with("DATABASE_URL", "postgres://user:s3cret@db/appointments?sslmode=disable&sslmode=bogus")},
		{"PORT", productionEnv.with("PORT", "http")},
		{"PORT", productionEnv.with("PORT", "65536")},
		{"PORT", productionEnv.with("PORT", "-1")},
		{"PORT", productionEnv.with("PORT", "80.5")},
		{"PORT", productionEnv.with("PORT", "")},
		{"PORT", productionEnv.with("PORT", "+80")},
		{"FIXED_NOW", testEnv.with("FIXED_NOW", "2030-01-15T13:00:00")},
		{"TEST_AUTH_TOKENS", testEnv.with("TEST_AUTH_TOKENS", "{not json")},
		{"TEST_AUTH_TOKENS", testEnv.with("TEST_AUTH_TOKENS", `["`+string(apptest.TenantA)+`"]`)},
		{"TEST_AUTH_TOKENS", testEnv.with("TEST_AUTH_TOKENS", "null")},
		{"TEST_AUTH_TOKENS", testEnv.with("TEST_AUTH_TOKENS", `{"t":"tenant-a"}`)},
		{"TEST_AUTH_TOKENS", testEnv.with("TEST_AUTH_TOKENS", `{"t":42}`)},
		{"TEST_AUTH_TOKENS", testEnv.with("TEST_AUTH_TOKENS", `{"two words":"`+string(apptest.TenantA)+`"}`)},
		{"TEST_AUTH_TOKENS", testEnv.with("TEST_AUTH_TOKENS", `{"":"`+string(apptest.TenantA)+`"}`)},
	}
	for _, tc := range cases {
		expectConfigError(t, tc.env, tc.variable)
	}
}

// Behavioral-contract §1.1: a URL the PostgreSQL drivers can parse; the sslmode values are libpq's.
func TestLoadConfig_AcceptsParseablePostgresURLs(t *testing.T) {
	urls := []string{"postgresql://app@db/appointments", "postgres://app@db:1/appointments", "postgres://app@db:65535/appointments"}
	for _, mode := range []string{"disable", "allow", "prefer", "require", "verify-ca", "verify-full"} {
		urls = append(urls, "postgres://app@db/appointments?sslmode="+mode)
	}
	for _, databaseURL := range urls {
		config, err := httpapi.LoadConfig(environment{"APP_ENV": "production", "DATABASE_URL": databaseURL}.lookup)
		if err != nil || config.DatabaseURL != databaseURL {
			t.Errorf("LoadConfig(DATABASE_URL=%s) = %q, %v; want it accepted", databaseURL, config.DatabaseURL, err)
		}
	}
}

func TestLoadConfig_NeverEchoesTheDatabaseURL(t *testing.T) {
	for _, databaseURL := range []string{
		"redis://user:s3cret-password@cache",
		"postgres://user:s3cret-password@db:notaport/x",
		"postgres://user:s3cret-password@db/x?sslmode=bogus",
	} {
		_, err := httpapi.LoadConfig(productionEnv.with("DATABASE_URL", databaseURL).lookup)

		if err == nil || strings.Contains(err.Error(), "s3cret-password") {
			t.Errorf("LoadConfig() error = %v, want an error without the password", err)
		}
	}
}

func expectConfigError(t *testing.T, env environment, variable string) {
	t.Helper()
	_, err := httpapi.LoadConfig(env.lookup)
	var configErr *httpapi.ConfigError
	if !errors.As(err, &configErr) || !strings.Contains(err.Error(), variable) {
		t.Errorf("LoadConfig(%v) error = %v, want a *ConfigError naming %s", env, err, variable)
	}
}
