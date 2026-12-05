// Command api is the Go server of the appointment API. It is configured by the same environment
// variables as the Node server (behavioral-contract §1.1) and stops gracefully on SIGTERM or SIGINT.
package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/andrecury/backend-testing-lab/go/internal/server"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	code := server.Run(ctx, os.LookupEnv, os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}
