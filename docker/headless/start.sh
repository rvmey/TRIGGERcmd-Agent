#!/bin/sh
# Configures the agent from environment variables, then runs it in the foreground.
#   TOKEN       the account's TRIGGERcmd token.  Or mount the token as a file and set TCMD_TOKEN_FILE to its path.
#               With neither, the agent prompts for a token (run with -it).
#   COMPUTERID  the computer this container acts as.  Without it, and without a computerid.cfg saved in a
#               volume, the agent registers a new computer.
#   COMMANDS    the commands.json content.  Without it, and without a saved commands.json, the default Linux
#               commands are used, unless TCMD_NO_DEFAULT_COMMANDS=1.
# The other TCMD_* variables in HEADLESS.md work too.  Data is kept in $HOME/.TRIGGERcmdData: /root as root,
# /home/agent with --user agent.
set -eu

APP_DIR=${TCMD_APP_DIR:-/usr/share/triggercmdagent/app/src}
DATA="$HOME/.TRIGGERcmdData"
mkdir -p "$DATA"
chmod 700 "$DATA"

if [ -n "${TOKEN:-}" ]; then
  if [ -n "${TCMD_TOKEN_FILE:-}" ]; then
    echo "TCMD_TOKEN_FILE is set, so the TOKEN environment variable is ignored."
  else
    (umask 077 && printf '%s' "$TOKEN" > "$DATA/token.tkn")
  fi
fi
if [ -z "${TCMD_TOKEN_FILE:-}" ]; then
  if [ -s "$DATA/token.tkn" ]; then
    # Read the token from the file, so the agent registers the computer without prompting, and exits
    # instead of waiting for input if the server rejects the token.
    export TCMD_TOKEN_FILE="$DATA/token.tkn"
  else
    echo "TOKEN environment variable not found.  We'll prompt for a token."
  fi
fi
# Commands the agent runs inherit its environment, so they shouldn't see the token.
unset TOKEN

if [ -n "${COMPUTERID:-}" ]; then
  printf '%s' "$COMPUTERID" > "$DATA/computerid.cfg"
elif [ ! -s "$DATA/computerid.cfg" ]; then
  echo "COMPUTERID environment variable not found.  We'll create a new computer in the account."
fi

if [ -n "${COMMANDS:-}" ]; then
  printf '%s\n' "$COMMANDS" > "$DATA/commands.json"
elif [ ! -s "$DATA/commands.json" ]; then
  if [ "${TCMD_NO_DEFAULT_COMMANDS:-}" = "1" ]; then
    echo "COMMANDS environment variable not found.  Starting with no commands."
  else
    echo "COMMANDS environment variable not found.  We'll use the default commands."
  fi
fi

cd "$APP_DIR"
exec node agent.js --console
