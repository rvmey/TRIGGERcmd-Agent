#!/bin/sh
if [ $# -eq 0 ] ; then
    echo 'You need to specify the command result as a quoted sentence like this:'
    echo 'sh ~/.TRIGGERcmdData/sendresult.sh "This is the result of my command."'
    exit 1
fi

# The agent's token, from TCMD_TOKEN_FILE if the agent was started with one.
TCMD_TOKEN=$(cat "${TCMD_TOKEN_FILE:-$HOME/.TRIGGERcmdData/token.tkn}")

# --form-string sends each value as-is.  With -F, a result starting with @ or < would upload a file.
# TCMD_RUN_ID ties the result to the run that produced it.
curl -X POST https://www.triggercmd.com/api/command/result -H "Authorization: Bearer ${TCMD_TOKEN}" -H "content-type: multipart/form-data" --form-string computer_id="${TCMD_COMPUTER_ID}" --form-string command_id="${TCMD_COMMAND_ID}" --form-string run_id="${TCMD_RUN_ID}" --form-string result="${1}" >>~/.TRIGGERcmdData/results.log
