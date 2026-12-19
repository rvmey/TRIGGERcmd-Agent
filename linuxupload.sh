#!/bin/sh
# Uploads the Linux packages, their checksums and signatures to the agents S3 bucket, at the top of the
# bucket: s3://<bucket>/triggercmdagent_1.0.1_all.deb and so on.  Run from the build workspace (it reads
# ubuntupackage.json and ./out/make) after Jenkins has copied, hashed and signed the files.
#
#   TCMD_S3_BUCKET   the bucket name, e.g. triggercmdagents (required)
#   TCMD_GPG_KEY_ID  the release signing key; its public key is uploaded as triggercmd-release-key.asc
#   TCMD_PACKAGE_DIR where the files are (default /mnt/nas/TriggerCMD)
#
# Before uploading, it checks every file against SHA256SUMS and checks the signature, so it never publishes
# a file whose hash or signature doesn't match.  It uploads the packages first and the checksum files last,
# so a published checksum never names a file that isn't there yet.  A versioned headless package that is
# already in the bucket is never replaced.
set -eu

# Jenkins' sh step doesn't read ~/.bash_profile, which is bash-only, so add the folders it puts on PATH,
# where the AWS CLI may be installed.  AWS credentials come from ~/.aws as usual.
PATH="$PATH:/usr/local/bin:$HOME/bin:$HOME/.local/bin"
export PATH
command -v aws > /dev/null || { echo "The AWS CLI (aws) was not found on PATH: $PATH"; exit 1; }

: "${TCMD_S3_BUCKET:?Set TCMD_S3_BUCKET to the bucket name, for example triggercmdagents}"
: "${TCMD_GPG_KEY_ID:?Set TCMD_GPG_KEY_ID to the release signing key}"
SRC=${TCMD_PACKAGE_DIR:-/mnt/nas/TriggerCMD}

case "$TCMD_S3_BUCKET" in
  *[!a-z0-9.-]*|"") echo "TCMD_S3_BUCKET must be a bucket name, not a URL or path: $TCMD_S3_BUCKET"; exit 1 ;;
esac

agent_version=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' ubuntupackage.json | head -n 1)
[ -n "$agent_version" ] || { echo "Agent version not found in ubuntupackage.json"; exit 1; }
rpm_name=$(basename "$(find ./out/make -type f -name 'triggercmdagent-*-1.x86_64.rpm' | head -n 1)")
deb_name=$(basename "$(find ./out/make -type f -name 'triggercmdagent_*_amd64.deb' | head -n 1)")
headless_name="triggercmdagent-headless_${agent_version}_all.deb"

# Files whose names stay the same from build to build: no-cache, so a CDN in front of the bucket doesn't serve
# an old package next to a new checksum.
latest="triggercmdagent-1.0.1.x86_64.rpm triggercmdagent_1.0.1_amd64.deb triggercmdagent_1.0.1_all.deb"
# Files named for this version.
versioned="$rpm_name $deb_name"

cd "$SRC"

echo "Checking files against SHA256SUMS and its signature"
gpg --batch --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
gpg --batch --verify "$headless_name.sha256.asc" "$headless_name.sha256"
sha256sum -c "$headless_name.sha256"

content_type() {
  case "$1" in
    *.deb) echo application/vnd.debian.binary-package ;;
    *.rpm) echo application/x-rpm ;;
    *) echo text/plain ;;
  esac
}

# upload <file> <cache-control>
# public-read: the bucket serves downloads as public objects (CloudFront reads it without an origin access
# identity), so an object without it returns 403.
upload() {
  aws s3 cp "$1" "s3://$TCMD_S3_BUCKET/$1" --only-show-errors --acl public-read \
    --content-type "$(content_type "$1")" --cache-control "$2"
  echo "Uploaded $1"
}

exists_in_bucket() {
  aws s3api head-object --bucket "$TCMD_S3_BUCKET" --key "$1" > /dev/null 2>&1
}

# Versioned headless package: uploaded once, never replaced.
if exists_in_bucket "$headless_name"; then
  echo "$headless_name is already in the bucket, so it is left unchanged."
else
  upload "$headless_name" "public, max-age=31536000, immutable"
  upload "$headless_name.sha256" "public, max-age=31536000, immutable"
  upload "$headless_name.sha256.asc" "public, max-age=31536000, immutable"
fi

# Packages, then their checksums.
for f in $versioned; do
  upload "$f" "public, max-age=86400"
done
for f in $latest; do
  upload "$f" "no-cache"
done
for f in $versioned; do
  upload "$f.sha256" "public, max-age=86400"
done
for f in $latest; do
  upload "$f.sha256" "no-cache"
done

# The public key, so customers can check signatures.
gpg --batch --armor --export "$TCMD_GPG_KEY_ID" > triggercmd-release-key.asc
upload triggercmd-release-key.asc "no-cache"

# The combined list and its signature go last.
upload SHA256SUMS "no-cache"
upload SHA256SUMS.asc "no-cache"

echo "Uploaded the Linux packages to s3://$TCMD_S3_BUCKET/"
