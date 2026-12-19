// Redacts command output before the agent sends it to triggercmd.com or writes it to its log.
//
// The agent's own token is always removed.  TCMD_REDACT_FILE can name a file of regular expressions, one per
// line (blank lines and lines starting with # are ignored), and every match is replaced with [REDACTED].
// If TCMD_REDACT_FILE is set but the file can't be read or a pattern is invalid, output is withheld
// completely rather than sent unredacted.

var fs = require('fs');

var REPLACEMENT = '[REDACTED]';
var WITHHELD = '[output withheld: the redaction patterns in TCMD_REDACT_FILE could not be loaded]';

var loaded = false;
var patterns = [];
var loadError = null;

function load() {
  if (loaded) {
    return;
  }
  loaded = true;
  var file = process.env.TCMD_REDACT_FILE;
  if (!file) {
    return;
  }
  try {
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(function (line, i) {
      var pattern = line.trim();
      if (!pattern || pattern.charAt(0) === '#') {
        return;
      }
      try {
        patterns.push(new RegExp(pattern, 'g'));
      } catch (e) {
        throw new Error('line ' + (i + 1) + ': ' + e.message);
      }
    });
    console.log('Loaded ' + patterns.length + ' redaction pattern(s) from ' + file + '.');
  } catch (e) {
    loadError = e.message;
    patterns = [];
    console.log('Could not load redaction patterns from ' + file + ' (' + e.message + ').  Command output will be withheld.');
  }
}

// secrets: exact strings to remove as well, such as the token.  Very short strings are skipped, since
// removing them would mangle ordinary output.
function redact(text, secrets) {
  load();
  if (loadError) {
    return WITHHELD;
  }
  var out = String(text || '');
  (secrets || []).forEach(function (secret) {
    if (secret && String(secret).length >= 8) {
      out = out.split(String(secret)).join(REPLACEMENT);
    }
  });
  patterns.forEach(function (re) {
    out = out.replace(re, REPLACEMENT);
  });
  return out;
}

module.exports = {
  load: load,
  redact: redact
};
