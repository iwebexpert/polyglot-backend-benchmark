# The PHP backend: Symfony on FrankenPHP in worker mode. The stages follow the official Symfony
# Docker template (github.com/dunglas/symfony-docker, Dockerfile): a FrankenPHP base, a dev
# image, a production builder and a minimal production image that copies FrankenPHP, PHP, the
# extensions and the shared libraries they load onto debian slim. Differences from the template
# are listed in README.md ("Production image").

# Versions
FROM dunglas/frankenphp:1.13.5-php8.5.12-trixie@sha256:667c5fffd348d9c3c260803d75956f1d9aace7e4b7331d8893de6f101d7e0e57 AS frankenphp_upstream
FROM composer:2.11.2 AS composer_upstream

# Base FrankenPHP image: the PHP extensions the API needs (APCu for the shared program store,
# bcmath for BcMath\Number) and Composer.
FROM frankenphp_upstream AS frankenphp_base
SHELL ["/bin/bash", "-euxo", "pipefail", "-c"]
WORKDIR /app
RUN <<-EOF
	apt-get update
	apt-get install -y --no-install-recommends unzip
	install-php-extensions apcu-5.1.28 bcmath
	rm -rf /var/lib/apt/lists/*
EOF
COPY --from=composer_upstream --link /usr/bin/composer /usr/bin/composer
ENV COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_CACHE_DIR=/var/cache/composer
ENV PHP_INI_SCAN_DIR=":$PHP_INI_DIR/app.conf.d"
ENV SERVER_NAME=:8080
COPY --link frankenphp/conf.d/10-app.ini $PHP_INI_DIR/app.conf.d/
COPY --link frankenphp/Caddyfile /etc/frankenphp/Caddyfile
CMD ["frankenphp", "run", "--config", "/etc/frankenphp/Caddyfile"]

# Development and tools (tests, spec export): php.ini-development, and the FrankenPHP worker
# restarts when a file changes (the template's dev setup). pcntl for the store's concurrency
# test and the benchmark harness.
FROM frankenphp_base AS dev
ENV APP_ENV=dev FRANKENPHP_WORKER_CONFIG=watch
RUN <<-EOF
	mv "$PHP_INI_DIR/php.ini-development" "$PHP_INI_DIR/php.ini"
	install-php-extensions pcntl
EOF
CMD ["frankenphp", "run", "--config", "/etc/frankenphp/Caddyfile", "--watch"]

# Builder of the production image: dependencies without dev packages, an authoritative class
# map, the warmed-up prod cache (container, routes, serializer and validator metadata, the
# preload list).
FROM frankenphp_base AS frankenphp_prod_builder
ENV APP_ENV=prod APP_DEBUG=0
RUN mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"
COPY --link frankenphp/conf.d/20-app.prod.ini $PHP_INI_DIR/app.conf.d/
# Dependencies first, in their own layer; Composer's cache in a BuildKit cache mount.
COPY --link composer.json composer.lock ./
RUN --mount=type=cache,target=/var/cache/composer \
    composer install --prefer-dist --no-dev --no-autoloader --no-scripts --no-progress --no-interaction
COPY --link bin bin
COPY --link config config
COPY --link public public
COPY --link src src
RUN <<-EOF
	mkdir -p var/cache var/log var/share
	composer dump-autoload --classmap-authoritative --no-dev
	php bin/console cache:warmup
	chmod +x bin/console
	chmod -R g=u var
EOF
# Shared libraries needed by FrankenPHP, PHP and the extensions (as in the template).
RUN <<-'EOF'
	apt-get update
	apt-get install -y --no-install-recommends libtree
	mkdir -p /tmp/libs
	BINARIES=(frankenphp php)
	for target in $(printf '%s\n' "${BINARIES[@]}" | xargs -I{} which {}) \
		$(find "$(php -r 'echo ini_get("extension_dir");')" -maxdepth 2 -name "*.so"); do
		libtree -pv "$target" 2>/dev/null | grep -oP '(?:── )\K/\S+(?= \[)' | while IFS= read -r lib; do
			[ -f "$lib" ] && cp -n "$lib" /tmp/libs/
		done
	done
	rm -rf /var/lib/apt/lists/*
EOF

# Production image: FrankenPHP and PHP on debian slim, non-root, plain HTTP on 0.0.0.0:8080.
FROM debian:13.7-slim@sha256:a72b4433de1cf7d6bae0c4cee74d0547f58601a643b3375f070c51600d63b6b2 AS prod
SHELL ["/bin/bash", "-euxo", "pipefail", "-c"]
ENV APP_ENV=prod APP_DEBUG=0
ENV PHP_INI_SCAN_DIR=":/usr/local/etc/php/app.conf.d"
# GODEBUG: the default of the FrankenPHP images; XDG_*: Caddy's data and configuration.
ENV GODEBUG=cgocheck=0 XDG_CONFIG_HOME=/config XDG_DATA_HOME=/data SERVER_NAME=:8080
COPY --from=frankenphp_prod_builder /usr/local/bin/frankenphp /usr/local/bin/frankenphp
COPY --from=frankenphp_prod_builder /usr/local/bin/php /usr/local/bin/php
COPY --from=frankenphp_prod_builder /usr/local/lib/php/extensions /usr/local/lib/php/extensions
COPY --from=frankenphp_prod_builder /tmp/libs /usr/lib
COPY --from=frankenphp_prod_builder /usr/local/etc/php/conf.d /usr/local/etc/php/conf.d
COPY --from=frankenphp_prod_builder /usr/local/etc/php/php.ini /usr/local/etc/php/php.ini
COPY --from=frankenphp_prod_builder /usr/local/etc/php/app.conf.d /usr/local/etc/php/app.conf.d
COPY --from=frankenphp_prod_builder /etc/frankenphp/Caddyfile /etc/frankenphp/Caddyfile
RUN <<-EOF
	mkdir -p /data/caddy /config/caddy
	chown -R www-data:www-data /data /config
	# Remove setuid/setgid bits
	find / -perm /6000 -type f -exec chmod a-s {} + 2>/dev/null || true
EOF
COPY --from=frankenphp_prod_builder /app /app
# Group 0 + g=u for arbitrary-UID runtimes (e.g. OpenShift).
COPY --chown=www-data:0 --from=frankenphp_prod_builder /app/var /app/var
RUN chown www-data:0 /app/var && chmod g=u /app/var
# www-data, numeric so runtimes can verify runAsNonRoot
USER 33
WORKDIR /app
EXPOSE 8080
CMD ["frankenphp", "run", "--config", "/etc/frankenphp/Caddyfile"]

# In-process financial benchmark (benchmarks/README.md): the production image with the harness
# and pcntl, PHP's standard extension for forking worker processes (offers_parallel).
FROM frankenphp_prod_builder AS bench_builder
RUN install-php-extensions pcntl

FROM prod AS bench
COPY --from=bench_builder /usr/local/lib/php/extensions /usr/local/lib/php/extensions
COPY --from=bench_builder /usr/local/etc/php/conf.d /usr/local/etc/php/conf.d
COPY --link bench/bench.php /app/bench/bench.php
# The CLI SAPI keeps OPcache off by default; enabling it runs the domain code through the same
# OPcache optimizer as in the server (JIT stays at its default, disabled, in both).
ENTRYPOINT ["php", "-d", "opcache.enable_cli=1", "/app/bench/bench.php"]
