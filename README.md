# TRIGGERcmd Agent
Electron / Node.js based agent to run commands on computers via TRIGGERcmd.com

## Features:
 - Electron Tray
 - React based GUI editor
 - Electron based text editor
 - Linux, Mac, and Windows package.json files
 - Sails.JS websockets

See a video showing how it works at:  https://triggercmd.com 

## Linux Release Signing Key
The checksum files published with the Linux packages at https://agents.triggercmd.com/ (`SHA256SUMS` and each `<package>.sha256`) are signed with this key:

```
67CD 4CA4 E09C 6A33 FA7F  5DF1 A835 E22D 43FD C29E
```

Download the public key from https://agents.triggercmd.com/triggercmd-release-key.asc, and make sure its fingerprint matches the one above before you trust it:

```sh
curl -fsSLO https://agents.triggercmd.com/triggercmd-release-key.asc
gpg --show-keys --with-fingerprint triggercmd-release-key.asc
gpg --import triggercmd-release-key.asc
```

The fingerprint is published here, separately from the download site, so a changed key on the download site can be detected. See [HEADLESS.md](HEADLESS.md) for verifying the headless agent package.

## Linux Build Prereq:
```
sudo apt install rpm
```

## Latest Tested Working Node Version
v22.14.0

## Windows Build Command
`winbuild.bat [version number]`