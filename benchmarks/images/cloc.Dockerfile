# cloc from the Alpine package repository: the official cloc image has no arm64 build.
FROM alpine:3.22
RUN apk add --no-cache cloc
ENTRYPOINT ["cloc"]
