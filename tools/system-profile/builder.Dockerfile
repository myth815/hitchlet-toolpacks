ARG ALPINE
FROM --platform=$BUILDPLATFORM docker.io/library/golang@sha256:373193bcdbf03ded14f4fce730caddd5fd877bebf719d7829c50a75589e45c8d AS compiler
WORKDIR /src
ENV GOTOOLCHAIN=local CGO_ENABLED=0
COPY tools/hitchlet/src/ .
RUN --network=none go test ./...
ARG TARGETARCH
RUN --network=none GOOS=linux GOARCH="$TARGETARCH" \
    go build -trimpath -buildvcs=false -ldflags="-s -w -X main.toolName=system-profile" -o /out/hitchlet-system-profile .

FROM ${ALPINE}
COPY --from=compiler --chmod=0755 /out/hitchlet-system-profile /hitchlet-system-profile
