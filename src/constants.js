// -----------------------------------------------------------------------------
// Constants of the Simplepush integration. Manifest keys are forever: they are
// stored in the users' scenes.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

/** The version of package.json (bumped by the Release workflow, shipped in the image). */
export const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;
export const USER_AGENT = `gladys-simplepush/${VERSION} (+https://github.com/LM1LC3N7/gladys-simplepush)`;

export const ACTIONS = { TEST: 'test_notification' };
export const SCENE_ACTIONS = { SEND: 'send_notification' };

/** The API of Simplepush (developer.simplepu.sh, read 2026-12-02). */
export const API = { host: 'api.simplepu.sh', port: 443 };
export const NOTIFY_PATH = '/v1/notifications/json';
export const USER_PATH = '/v1/user';

/** Longest title and content sent (characters): longer ones are cut, with an ellipsis. */
export const MAX_TITLE = 200;
export const MAX_CONTENT = 2000;
/** Longest topic name accepted in the configuration. */
export const MAX_TOPIC = 100;
/** Longest password accepted (characters). */
export const MAX_PASSWORD = 256;
/** Longest account salt accepted from the API. */
export const MAX_SALT = 256;
export const PRIORITIES = ['1', '2', '3', '4', '5'];
export const DEFAULT_PRIORITY = '3';

/** One request to the API: the whole exchange, and the answer size. */
export const REQUEST_TIMEOUT = 10_000;
export const MAX_ANSWER_BYTES = 16 * 1024;

/** The send queue: one request in flight, at least this gap between two starts. */
export const SEND_GAP = 1000;
/** At most this many notifications waiting; more are refused (nothing sent). */
export const QUEUE_MAX = 10;
/** A notification not started within this delay is dropped (nothing sent). */
// Waiting + the salt read + the key derivation + the request stay under the
// timeout_seconds of the scene action and of the button (45 s): Gladys never
// gives up on a notification that may still leave.
export const SCENE_DEADLINE = 15_000;
export const TEST_DEADLINE = 15_000;
/** Kept free in timeout_seconds for the key derivation and the ack. */
export const ACK_MARGIN = 8000;

/** The pause after a 429 or a 5xx of the API: doubled up to the maximum. */
export const PAUSE_MIN = 60_000;
export const PAUSE_MAX = 60 * 60_000;
/** A Retry-After above this is capped. */
export const RETRY_AFTER_MAX = 6 * 60 * 60_000;

/** The account salt that could not be read (401/403, bad answer): no new read before this, doubled. */
export const SALT_RETRY_MIN = 60_000;
export const SALT_RETRY_MAX = 60 * 60_000;

/** getConfig() that fails: retried, doubled up to the maximum. */
export const CONFIG_RETRY_MIN = 5000;
export const CONFIG_RETRY_MAX = 5 * 60_000;

export const DEFAULT_STATE_FILE = '/data/simplepush-state.json';
