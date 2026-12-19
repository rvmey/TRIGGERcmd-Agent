if "%~1"=="" goto noparams
goto yesparams

:noparams
echo "You need to specify the command result as a quoted sentence like this:"
echo SendResults.sh "This is the result of my command."
goto end

:yesparams
rem The agent's token, from TCMD_TOKEN_FILE if the agent was started with one.
if defined TCMD_TOKEN_FILE (set /p TCMD_TOKEN=<"%TCMD_TOKEN_FILE%") else (set /p TCMD_TOKEN=<%USERPROFILE%\.TRIGGERcmdData\token.tkn)
rem --form-string sends each value as-is.  With -F, a result starting with an at sign would upload a file.
rem TCMD_RUN_ID ties the result to the run that produced it.
curl -X POST https://www.triggercmd.com/api/command/result -H "Authorization: Bearer %TCMD_TOKEN%" -H "content-type: multipart/form-data" --form-string "computer_id=%TCMD_COMPUTER_ID%" --form-string "command_id=%TCMD_COMMAND_ID%" --form-string "run_id=%TCMD_RUN_ID%" --form-string "result=%~1" >>%USERPROFILE%\.TRIGGERcmdData\results.log

:end