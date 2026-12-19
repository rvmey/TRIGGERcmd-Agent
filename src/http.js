// A small HTTPS client for the agent's calls to triggercmd.com.  It replaces the deprecated request
// package (and the form-data and tough-cookie packages it brought in), and keeps request's callback
// shape: callback(error, response, body), where response has statusCode and headers and body is a string.
//
// options: url, method (default GET), headers, form (an object sent URL-encoded), ca, timeout (ms).
// It does not follow redirects and keeps no cookies: the agent authenticates with a bearer token.

var https = require('https');
var http = require('http');
var querystring = require('querystring');

var DEFAULT_TIMEOUT_MS = 30000;

// request used the qs package for forms, which leaves out keys whose value is undefined.
function encodeForm(form) {
  var clean = {};
  Object.keys(form).forEach(function (key) {
    if (form[key] !== undefined) {
      clean[key] = (form[key] === null) ? '' : form[key];
    }
  });
  return querystring.stringify(clean);
}

function httpRequest(options, callback) {
  var done = false;
  function finish(err, response, body) {
    if (done) return;
    done = true;
    if (typeof callback === 'function') {
      callback(err, response, body);
    }
  }

  var url;
  try {
    url = new URL(options.url);
  } catch (e) {
    return process.nextTick(function () { finish(e); });
  }

  var method = (options.method || 'GET').toUpperCase();
  var headers = Object.assign({}, options.headers || {});
  var payload = null;

  // GET and HEAD send no body, even if a form is still set on a shared options object.
  if (options.form && method !== 'GET' && method !== 'HEAD') {
    payload = Buffer.from(encodeForm(options.form));
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  if (payload) {
    headers['Content-Length'] = payload.length;
  } else {
    // There is no body, so leave out the content type a shared headers object may carry.
    delete headers['Content-Type'];
  }

  var transport = (url.protocol === 'http:') ? http : https;
  var reqOptions = {
    method: method,
    hostname: url.hostname,
    port: url.port || undefined,
    path: url.pathname + url.search,
    headers: headers
  };
  if (options.ca) {
    reqOptions.ca = options.ca;
  }

  var req = transport.request(reqOptions, function (res) {
    var chunks = [];
    res.on('data', function (chunk) { chunks.push(chunk); });
    res.on('end', function () {
      finish(null, { statusCode: res.statusCode, headers: res.headers }, Buffer.concat(chunks).toString('utf8'));
    });
    res.on('error', function (err) { finish(err); });
  });

  req.setTimeout(options.timeout || DEFAULT_TIMEOUT_MS, function () {
    req.destroy(new Error('Request to ' + url.hostname + ' timed out'));
  });
  req.on('error', function (err) { finish(err); });

  if (payload) {
    req.write(payload);
  }
  req.end();
}

module.exports = {
  httpRequest: httpRequest
};
