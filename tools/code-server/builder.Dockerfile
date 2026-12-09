ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE}
ARG TARGETARCH
RUN apk add --no-cache alpine-sdk bash python3 krb5-dev linux-headers pkgconf libx11-dev libxkbfile-dev libsecret-dev pax-utils
ARG RIPGREP_NAME
ARG RIPGREP_HASH
ADD --checksum=${RIPGREP_HASH} https://github.com/microsoft/ripgrep-prebuilt/releases/download/v13.0.0-13/${RIPGREP_NAME} /tmp/ripgrep.tar.gz
RUN mkdir -p /tmp/vscode-ripgrep-cache-1.15.14 \
 && cp /tmp/ripgrep.tar.gz "/tmp/vscode-ripgrep-cache-1.15.14/${RIPGREP_NAME}"
COPY tools/code-server/package.json /opt/ide/
RUN npm install --prefix /opt/ide --unsafe-perm --omit=dev --no-audit --no-fund \
 && npm prune --prefix /opt/ide/node_modules/code-server --omit=dev --ignore-scripts --package-lock=false --no-audit --no-fund \
 && npm cache clean --force
