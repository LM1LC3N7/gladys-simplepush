// -----------------------------------------------------------------------------
// The integration itself. index.js only wires the SDK handlers to it.
//
// Gladys -> Simplepush: the scene action "Send a Simplepush notification"
// (and the test button) posts to the API. One request in flight, at least
// SEND_GAP between two starts, at most QUEUE_MAX waiting, each dropped
// ("nothing sent") when not started within its deadline. A 429 or a 5xx
// pauses every send (60 s doubled up to 1 h, a longer Retry-After honoured up
// to 6 h), the end of the pause kept in /data for a restart. A notification is
// never sent twice by the integration: one that left without a readable
// answer is reported "sent, without confirmation".
//
// The API token: a 401 `authorization_error` on a notification is a refused
// token; scenes then send nothing (never the same token again by
// themselves) until a new token is typed or the test button (which always
// sends) succeeds. The refusal survives a restart as two 8-bit marks
// (src/refusal.js). A 401/403 on GET /v1/user (the account salt) is never a
// refused token.
//
// The end-to-end protection (optional, a password typed): the title and the
// content are sealed before leaving (src/crypto.js), never sent readable when
// the key cannot be prepared. The key is derived once per password and salt
// and kept in memory only; the account salt (sends to your own devices) is
// read once per token, kept in memory only. Neither is ever logged.
//
// Clocks: `monotonic` decides (gap, deadlines, pause, salt retry); the wall
// clock only dates the pause kept in /data. Each decision reads it once.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig, sameConfig, sendBlocker } from './config.js';
import {
  API,
  CONFIG_RETRY_MAX,
  CONFIG_RETRY_MIN,
  DEFAULT_PRIORITY,
  MAX_ANSWER_BYTES,
  NOTIFY_PATH,
  PAUSE_MAX,
  PAUSE_MIN,
  QUEUE_MAX,
  REQUEST_TIMEOUT,
  RETRY_AFTER_MAX,
  SALT_RETRY_MAX,
  SALT_RETRY_MIN,
  SCENE_DEADLINE,
  SEND_GAP,
  TEST_DEADLINE,
  USER_PATH,
} from './constants.js';
import { deriveKey } from './crypto.js';
import { ApiError, apiRequest } from './http.js';
import { T } from './i18n.js';
import { matchesMark, readMark, refusalMark } from './refusal.js';
import { interpretNotify, interpretUser, notificationBody, prepareMessage } from './simplepush.js';
import { createFileStore } from './store.js';

/** A notification that failed: `failure` says why (T.failure), `notSent` if nothing left. */
export class SendFailure extends Error {
  constructor(failure) {
    const text = T.failure(failure);
    super(text.en);
    this.name = 'SendFailure';
    this.failure = failure;
    this.text = text;
    this.notSent = failure.kind !== 'unconfirmed';
  }
}

const notSent = (reason, extra = {}) => new SendFailure({ kind: 'not_sent', reason, ...extra });
const minutesOf = (ms) => Math.max(1, Math.ceil(ms / 60_000));

export class SimplepushApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'simplepush' }),
    store = createFileStore(),
    now = () => Date.now(),
    monotonic = () => performance.now(),
    timers = { setTimeout, clearTimeout },
    request = apiRequest,
    api = API,
    derive = deriveKey,
  }) {
    this.gladys = gladys;
    this.logger = logger;
    this.store = store;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.request = request;
    this.api = api;
    this.derive = derive;

    this.config = normalizeConfig();
    this.configRead = false;
    this.closed = false;
    this.generation = 0;
    this.lastStatus = undefined;
    this.lastError = undefined;

    this.queue = [];
    this.busy = false;
    this.lastStart = undefined;
    this.pumpTimer = undefined;
    this.pauseUntil = undefined;
    this.pauseLevel = 0;
    this.pauseTimer = undefined;
    this.configTimer = undefined;
    this.configDelay = CONFIG_RETRY_MIN;

    /** The refused token: its value (memory only) and its marks (/data). */
    this.refused = false;
    this.refusedToken = undefined;
    this.refusalMark = undefined;
    /** The account salt of a token, and the key of a password + salt: memory only. */
    this.accountSalt = undefined;
    this.saltRetryAt = undefined;
    this.saltLevel = 0;
    this.keyCache = undefined;
    this.keyPending = undefined;

    this.loadState();
  }

  // --- /data -------------------------------------------------------------------

  loadState() {
    const loaded = this.store.load();
    this.storeOk = loaded.ok;
    if (!loaded.ok) {
      this.logger.warn(`State file unreadable (${loaded.code}): kept as is, never overwritten`);
      return;
    }
    const { pauseUntil, pauseLevel, refused } = loaded.data;
    const wall = this.now();
    const mono = this.monotonic();
    if (Number.isInteger(pauseLevel) && pauseLevel >= 0 && pauseLevel <= 20) {
      this.pauseLevel = pauseLevel;
    }
    // A pause further than the longest one possible is not ours: ignored.
    if (Number.isFinite(pauseUntil) && pauseUntil > wall && pauseUntil - wall <= RETRY_AFTER_MAX) {
      this.pauseUntil = mono + (pauseUntil - wall);
      this.armPauseTimer(pauseUntil - wall);
    }
    this.refusalMark = readMark(refused);
  }

  async saveState() {
    if (!this.storeOk) return false;
    const remaining = this.pauseUntil === undefined ? 0 : this.pauseUntil - this.monotonic();
    try {
      await this.store.save({
        pauseUntil: remaining > 0 ? this.now() + remaining : null,
        pauseLevel: this.pauseLevel,
        refused: this.refusalMark ?? null,
      });
      return true;
    } catch (err) {
      this.logger.warn(`State file not written (${String(err?.code ?? 'error').slice(0, 20)})`);
      return false;
    }
  }

  // --- Lifecycle ---------------------------------------------------------------

  /** The `connected` event: read the configuration, retried while it fails. */
  async onConnected() {
    if (this.closed) return;
    this.clearConfigTimer();
    // A (re)connection publishes the status again, even unchanged.
    this.lastStatus = undefined;
    const generation = this.generation;
    let raw;
    try {
      raw = await this.gladys.getConfig();
    } catch (err) {
      if (this.closed || generation !== this.generation) return;
      this.logger.warn(`getConfig failed (${err?.status ?? err?.code ?? 'error'}): retrying`);
      const delay = this.configDelay;
      this.configDelay = Math.min(this.configDelay * 2, CONFIG_RETRY_MAX);
      this.configTimer = this.timers.setTimeout(() => {
        this.configTimer = undefined;
        this.onConnected().catch(() => {});
      }, delay);
      await this.updateStatus();
      return;
    }
    if (this.closed || generation !== this.generation) return;
    await this.start(raw);
  }

  /** A configuration read or saved: applied at once. */
  async start(raw) {
    if (this.closed) return;
    this.clearConfigTimer();
    this.configDelay = CONFIG_RETRY_MIN;
    const previous = this.config;
    const wasRead = this.configRead;
    const next = normalizeConfig(raw);
    this.config = next;
    this.configRead = true;
    this.generation += 1;
    const token = next.token.value;
    if (!wasRead) {
      // First read: the refusal kept in /data applies only to the same token.
      if (this.refusalMark && token !== undefined && matchesMark(this.refusalMark, token)) {
        this.refused = true;
        this.refusedToken = token;
      } else if (this.refusalMark) {
        this.refusalMark = undefined;
        this.saveState();
      }
    } else if (this.refused && token !== this.refusedToken) {
      // Another token: always tried.
      this.liftRefusal();
    }
    if (previous.token.value !== token) {
      // The salt cache is kept by token; a failed read of the previous token
      // does not delay the new one.
      this.saltRetryAt = undefined;
      this.saltLevel = 0;
      // A pause asked by the API for the previous token (never at the first
      // read: a pause kept in /data stays).
      if (wasRead) this.liftPause();
    }
    if (!sameConfig(previous, next)) this.lastError = undefined;
    if (this.keyCache && this.keyCache.password !== next.password.value) this.keyCache = undefined;
    if (this.keyPending && this.keyPending.password !== next.password.value) {
      this.keyPending = undefined;
    }
    await this.updateStatus();
    if (!this.closed && this.config === next) this.prewarm(next);
  }

  stop() {
    if (this.closed) return;
    this.closed = true;
    this.clearConfigTimer();
    if (this.pumpTimer !== undefined) this.timers.clearTimeout(this.pumpTimer);
    if (this.pauseTimer !== undefined) this.timers.clearTimeout(this.pauseTimer);
    this.pumpTimer = undefined;
    this.pauseTimer = undefined;
    for (const job of this.queue.splice(0)) {
      this.timers.clearTimeout(job.timer);
      job.reject(notSent('closed'));
    }
    this.keyCache = undefined;
    this.keyPending = undefined;
    this.accountSalt = undefined;
  }

  clearConfigTimer() {
    if (this.configTimer !== undefined) this.timers.clearTimeout(this.configTimer);
    this.configTimer = undefined;
  }

  // --- Status ------------------------------------------------------------------

  currentStatus() {
    if (!this.configRead) return [false, T.configUnread];
    const blocker = sendBlocker(this.config);
    if (blocker) return [false, T.blocker(blocker)];
    if (this.refused) return [false, T.refused];
    const mono = this.monotonic();
    if (this.isPaused(mono)) return [false, T.paused(minutesOf(this.pauseUntil - mono))];
    if (this.lastError) return [false, T.failure(this.lastError)];
    return [true, T.ready(Boolean(this.config.topic.value), Boolean(this.config.password.value))];
  }

  async updateStatus() {
    if (this.closed) return;
    const [connected, message] = this.currentStatus();
    const key = JSON.stringify([connected, message]);
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    await this.gladys.setConnectionStatus(connected, message).catch((err) => {
      // Not shown: published again at the next change or connection.
      if (this.lastStatus === key) this.lastStatus = undefined;
      this.logger.warn(`setConnectionStatus failed (${err?.status ?? 'error'})`);
    });
  }

  /** updateStatus without waiting (errors already handled there). */
  publishStatus() {
    this.updateStatus().catch(() => {});
  }

  // --- Sending -----------------------------------------------------------------

  isPaused(mono) {
    return this.pauseUntil !== undefined && this.pauseUntil > mono;
  }

  /** What refuses a notification before it is queued (and again before it leaves). */
  refusal(force) {
    if (this.closed) return notSent('closed');
    if (!this.configRead) return notSent('config_unread');
    const blocker = sendBlocker(this.config);
    if (blocker) return new SendFailure({ kind: 'blocked', reason: blocker });
    if (this.refused && !force) return notSent('token_refused');
    const mono = this.monotonic();
    if (this.isPaused(mono)) {
      return new SendFailure({ kind: 'paused', minutes: minutesOf(this.pauseUntil - mono) });
    }
    return undefined;
  }

  /**
   * Queues one notification. Resolves once Simplepush accepted it; rejects a
   * SendFailure (nothing sent, sent without confirmation, refused).
   * `force` (the test button): sent even with a refused token.
   */
  send(fields, deadline, { force = false } = {}) {
    const refused = this.refusal(force);
    if (refused) return Promise.reject(refused);
    const message = prepareMessage(fields, DEFAULT_PRIORITY);
    if (!message.content && !message.title) return Promise.reject(notSent('empty'));
    if (this.queue.length >= QUEUE_MAX) return Promise.reject(notSent('queue_full'));
    return new Promise((resolve, reject) => {
      const job = { message, force, resolve, reject };
      job.timer = this.timers.setTimeout(() => {
        const index = this.queue.indexOf(job);
        if (index === -1) return;
        this.queue.splice(index, 1);
        reject(notSent('deadline'));
      }, deadline);
      this.queue.push(job);
      this.pump();
    });
  }

  pump() {
    if (this.busy || this.closed) return;
    if (this.pumpTimer !== undefined) {
      this.timers.clearTimeout(this.pumpTimer);
      this.pumpTimer = undefined;
    }
    // The pause is checked by deliver(), right before the request.
    while (this.queue.length > 0) {
      const mono = this.monotonic();
      const wait = this.lastStart === undefined ? 0 : this.lastStart + SEND_GAP - mono;
      if (wait > 0) {
        this.pumpTimer = this.timers.setTimeout(
          () => {
            this.pumpTimer = undefined;
            this.pump();
          },
          Math.min(wait, SEND_GAP),
        );
        return;
      }
      const job = this.queue.shift();
      this.timers.clearTimeout(job.timer);
      this.busy = true;
      this.lastStart = mono;
      this.deliver(job)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.busy = false;
          this.pump();
        });
      return;
    }
  }

  /** One notification, right after it left the queue. */
  async deliver({ message, force }) {
    const config = this.config;
    const refused = this.refusal(force);
    if (refused) throw refused;
    let seal;
    if (config.password.value) {
      try {
        seal = await this.sealFor(config);
      } catch (err) {
        // Never sent readable: no key, nothing sent.
        const failure = err?.failure ?? { kind: 'not_sent', reason: 'protection_failed' };
        // A pause is read from `isPaused`, never kept as an error (it would
        // stay on the status after the pause).
        if (failure.reason !== 'config_changed' && failure.kind !== 'paused') {
          this.recordFailure(config, failure);
        }
        throw err instanceof SendFailure ? err : new SendFailure(failure);
      }
    }
    let body;
    try {
      body = await notificationBody({ topic: config.topic.value, ...message }, seal);
    } catch {
      throw notSent('protection_failed');
    }
    // The salt read, the key derivation and the sealing awaited: the
    // configuration may have changed meanwhile (another token, password or
    // topic). Checked once, right before the request.
    if (config !== this.config || this.closed) throw notSent('config_changed');
    let answer;
    try {
      answer = await this.request(this.api, {
        method: 'POST',
        path: NOTIFY_PATH,
        token: config.token.value,
        body,
        timeout: REQUEST_TIMEOUT,
        maxBytes: MAX_ANSWER_BYTES,
      });
    } catch (err) {
      const reason = err instanceof ApiError ? err.code : 'unreachable';
      const failure =
        err?.notSent === false ? { kind: 'unconfirmed', reason } : { kind: 'not_sent', reason };
      this.recordFailure(config, failure);
      throw new SendFailure(failure);
    }
    const meaning = interpretNotify(answer, this.now());
    if (meaning.kind === 'ok') {
      this.recordSuccess(config);
      return;
    }
    let failure;
    if (meaning.kind === 'pause') {
      const ms = this.startPause(meaning.retryAfter);
      failure = { kind: 'pause_started', status: answer.status, minutes: minutesOf(ms) };
    } else if (meaning.kind === 'token_refused') {
      this.setRefused(config);
      failure = { kind: 'token_refused' };
    } else if (meaning.kind === 'unconfirmed') {
      failure = { kind: 'unconfirmed', reason: 'unconfirmed' };
    } else {
      failure = { ...meaning };
    }
    this.recordFailure(config, failure);
    throw new SendFailure(failure);
  }

  /** The key of the configured password: { key, fingerprint }, or a SendFailure (nothing sent). */
  async sealFor(config) {
    const password = config.password.value;
    const salt = config.topic.value || (await this.readSalt(config));
    try {
      return await this.keyFor(password, salt);
    } catch {
      throw notSent('protection_failed');
    }
  }

  /**
   * The key of (password, salt): from the cache, from a derivation already
   * running (the one of `start`), or a new one. Kept by password and salt: a
   * key derived for an older configuration is never used for another.
   */
  keyFor(password, salt) {
    const cached = this.keyCache;
    if (cached && cached.password === password && cached.salt === salt)
      return Promise.resolve(cached);
    const pending = this.keyPending;
    if (pending && pending.password === password && pending.salt === salt) return pending.promise;
    const entry = { password, salt };
    entry.promise = (async () => {
      try {
        const derived = await this.derive(password, salt);
        const key = { password, salt, key: derived.key, fingerprint: derived.fingerprint };
        // Stopped or changed meanwhile: the key serves this send only.
        if (!this.closed && this.keyPending === entry) this.keyCache = key;
        return key;
      } finally {
        if (this.keyPending === entry) this.keyPending = undefined;
      }
    })();
    this.keyPending = entry;
    return entry.promise;
  }

  /**
   * With a topic the salt is known: the key is derived right after the
   * configuration (about 0.25 s here, seconds on a small board), so the delay
   * does not fall in the ack of a scene. Never awaited; an error is retried
   * by the first notification.
   */
  prewarm(config) {
    if (!config.password.value || !config.topic.value || sendBlocker(config)) return;
    this.keyFor(config.password.value, config.topic.value).catch(() => {});
  }

  /** The `passwordSalt` of the account (GET /v1/user), once per token. */
  async readSalt(config) {
    const token = config.token.value;
    if (this.accountSalt?.token === token) return this.accountSalt.salt;
    const mono = this.monotonic();
    if (this.saltRetryAt !== undefined && this.saltRetryAt > mono) throw notSent('salt_wait');
    let answer;
    try {
      answer = await this.request(this.api, {
        method: 'GET',
        path: USER_PATH,
        token,
        timeout: REQUEST_TIMEOUT,
        maxBytes: MAX_ANSWER_BYTES,
      });
    } catch (err) {
      this.saltFailed();
      throw notSent('salt_unread', { cause: err instanceof ApiError ? err.code : 'unreachable' });
    }
    const meaning = interpretUser(answer, this.now());
    if (meaning.kind === 'salt') {
      this.accountSalt = { token, salt: meaning.salt };
      this.saltRetryAt = undefined;
      this.saltLevel = 0;
      return meaning.salt;
    }
    if (meaning.kind === 'pause') {
      const ms = this.startPause(meaning.retryAfter);
      this.publishStatus();
      throw new SendFailure({ kind: 'paused', minutes: minutesOf(ms) });
    }
    // 401/403 or an unreadable answer: never a refused token (a secondary
    // route), the read spaced out (doubled up to 1 h).
    this.saltFailed();
    throw notSent('salt_unread', { status: meaning.status });
  }

  saltFailed() {
    this.saltLevel = Math.min(this.saltLevel + 1, 20);
    const ms = Math.min(SALT_RETRY_MIN * 2 ** (this.saltLevel - 1), SALT_RETRY_MAX);
    this.saltRetryAt = this.monotonic() + ms;
  }

  /**
   * The outcome of a notification: kept for the status, which is published
   * (and /data written) WITHOUT waiting: neither may hold the queue nor the
   * ack of the scene action.
   */
  recordFailure(config, failure) {
    if (config !== this.config) return;
    this.lastError = failure;
    this.logger.warn(
      `Notification not confirmed: ${failure.kind} ${failure.reason ?? failure.status ?? ''}`.trim(),
    );
    this.publishStatus();
  }

  recordSuccess(config) {
    let save = false;
    if (this.pauseLevel !== 0) {
      this.pauseLevel = 0;
      save = true;
    }
    if (config === this.config && this.refused) {
      // The test button sent with the token kept as refused: it works again.
      this.refused = false;
      this.refusedToken = undefined;
      this.refusalMark = undefined;
      save = true;
    }
    if (save) this.saveState();
    if (config !== this.config) return;
    this.lastError = undefined;
    this.publishStatus();
  }

  setRefused(config) {
    if (config !== this.config) return;
    this.refused = true;
    this.refusedToken = config.token.value;
    this.refusalMark = refusalMark(config.token.value);
    this.logger.warn('API token refused by Simplepush: no notification until a new token');
    // Kept for a restart, never awaited.
    this.saveState();
  }

  liftRefusal() {
    this.refused = false;
    this.refusedToken = undefined;
    if (this.refusalMark) {
      this.refusalMark = undefined;
      this.saveState();
    }
  }

  /** A new token: the pause of the previous one no longer applies. */
  liftPause() {
    if (this.pauseUntil === undefined && this.pauseLevel === 0) return;
    this.pauseUntil = undefined;
    this.pauseLevel = 0;
    if (this.pauseTimer !== undefined) this.timers.clearTimeout(this.pauseTimer);
    this.pauseTimer = undefined;
    this.saveState();
  }

  /** A 429/5xx: every send paused, kept in /data. Returns the length (ms). */
  startPause(retryAfter) {
    this.pauseLevel = Math.min(this.pauseLevel + 1, 20);
    const doubled = Math.min(PAUSE_MIN * 2 ** (this.pauseLevel - 1), PAUSE_MAX);
    const ms = Math.min(Math.max(doubled, retryAfter ?? 0), RETRY_AFTER_MAX);
    this.pauseUntil = this.monotonic() + ms;
    this.armPauseTimer(ms);
    // Kept for a restart, never awaited: a slow /data never holds the queue.
    this.saveState();
    return ms;
  }

  /** Only to refresh the status when the pause ends (a finite delay). */
  armPauseTimer(ms) {
    if (this.closed) return;
    if (this.pauseTimer !== undefined) this.timers.clearTimeout(this.pauseTimer);
    this.pauseTimer = this.timers.setTimeout(() => {
      this.pauseTimer = undefined;
      // Sending is possible again: the 5xx that started the pause is over.
      if (this.lastError?.kind === 'pause_started') this.lastError = undefined;
      this.publishStatus();
    }, ms);
  }

  // --- Scene action and button -------------------------------------------------

  async sceneSend(fields = {}) {
    try {
      await this.send(
        { title: fields.title, content: fields.message, priority: fields.priority },
        SCENE_DEADLINE,
      );
    } catch (err) {
      // The scene log shows the reason; the scene goes on.
      throw new Error(err instanceof SendFailure ? err.message : 'Nothing sent', { cause: err });
    }
    return undefined;
  }

  async testNotification(fields = {}) {
    const content =
      typeof fields.message === 'string' && fields.message.trim() ? fields.message : T.testContent;
    let result;
    try {
      await this.send({ title: T.testTitle, content, priority: 3 }, TEST_DEADLINE, {
        force: true,
      });
      result = T.testSent;
    } catch (err) {
      result =
        err instanceof SendFailure
          ? err.text
          : T.failure({ kind: 'not_sent', reason: 'unreachable' });
    }
    this.publishStatus();
    return result;
  }
}
