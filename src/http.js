// -----------------------------------------------------------------------------
// The only network access of the integration: one HTTPS request to the API of
// Simplepush (api.simplepu.sh), on node:https with the certificate checked by
// Node against the system authorities (never `rejectUnauthorized: false`).
// A deadline for the whole exchange, a size cap on the answer (checked chunk
// by chunk), no redirect followed, no connection reused (`agent: false`).
//
// `notSent`: true when the request cannot have reached the API (no TLS session
// yet: DNS, refused connection, certificate). Once the TLS session is up the
// body may have left, and a failure is "sent, without confirmation".
//
// Resolves { status, headers, body } for any status; rejects an ApiError whose
// message never holds a header, the token nor the body.
// -----------------------------------------------------------------------------

import https from 'node:https';
import { USER_AGENT } from './constants.js';

export const CODES = {
  CERTIFICATE: 'certificate',
  BAD_ANSWER: 'bad_answer',
  UNREACHABLE: 'unreachable',
  TIMEOUT: 'timeout',
  TOO_LARGE: 'too_large',
};

export class ApiError extends Error {
  constructor(code, message, { notSent = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.notSent = notSent;
  }
}

const CERT_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

function transportError(err, sent) {
  const code = String(err?.code ?? '');
  if (CERT_CODES.has(code)) {
    return new ApiError(CODES.CERTIFICATE, `Certificate refused (${code})`, { notSent: !sent });
  }
  if (code.startsWith('HPE_') || code === 'EPROTO' || code.startsWith('ERR_SSL')) {
    return new ApiError(CODES.BAD_ANSWER, `Not the expected protocol (${code})`, {
      notSent: !sent,
    });
  }
  return new ApiError(
    CODES.UNREACHABLE,
    /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'Connection failed',
    { notSent: !sent },
  );
}

/**
 * @param {{ host: string, port: number, servername?: string, ca?: string }} target
 *   the API (tests: a local server and its certificate as the only authority)
 * @param {object} options
 * @param {'GET'|'POST'} options.method
 * @param {string} options.path
 * @param {string} options.token the API token (header only)
 * @param {Buffer} [options.body] JSON
 * @param {number} options.timeout ms for the whole exchange
 * @param {number} options.maxBytes answer size cap
 */
export function apiRequest(
  { host, port, servername, ca },
  { method, path, token, body, timeout, maxBytes },
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let sent = false;
    let req = null;

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        req?.destroy();
        reject(error);
      } else {
        resolve(value);
      }
    };
    const timer = setTimeout(
      () =>
        finish(
          new ApiError(CODES.TIMEOUT, `No answer within ${Math.round(timeout / 1000)} s`, {
            notSent: !sent,
          }),
        ),
      timeout,
    );

    try {
      const headers = {
        accept: 'application/json',
        'user-agent': USER_AGENT,
        'api-token': token,
      };
      if (body) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = String(body.length);
      }
      req = https.request(
        {
          method,
          host,
          port,
          path,
          agent: false,
          headers,
          servername: servername ?? host,
          ...(ca ? { ca } : {}),
        },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > maxBytes) {
              finish(new ApiError(CODES.TOO_LARGE, `Answer above ${maxBytes} bytes`));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () =>
            finish(null, {
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
          res.on('error', (err) => finish(transportError(err, sent)));
        },
      );
      // The body leaves only once the TLS session (certificate checked) is up.
      req.on('socket', (socket) => socket.once('secureConnect', () => (sent = true)));
      req.on('error', (err) => finish(transportError(err, sent)));
      req.end(body);
    } catch (err) {
      // https.request throws synchronously on a value it refuses: a failure, never a crash.
      finish(transportError(err, false));
    }
  });
}
