# The TRIGGERcmd headless agent image, published to Docker Hub as rvmey/triggercmdagent by dockerpublish.sh.
# It installs the signed, published headless .deb (dependencies pinned and bundled; see HEADLESS.md), and
# keeps the interface of the earlier images: /start.sh configured by TOKEN, COMPUTERID and COMMANDS.
FROM ubuntu:24.04

ARG VERSION=unknown
ARG REVISION=unknown
LABEL org.opencontainers.image.title="TRIGGERcmd headless agent" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION" \
      org.opencontainers.image.source="https://github.com/rvmey/TRIGGERcmd-Agent" \
      org.opencontainers.image.documentation="https://github.com/rvmey/TRIGGERcmd-Agent/blob/master/HEADLESS.md"

ENV DEBIAN_FRONTEND=noninteractive

# tini runs as PID 1, so docker stop's SIGTERM reaches the agent and finished command processes are reaped.
# The "agent" user is for running without root: docker run --user agent ...
COPY triggercmdagent.deb /tmp/triggercmdagent.deb
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini /tmp/triggercmdagent.deb \
 && rm -rf /var/lib/apt/lists/* /tmp/triggercmdagent.deb \
 && useradd --create-home --uid 10001 --user-group agent \
 && install -d -o agent -g agent -m 700 /home/agent/.TRIGGERcmdData \
 && ln -s /usr/share/triggercmdagent/app/src /agent

COPY start.sh /start.sh
RUN chmod 755 /start.sh

WORKDIR /agent
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/start.sh"]
