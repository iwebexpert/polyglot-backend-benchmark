// Command server runs the Mortgage Lab API.
//
//	go run ./cmd/server            start the server (docs at /docs)
//	server -addr :8080 -access-log=false   as in the production image
//	go run ./cmd/server openapi    print the OpenAPI document as YAML and exit
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5/middleware"

	"mortgage-lab/internal/api"
	"mortgage-lab/internal/mortgage"
	"mortgage-lab/internal/store"
)

func main() {
	addr := flag.String("addr", "localhost:8888", "listen address")
	// The other seven backends do not log every request by default; the production
	// image turns this off too, so all eight do the same work per request.
	accessLog := flag.Bool("access-log", true, "log every request")
	flag.Parse()

	handler, humaAPI := api.New(store.NewPrograms(mortgage.DefaultPrograms()))

	if flag.Arg(0) == "openapi" {
		spec, err := humaAPI.OpenAPI().YAML()
		if err != nil {
			log.Fatal(err)
		}
		_, _ = os.Stdout.Write(spec)
		return
	}

	if *accessLog {
		handler = middleware.Logger(handler)
	}
	srv := &http.Server{
		Addr:              *addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	log.Printf("API docs: http://%s/docs", *addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
