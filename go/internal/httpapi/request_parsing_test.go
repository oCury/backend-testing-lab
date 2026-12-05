package httpapi_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// bodyLimit is 1 MiB (behavioral-contract §5): larger bodies are MALFORMED_REQUEST (no 413).
const bodyLimit = 1 << 20

func validJSON(t *testing.T) string {
	t.Helper()
	encoded, err := json.Marshal(validBody())
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

// paddedTo pads a JSON document with trailing whitespace (still valid JSON) to exactly size bytes.
func paddedTo(document string, size int) string {
	return document + strings.Repeat(" ", size-len(document))
}

// Behavioral-contract §5: on POST /appointments, a body that cannot be read as one JSON document is
// 400 MALFORMED_REQUEST, and nothing is created.
func TestCreate_RejectsBodiesThatAreNotJSONAsMalformed(t *testing.T) {
	valid := validJSON(t)
	cases := map[string]call{
		"no body":                {contentType: "application/json"},
		"no body, no media type": {},
		"whitespace only":        {body: "   ", contentType: "application/json"},
		"invalid JSON":           {body: `{"doctor_id":`, contentType: "application/json"},
		"two JSON documents":     {body: valid + " {}", contentType: "application/json"},
		"text/plain":             {body: valid, contentType: "text/plain"},
		"no Content-Type":        {body: valid},
		"application/jsonx":      {body: valid, contentType: "application/jsonx"},
		"one byte over 1 MiB":    {body: paddedTo(valid, bodyLimit+1), contentType: "application/json"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})
			c.method, c.path, c.token = http.MethodPost, "/appointments", tokenA

			response := h.do(t, c)

			expectError(t, response, http.StatusBadRequest, "MALFORMED_REQUEST")
			if got := len(h.notifier.Notifications()); got != 0 {
				t.Fatalf("notifications = %d, want 0", got)
			}
		})
	}
}

// The media type is compared case-insensitively and parameters such as charset are allowed; a body of
// exactly 1 MiB is still accepted.
func TestCreate_AcceptsJSONMediaTypeVariantsAndABodyOfExactly1MiB(t *testing.T) {
	valid := validJSON(t)
	cases := map[string]call{
		"charset parameter": {body: valid, contentType: "application/json; charset=utf-8"},
		"upper-case":        {body: valid, contentType: "Application/JSON"},
		"exactly 1 MiB":     {body: paddedTo(valid, bodyLimit), contentType: "application/json"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})
			c.method, c.path, c.token = http.MethodPost, "/appointments", tokenA

			response := h.do(t, c)

			if response.Code != http.StatusCreated {
				t.Fatalf("status = %d, want 201; body %s", response.Code, response.Body.String())
			}
		})
	}
}
