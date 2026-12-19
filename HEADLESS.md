# Headless TRIGGERcmd agent (Linux)

The headless agent is the TRIGGERcmd agent without the desktop GUI. It needs only Node.js 12 or later. The same package is used on Raspberry Pi.

## Download and verify

Each release is published under a filename that is never replaced, next to its SHA-256 file:

```
https://agents.triggercmd.com/triggercmdagent-headless_<version>_all.deb
https://agents.triggercmd.com/triggercmdagent-headless_<version>_all.deb.sha256
```

`triggercmdagent_1.0.1_all.deb` is always the latest build, and `SHA256SUMS` lists the hashes of the current Linux packages.

```sh
sha256sum -c triggercmdagent-headless_<version>_all.deb.sha256
```

Each checksum file is signed with the TRIGGERcmd release key (`.asc` next to it; `SHA256SUMS.asc` for `SHA256SUMS`). Import the public key from https://agents.triggercmd.com/triggercmd-release-key.asc after checking that its fingerprint matches the one in the [README](README.md#linux-release-signing-key), then check the signature:

```sh
gpg --verify triggercmdagent-headless_<version>_all.deb.sha256.asc triggercmdagent-headless_<version>_all.deb.sha256
```

Dependencies are pinned by `rpipackage-lock.json`, installed with `npm ci`, and bundled into the package. Installing the package runs no npm and downloads nothing.

## Install and run without root

```sh
sudo apt install ./triggercmdagent-headless_<version>_all.deb
triggercmdagent          # runs as the current user, in the foreground
```

The agent runs as the user who starts it and only runs commands marked `"ground":"foreground"`. It opens no listening ports and needs no capabilities. It only makes outbound HTTPS and WebSocket connections to www.triggercmd.com. Do not run `installdaemon.sh`: it installs a systemd service that runs as root. The HomeKit bridge is not included in this package.

## Commands: the allowlist

The cloud sends only a command's name. The agent runs the command line stored locally for that name in `~/.TRIGGERcmdData/commands.json`, and ignores any name that isn't there. Command lines are never uploaded.

## Environment variables

| Variable | Effect |
|---|---|
| `TCMD_TOKEN_FILE=/path` | Read the token from this file (such as a mounted secret) instead of `~/.TRIGGERcmdData/token.tkn`. The agent never writes it and never prompts. On first start it registers the computer by itself. It exits with code 1 if the file is empty or the server rejects the token. |
| `TCMD_COMPUTER_NAME=name` | The name used when the computer is registered. The default is the hostname. |
| `TCMD_NO_DEFAULT_COMMANDS=1` | If `commands.json` doesn't exist, create it empty (`[]`) instead of copying the sample commands. |
| `TCMD_NO_PARAMS=1` | Ignore parameters for every command, whatever `commands.json` or the server says. |
| `TCMD_NO_OUTPUT_LOG=1` | Keep command lines, parameter values and command output out of the agent's log. |
| `TCMD_REDACT_FILE=/path` | Regular expressions, one per line (`#` starts a comment). Matches in command output are replaced with `[REDACTED]` before output is logged or sent. If the file can't be loaded, output is withheld entirely. The agent's own token is always removed. |

## Tokens

Get a token at https://www.triggercmd.com/user/computer/create after logging in. The token gives access to your whole TRIGGERcmd account, so use an account dedicated to the computers this agent runs on. Revoke a token, or all tokens, at https://www.triggercmd.com/user/tokenUsage.

When the agent saves the token itself (without `TCMD_TOKEN_FILE`), it writes `token.tkn` readable only by its owner (0600), in a folder only the owner can open (0700).

## Command output

By default no command output is sent. A command with `"returnOutput": "true"` sends the last 16 KB of stdout and 8 KB of stderr, after redaction. triggercmd.com deletes run records after 8 months.

## Docker image

`rvmey/triggercmdagent` on Docker Hub (linux/amd64 and linux/arm64) is Ubuntu 24.04 with this package installed. `rvmey/triggercmdagent:<version>` installs `triggercmdagent-headless_<version>_all.deb`, checked against its signed checksum when the image is built. Each image has an SBOM and build provenance attached. To run exactly the image you reviewed, pin it by digest: `rvmey/triggercmdagent@sha256:...`.

The container is configured with these variables, as well as the `TCMD_*` variables above:

| Variable | Effect |
|---|---|
| `TOKEN` | Your token. It's saved in the data folder and removed from the environment, so commands don't see it. A mounted file with `TCMD_TOKEN_FILE` is better: the token then stays out of `docker inspect`. |
| `COMPUTERID` | The computer this container acts as. Without it, and without a `computerid.cfg` saved in a volume, the agent registers a new computer each time the container starts. |
| `COMMANDS` | The content of `commands.json`, written each time the container starts. |

The container runs as root by default, as earlier images did, with its data in `/root/.TRIGGERcmdData`. To run without root, run it as the image's `agent` user, whose data folder is `/home/agent/.TRIGGERcmdData`:

```sh
docker run -d --name tcmd --restart unless-stopped \
  --user agent --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -v tcmd-data:/home/agent/.TRIGGERcmdData \
  -v /path/to/tcmd_token:/run/secrets/tcmd_token:ro \
  -e TCMD_TOKEN_FILE=/run/secrets/tcmd_token \
  -e TCMD_COMPUTER_NAME=build-runner-1 \
  -e TCMD_NO_DEFAULT_COMMANDS=1 -e TCMD_NO_PARAMS=1 -e TCMD_NO_OUTPUT_LOG=1 \
  -e COMMANDS='[{"trigger":"Status","command":"uptime","ground":"foreground","allowParams":"false"}]' \
  rvmey/triggercmdagent:<version>
```

The data folder must be writable, so keep it in a volume: the agent keeps `commands.json`, a backup of it, and `computerid.cfg` there. Commands run as the container's user, inside the container, so install anything they need in an image built on this one.
