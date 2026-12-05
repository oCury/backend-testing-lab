package httpapi

import (
	"encoding/json"
	"net/http"
)

// successEnvelope and failureEnvelope are the uniform response bodies (ADR-0010, behavioral-contract §3):
// exactly one of data / error is non-null. Field order is the wire order.
type successEnvelope struct {
	Success bool      `json:"success"`
	Data    any       `json:"data"`
	Error   *struct{} `json:"error"`
}

type failureEnvelope struct {
	Success bool      `json:"success"`
	Data    *struct{} `json:"data"`
	Error   errorBody `json:"error"`
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

const contentTypeJSON = "application/json; charset=utf-8"

func writeSuccess(w http.ResponseWriter, status int, data any) {
	writeJSON(w, status, successEnvelope{Success: true, Data: data})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	encoded, err := json.Marshal(body)
	if err != nil {
		http.Error(w, "response encoding failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", contentTypeJSON)
	w.WriteHeader(status)
	_, _ = w.Write(encoded)
}
