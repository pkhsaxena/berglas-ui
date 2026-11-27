# The browser version of berglas-ui in a container: the core serves the ui at
# http://berglas-ui.localhost:8080 and you sign in with a passkey. Until one
# is registered it prints a one-time setup link to its output.
# It reads Google Application Default Credentials from a mounted gcloud
# folder, and keeps its config in a mounted ~/.berglas-ui. See compose.yaml.
#
# Build from the repository root (the context must hold ui/ and core/):
#   docker build -f docker/Dockerfile -t berglas-ui .
#   docker run --rm -p 127.0.0.1:8080:8080 berglas-ui -demo      # made-up secrets, no Google account
#
# Publish the port on 127.0.0.1 only: with a bare -p 8080:8080, Docker listens
# on every network interface, and only the sign-in would stand between your
# network and your secrets. (A -demo run keeps the old way: a fresh token link
# each launch, so no demo passkeys pile up in your keychain.)

# The ui and the Go build run on the build machine's own CPU (no emulation);
# Go cross-compiles for the image's target CPU.
FROM --platform=$BUILDPLATFORM node:26-alpine AS ui
WORKDIR /src/ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY ui/ ./
# vite writes to ../core/webui/dist, which the Go build embeds
RUN mkdir -p ../core/webui/dist && npm run build

FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine AS core
ARG TARGETOS TARGETARCH
ARG VERSION=dev
WORKDIR /src/core
COPY core/go.mod core/go.sum ./
RUN go mod download
COPY core/ ./
COPY --from=ui /src/core/webui/dist ./webui/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags "-s -w -X main.version=$VERSION" -o /out/berglas-ui ./cmd/berglas-ui
RUN mkdir -p /out/home

# no shell, no package manager; runs as the unprivileged "nonroot" user (65532)
FROM gcr.io/distroless/static-debian13:nonroot
COPY --from=core /out/berglas-ui /usr/local/bin/berglas-ui
# HOME is a folder of its own, not distroless's /home/nonroot: that one is
# mode 700, so a container run as your own user (BERGLAS_UI_USER, on Linux)
# couldn't reach the mounts inside it. This one is 755: anyone can pass
# through, only nonroot can write. ~/.berglas-ui mounts at
# /home/berglas/.berglas-ui and the gcloud folder at /home/berglas/.config/gcloud.
COPY --from=core --chown=65532:65532 --chmod=755 /out/home /home/berglas
ENV HOME=/home/berglas
EXPOSE 8080
# inside the container the core must listen on every interface so Docker can
# forward the port; publish it as 127.0.0.1:8080 on the host. Set
# BERGLAS_UI_LISTEN (compose does) to use another port: keep the host and
# container ports the same, so the printed link has the right one.
ENV BERGLAS_UI_LISTEN=0.0.0.0:8080
ENTRYPOINT ["/usr/local/bin/berglas-ui", "-allow-non-loopback"]
