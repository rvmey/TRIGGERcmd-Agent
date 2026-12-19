// Reads the true/false settings in commands.json.  The editor saves them as the strings "true" and
// "false", and the string "false" is truthy in JavaScript, so every check must go through isTrue.

function isTrue(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

// Whether a command may receive parameters.  TCMD_NO_PARAMS=1 turns parameters off for every command,
// whatever commands.json or the server says.
function allowsParams(cmd) {
  return !!cmd && isTrue(cmd.allowParams) && process.env.TCMD_NO_PARAMS !== '1';
}

module.exports = {
  isTrue: isTrue,
  allowsParams: allowsParams
};
