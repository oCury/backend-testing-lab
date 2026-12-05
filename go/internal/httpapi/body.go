package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

// BodyLimitBytes is the largest accepted request body; anything larger is MALFORMED_REQUEST, because
// the error catalogue has no 413 (behavioral-contract §5).
const BodyLimitBytes = 1 << 20

const jsonMediaType = "application/json"

func malformed(message string) apiError {
	return apiError{http.StatusBadRequest, "MALFORMED_REQUEST", message}
}

// readJSONBody returns the request body when it is exactly one JSON document sent as application/json
// (parameters such as charset are allowed) and at most BodyLimitBytes long.
func readJSONBody(w http.ResponseWriter, r *http.Request) (json.RawMessage, *apiError) {
	if !isJSONMediaType(r.Header.Get("Content-Type")) {
		problem := malformed("Content-Type must be " + jsonMediaType)
		return nil, &problem
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, BodyLimitBytes))
	if err != nil {
		problem := malformed("the request body could not be read (at most 1 MiB)")
		return nil, &problem
	}
	if len(raw) == 0 {
		problem := malformed("the request body is empty")
		return nil, &problem
	}
	if !json.Valid(raw) {
		problem := malformed("the request body is not valid JSON")
		return nil, &problem
	}
	return raw, nil
}

// isJSONMediaType compares the media type (before any ';' parameter) case-insensitively, like the Node
// server; mime.ParseMediaType would also reject malformed parameters, which the contract allows.
func isJSONMediaType(contentType string) bool {
	mediaType, _, _ := strings.Cut(contentType, ";")
	return strings.EqualFold(strings.TrimSpace(mediaType), jsonMediaType)
}
