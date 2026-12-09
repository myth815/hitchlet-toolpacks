ARG ALPINE=alpine:3.24.4
FROM ${ALPINE} AS recipes
ARG PACKAGES
RUN if [ -n "$PACKAGES" ]; then apk add --no-cache $PACKAGES; fi

FROM ${ALPINE} AS ext4
ARG E2FSPROGS_APK
RUN apk add --no-cache "e2fsprogs=${E2FSPROGS_APK}" "e2fsprogs-extra=${E2FSPROGS_APK}"
