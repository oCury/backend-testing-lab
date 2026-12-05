package server

import (
	"io"
	"log/slog"
	"strings"
)

// NewJSONLogger writes one JSON object per line (behavioral-contract §1.1), with lower-case levels like
// the Node server ("info", "error"). *slog.Logger satisfies application.Logger and notify.InfoLogger.
func NewJSONLogger(w io.Writer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{ReplaceAttr: lowerCaseLevel}))
}

func lowerCaseLevel(groups []string, attr slog.Attr) slog.Attr {
	if len(groups) == 0 && attr.Key == slog.LevelKey {
		return slog.String(slog.LevelKey, strings.ToLower(attr.Value.String()))
	}
	return attr
}
