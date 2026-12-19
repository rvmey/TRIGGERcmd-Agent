#!/bin/sh
# Uploads the Linux packages, their checksums and signatures to the agents S3 bucket, at the top of the
# bucket: s3://<bucket>/triggercmdagent_1.0.1_all.deb and so on.  Run from the build workspace (it reads
# ubuntupackage.json and ./out/make) after Jenkins has copied, hashed and signed the files.
#
#   TCMD_S3_BUCKET   the bucket name, e.g. triggercmdagents (required)
#   TCMD_GPG_KEY_ID  the release signing key; its public key is uploaded as triggercmd-release-key.asc
#   TCMD_PACKAGE_DIR where the files are (default /mnt/nas/TriggerCMD)
#   TCMD_CLOUDFRONT_ID the CloudFront distribution in front of the bucket, e.g. E19731ENLC3181 (required)
#
# Before uploading, it checks every file against SHA256SUMS and checks the signature, so it never publishes
# a file whose hash or signature doesn't match.  It uploads the packages first and the checksum files last,
# so a published checksum never names a file that isn't there yet.  A versioned headless package that is
# already in the bucket is never replaced.  Afterwards it checks that every uploaded file can be downloaded
# anonymously, and clears CloudFront's cached copies of the files that can change.
#
# The AWS credentials need s3:PutObject, s3:PutObjectAcl and s3:GetObject on the bucket, plus
# cloudfront:CreateInvalidation and cloudfront:GetInvalidation on the distribution.
set -eu

# Jenkins' sh step doesn't read ~/.bash_profile, which is bash-only, so add the folders it puts on PATH,
# where the AWS CLI may be installed.  AWS credentials come from ~/.aws as usual.
PATH="$PATH:/usr/local/bin:$HOME/bin:$HOME/.local/bin"
export PATH
command -v aws > /dev/null || { echo "The AWS CLI (aws) was not found on PATH: $PATH"; exit 1; }
command -v curl > /dev/null || { echo "curl was not found on PATH: $PATH"; exit 1; }

: "${TCMD_S3_BUCKET:?Set TCMD_S3_BUCKET to the bucket name, for example triggercmdagents}"
: "${TCMD_GPG_KEY_ID:?Set TCMD_GPG_KEY_ID to the release signing key}"
SRC=${TCMD_PACKAGE_DIR:-/mnt/nas/TriggerCMD}

: "${TCMD_CLOUDFRONT_ID:?Set TCMD_CLOUDFRONT_ID to the CloudFront distribution in front of the bucket}"

case "$TCMD_S3_BUCKET" in
  *[!a-z0-9.-]*|"") echo "TCMD_S3_BUCKET must be a bucket name, not a URL or path: $TCMD_S3_BUCKET"; exit 1 ;;
esac
case "$TCMD_CLOUDFRONT_ID" in
  *[!A-Z0-9]*) echo "TCMD_CLOUDFRONT_ID must be a distribution ID like E19731ENLC3181: $TCMD_CLOUDFRONT_ID"; exit 1 ;;
esac

agent_version=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' ubuntupackage.json | head -n 1)
[ -n "$agent_version" ] || { echo "Agent version not found in ubuntupackage.json"; exit 1; }
rpm_name=$(basename "$(find ./out/make -type f -name 'triggercmdagent-*-1.x86_64.rpm' | head -n 1)")
deb_name=$(basename "$(find ./out/make -type f -name 'triggercmdagent_*_amd64.deb' | head -n 1)")
headless_name="triggercmdagent-headless_${agent_version}_all.deb"

# Files that every build replaces: the fixed 1.0.1 names, and the desktop packages named for this version,
# which a rebuild of the same version replaces too.  They're uploaded no-cache, so CloudFront doesn't serve an
# old package next to a new checksum.
latest="triggercmdagent-1.0.1.x86_64.rpm triggercmdagent_1.0.1_amd64.deb triggercmdagent_1.0.1_all.deb"
versioned="$rpm_name $deb_name"

# Work from a local copy, not the NAS.  aws on the Jenkins host is a snap, and the snap launcher can fail to
# open a working folder on a network mount ("cannot open path of the current working directory"), which
# stopped an earlier run partway and left packages in the bucket that didn't match the published checksums.
# Copying first also means a NAS problem stops the script before anything is uploaded.
# The copy goes in the workspace itself, not build/: the Docker build stage runs as root and creates build/,
# so the jenkins user can't write in it.
STAGE="$(pwd)/linuxupload-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
echo "Copying the files from $SRC to $STAGE"
for f in $versioned $latest "$headless_name"; do
  cp "$SRC/$f" "$SRC/$f.sha256" "$STAGE/"
done
cp "$SRC/$headless_name.sha256.asc" "$SRC/SHA256SUMS" "$SRC/SHA256SUMS.asc" "$STAGE/"
cd "$STAGE"

# If an upload fails partway, the bucket can hold packages that don't match its checksum files.
# uploads_done is set once SHA256SUMS.asc, the last upload, is in.
uploaded=""
uploads_done=""
trap 'status=$?
if [ $status -ne 0 ] && [ -n "$uploads_done" ]; then
  echo "Every file was uploaded, but a later step failed, so CloudFront may still serve old copies of some of them.  Fix the problem and run the job again."
elif [ $status -ne 0 ] && [ -n "$uploaded" ]; then
  echo "Uploading stopped partway, so s3://$TCMD_S3_BUCKET/ may now hold packages that do not match its checksum files.  Fix the problem and run the job again."
fi' EXIT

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
  if ! aws s3 cp "$1" "s3://$TCMD_S3_BUCKET/$1" --only-show-errors --acl public-read \
      --content-type "$(content_type "$1")" --cache-control "$2"; then
    echo "Uploading $1 failed."
    exit 1
  fi
  uploaded="$uploaded $1"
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
for f in $versioned $latest; do
  upload "$f" "no-cache"
done
for f in $versioned $latest; do
  upload "$f.sha256" "no-cache"
done

# The public key, so customers can check signatures.
gpg --batch --armor --export "$TCMD_GPG_KEY_ID" > triggercmd-release-key.asc
upload triggercmd-release-key.asc "no-cache"

# The combined list and its signature go last.
upload SHA256SUMS "no-cache"
upload SHA256SUMS.asc "no-cache"
uploads_done=1

echo "Uploaded the Linux packages to s3://$TCMD_S3_BUCKET/"

# Every uploaded file must be downloadable without credentials, or downloads fail with 403.
echo "Checking that the uploaded files are public"
not_public=""
for f in $uploaded; do
  if ! curl -fsS -o /dev/null -r 0-0 "https://$TCMD_S3_BUCKET.s3.amazonaws.com/$f" 2> /dev/null; then
    not_public="$not_public $f"
  fi
done
if [ -n "$not_public" ]; then
  echo "These files can't be downloaded anonymously:$not_public"
  exit 1
fi

# CloudFront may hold copies cached before this build, including ones fetched before they were no-cache, so
# without this it could serve an old package next to a new SHA256SUMS.  /triggercmdagent* covers every
# package and checksum; the versioned headless files in it never change, so clearing them does no harm.
# Each wildcard path counts as one invalidation path.
dist=$TCMD_CLOUDFRONT_ID
invalidation=$(aws cloudfront create-invalidation --distribution-id "$dist" --output text --query Invalidation.Id \
  --paths "/triggercmdagent*" "/SHA256SUMS*" "/triggercmd-release-key.asc")
echo "Started CloudFront invalidation $invalidation on $dist"
if aws cloudfront wait invalidation-completed --distribution-id "$dist" --id "$invalidation"; then
  echo "CloudFront invalidation $invalidation completed"
else
  echo "CloudFront invalidation $invalidation is still running.  The new files are uploaded; CloudFront will serve them once it finishes."
fi

cd /
rm -rf "$STAGE"
