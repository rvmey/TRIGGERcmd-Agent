#!/bin/sh
# Builds the headless agent Docker image for linux/amd64 and linux/arm64 and pushes it to Docker Hub as
# <image>:<agent version> and <image>:latest.  Run from the build workspace after linuxupload.sh.
#
#   DOCKERHUB_USER, DOCKERHUB_TOKEN  Docker Hub login (from a Jenkins credential; use an access token)
#   TCMD_GPG_KEY_ID     the release signing key the .deb's checksum is signed with
#   TCMD_DOCKER_IMAGE   the repository (default rvmey/triggercmdagent)
#   TCMD_PACKAGE_DIR    where the published packages are (default /mnt/nas/TriggerCMD)
#
# The image installs the published triggercmdagent-headless_<version>_all.deb, after checking its signature
# and hash, so it contains exactly the package customers can verify.  An amd64 build is smoke-tested before
# the multi-platform build is pushed.  Needs Docker buildx, and QEMU (binfmt) for building arm64 on amd64.
set -eu

PATH="$PATH:/usr/local/bin:/snap/bin:$HOME/bin:$HOME/.local/bin"
export PATH
command -v docker > /dev/null || { echo "docker was not found on PATH: $PATH"; exit 1; }
: "${DOCKERHUB_USER:?Set DOCKERHUB_USER and DOCKERHUB_TOKEN (Jenkins credential)}"
: "${DOCKERHUB_TOKEN:?Set DOCKERHUB_USER and DOCKERHUB_TOKEN (Jenkins credential)}"
: "${TCMD_GPG_KEY_ID:?Set TCMD_GPG_KEY_ID to the release signing key}"
IMAGE=${TCMD_DOCKER_IMAGE:-rvmey/triggercmdagent}
SRC=${TCMD_PACKAGE_DIR:-/mnt/nas/TriggerCMD}
PLATFORMS=linux/amd64,linux/arm64

agent_version=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' ubuntupackage.json | head -n 1)
[ -n "$agent_version" ] || { echo "Agent version not found in ubuntupackage.json"; exit 1; }
headless_name="triggercmdagent-headless_${agent_version}_all.deb"
revision=$(git rev-parse HEAD 2> /dev/null || echo unknown)

# Build from a local folder: the NAS is a network mount, and the Docker build stage owns build/.
STAGE="$(pwd)/dockerpublish-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp "$SRC/$headless_name" "$SRC/$headless_name.sha256" "$SRC/$headless_name.sha256.asc" "$STAGE/"
cp docker/headless/Dockerfile docker/headless/start.sh "$STAGE/"
cd "$STAGE"
echo "Checking $headless_name against its signed checksum"
gpg --batch --verify "$headless_name.sha256.asc" "$headless_name.sha256"
sha256sum -c "$headless_name.sha256"
mv "$headless_name" triggercmdagent.deb
rm -f "$headless_name.sha256" "$headless_name.sha256.asc"

# A private Docker config, so the login isn't left behind in the Jenkins user's ~/.docker.
DOCKER_CONFIG="$STAGE/.docker"
export DOCKER_CONFIG
mkdir -p "$DOCKER_CONFIG"
builder="tcmd-headless-${BUILD_NUMBER:-$$}"
smoke_tag="tcmd-headless-smoke:${BUILD_NUMBER:-$$}"
cleanup() {
  docker buildx rm "$builder" > /dev/null 2>&1 || true
  docker image rm "$smoke_tag" > /dev/null 2>&1 || true
  cd /
  rm -rf "$STAGE"
}
trap cleanup EXIT

docker buildx version > /dev/null 2>&1 || { echo "Docker buildx is not installed (package docker-buildx-plugin)."; exit 1; }
# Start the builder first, then ask what it supports: the platform list is only complete once it's running.
docker buildx create --name "$builder" --driver docker-container --bootstrap > /dev/null
docker buildx inspect "$builder" > builder.txt
if ! grep -i '^platforms:' builder.txt | grep -q 'linux/arm64'; then
  echo "The buildx builder can't build linux/arm64.  It reports:"
  grep -i '^platforms:' builder.txt || cat builder.txt
  echo "Check that QEMU emulation works on this host (the handler needs the F flag):"
  echo "  sudo apt install qemu-user-static binfmt-support"
  echo "  cat /proc/sys/fs/binfmt_misc/qemu-aarch64"
  echo "  docker run --rm --platform linux/arm64 alpine uname -m    # should print aarch64"
  exit 1
fi

build() {
  docker buildx build --builder "$builder" \
    --build-arg VERSION="$agent_version" --build-arg REVISION="$revision" "$@" .
}

# Log in first, so pulling the base image counts against the account's limits, not anonymous ones.
echo "$DOCKERHUB_TOKEN" | docker login --username "$DOCKERHUB_USER" --password-stdin > /dev/null

echo "Building and testing a linux/amd64 image"
build --platform linux/amd64 --load -t "$smoke_tag"
docker run --rm --entrypoint sh "$smoke_tag" -c '
  set -e
  node --version
  cd /agent
  node -e "require(\"./agent\"); require(\"./ha\"); require(\"./redact\"); require(\"./http\"); console.log(\"agent modules load\")"
  test -x /start.sh && test -x /usr/bin/tini
  id agent'

echo "Building and pushing $IMAGE:$agent_version and $IMAGE:latest for $PLATFORMS"
build --platform "$PLATFORMS" --push --sbom=true --provenance=mode=max \
  -t "$IMAGE:$agent_version" -t "$IMAGE:latest"

digest=$(docker buildx imagetools inspect "$IMAGE:$agent_version" --format '{{json .Manifest.Digest}}' | tr -d '"')
echo "Pushed $IMAGE:$agent_version ($digest)"
echo "To pin this exact image: $IMAGE@$digest"
docker logout > /dev/null 2>&1 || true
