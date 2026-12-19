set -e
umask 0022
export PATH="./node_modules/.bin:$PATH"

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y jq fakeroot dpkg rpm git

# Linux deb and rpm
cp ubuntupackage.json package.json
npm install

# ^ npm install runs without NODE_ENV=production, so it installs all dependencies including devDependencies (which contain @electron-forge/cli and the makers)
export NODE_ENV=production

rm -rf out/make/*
npm run make

# Headless agent (Node.js only, no GUI), which is also the Raspberry Pi package.
# Its dependencies are pinned by the committed rpipackage-lock.json, installed with npm ci, and bundled into
# the .deb (--install-strategy copy), so installing the package runs no npm and downloads nothing.
# Only the files the headless agent uses are packaged: no GUI, no HomeKit bridge.
npm i -g node-deb@0.10.7
HEADLESS=build/headless
HEADLESS_FILES="agent.js daemon.js ha.js homekitbridge.js http.js cmdflags.js redact.js triggercmd.js
  gd_bundle-g2-g1.crt linuxcommands.json rpicommands.json home_assistant_config.json sendresult.sh
  piagent.sh installdaemon.sh removedaemon.sh daemonmgr.sh
  triggercmdagent.service.top triggercmdagent.service.bottom"
rm -rf "$HEADLESS"
mkdir -p "$HEADLESS/src"
cp rpipackage.json "$HEADLESS/package.json"
cp rpipackage-lock.json "$HEADLESS/package-lock.json"
for f in $HEADLESS_FILES; do
  cp "src/$f" "$HEADLESS/src/"
done
(
  cd "$HEADLESS"
  npm ci --omit=dev --ignore-scripts
  # --no-default-package-dependencies: depend only on what rpipackage.json lists (nodejs).  By default
  # node-deb also adds sudo, which the agent doesn't use.
  node-deb --install-strategy copy --no-default-package-dependencies -- src/
)
cp "$HEADLESS"/triggercmdagent_*_all.deb .