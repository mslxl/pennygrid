# syntax=docker/dockerfile:1
# The relay alone: one static binary on an empty base image.
#
#   docker build -t wealth-relay .
#   docker run -d --restart unless-stopped -p 127.0.0.1:8787:8787 -v wealth-relay:/data wealth-relay
#
# It speaks plain HTTP: the app only accepts it over HTTPS, so a reverse proxy
# goes in front (see "Running a relay" in app/README.md).
# Arguments after the image name go to the relay, for example `--official`.

FROM rust:1.100-alpine AS build
ARG TARGETARCH
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
# Size settings for this image only; the app's release build keeps its own.
# Panics still unwind, so one bad connection cannot stop the relay.
ENV CARGO_PROFILE_RELEASE_OPT_LEVEL=z \
    CARGO_PROFILE_RELEASE_LTO=fat \
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
    CARGO_PROFILE_RELEASE_STRIP=symbols
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target,id=wealth-relay-$TARGETARCH \
    cargo build --release --locked --bin wealth-relay \
    && install -D target/release/wealth-relay /out/wealth-relay \
    && mkdir /out/data

FROM scratch
COPY --from=build /out/wealth-relay /wealth-relay
# A new volume takes its owner from this folder.
COPY --from=build --chown=65532:65532 /out/data /data
USER 65532:65532
VOLUME /data
EXPOSE 8787
# The relay handles no signals, and as PID 1 it would ignore SIGTERM. Its state
# is replaced by rename, so it can be stopped at any point.
STOPSIGNAL SIGKILL
ENTRYPOINT ["/wealth-relay", "--listen", "0.0.0.0:8787", "--data", "/data"]
