// -----------------------------------------------------------------------------
// Every text the user reads (status, button, scene errors), in English and
// French. Never the token, the password, the topic (the salt of its key), the
// account salt nor the text of a notification.
// -----------------------------------------------------------------------------

const join = (...parts) => ({
  en: parts.map((p) => p.en).join(' '),
  fr: parts.map((p) => p.fr).join(' '),
});

const BLOCKERS = {
  token_missing: {
    en: 'Paste your Simplepush API token in the configuration.',
    fr: 'Collez votre jeton d’API Simplepush dans la configuration.',
  },
  token_invalid: {
    en: 'The API token cannot be read (8 to 512 printable characters, no space): copy it again from Simplepush.',
    fr: 'Le jeton d’API est illisible (8 à 512 caractères imprimables, sans espace) : copiez-le de nouveau depuis Simplepush.',
  },
  topic_invalid: {
    en: 'The topic cannot be read (at most 100 characters, no control character).',
    fr: 'Le topic est illisible (100 caractères au plus, sans caractère de contrôle).',
  },
  password_invalid: {
    en: 'The password of the end-to-end protection cannot be read (at most 256 characters, no control character, not only blanks).',
    fr: 'Le mot de passe de la protection de bout en bout est illisible (256 caractères au plus, sans caractère de contrôle, pas seulement des blancs).',
  },
};

/** Why a notification failed: nothing sent, or sent without confirmation. */
const REASONS = {
  closed: { en: 'the integration is stopping', fr: 'l’intégration s’arrête' },
  config_unread: {
    en: 'the configuration is not read yet',
    fr: 'la configuration n’est pas encore lue',
  },
  config_changed: { en: 'the configuration changed', fr: 'la configuration a changé' },
  empty: { en: 'the message is empty', fr: 'le message est vide' },
  queue_full: {
    en: 'too many notifications are waiting',
    fr: 'trop de notifications sont en attente',
  },
  deadline: {
    en: 'the notification waited too long in the queue',
    fr: 'la notification a trop attendu dans la file d’envoi',
  },
  token_refused: {
    en: 'Simplepush refused the API token; type a new one, or press "Send a test notification" once it works again',
    fr: 'Simplepush a refusé le jeton d’API ; saisissez-en un nouveau, ou appuyez sur « Envoyer une notification de test » quand il remarche',
  },
  salt_unread: {
    en: 'the account settings needed by the end-to-end protection could not be read (nothing goes out unprotected)',
    fr: 'les réglages du compte nécessaires à la protection de bout en bout n’ont pas pu être lus (rien ne part sans protection)',
  },
  salt_wait: {
    en: 'the account settings needed by the end-to-end protection could not be read recently, new try later (nothing goes out unprotected)',
    fr: 'les réglages du compte nécessaires à la protection de bout en bout n’ont pas pu être lus récemment, nouvel essai plus tard (rien ne part sans protection)',
  },
  protection_failed: {
    en: 'the end-to-end protection could not be prepared (nothing goes out unprotected)',
    fr: 'la protection de bout en bout n’a pas pu être préparée (rien ne part sans protection)',
  },
  certificate: {
    en: 'the certificate of api.simplepu.sh was refused',
    fr: 'le certificat de api.simplepu.sh a été refusé',
  },
  bad_answer: {
    en: 'api.simplepu.sh did not answer in HTTPS',
    fr: 'api.simplepu.sh n’a pas répondu en HTTPS',
  },
  unreachable: { en: 'api.simplepu.sh cannot be reached', fr: 'api.simplepu.sh est injoignable' },
  timeout: {
    en: 'api.simplepu.sh did not answer in time',
    fr: 'api.simplepu.sh n’a pas répondu à temps',
  },
  too_large: {
    en: 'the answer of api.simplepu.sh is too large',
    fr: 'la réponse de api.simplepu.sh est trop grande',
  },
  unconfirmed: {
    en: 'the answer of api.simplepu.sh cannot be read',
    fr: 'la réponse de api.simplepu.sh est illisible',
  },
};

const TARGETS = {
  self: { en: 'to your own devices,', fr: 'vers vos propres appareils,' },
  topic: { en: 'to the topic of the configuration,', fr: 'vers le topic de la configuration,' },
};
const PROTECTION = {
  on: { en: 'with end-to-end protection.', fr: 'avec protection de bout en bout.' },
  off: {
    en: 'without end-to-end protection (no password).',
    fr: 'sans protection de bout en bout (aucun mot de passe).',
  },
};

export const T = {
  blocker: (code) => BLOCKERS[code] ?? BLOCKERS.token_invalid,
  reason: (code) => REASONS[code] ?? REASONS.unreachable,
  configUnread: {
    en: 'The configuration could not be read from Gladys yet: retrying.',
    fr: 'La configuration n’a pas encore pu être lue depuis Gladys : nouvel essai.',
  },
  ready: (topic, protectedSend) =>
    join(
      { en: 'Ready to send to Simplepush,', fr: 'Prêt à envoyer vers Simplepush,' },
      topic ? TARGETS.topic : TARGETS.self,
      protectedSend ? PROTECTION.on : PROTECTION.off,
    ),
  refused: {
    en: 'Simplepush refused the API token (HTTP 401): no notification is sent until you type a new token, or until "Send a test notification" succeeds.',
    fr: 'Simplepush a refusé le jeton d’API (HTTP 401) : aucune notification n’est envoyée tant que vous n’avez pas saisi un nouveau jeton, ou que « Envoyer une notification de test » n’a pas réussi.',
  },
  paused: (minutes) => ({
    en: `Simplepush asked to slow down (HTTP 429 or 5xx): no notification sent for ${minutes} min.`,
    fr: `Simplepush a demandé de ralentir (HTTP 429 ou 5xx) : aucune notification envoyée pendant ${minutes} min.`,
  }),
  /** The outcome of one failed notification. */
  failure: (f) => {
    if (f.kind === 'blocked') {
      return join(
        { en: 'Nothing sent:', fr: 'Rien envoyé :' },
        BLOCKERS[f.reason] ?? BLOCKERS.token_invalid,
      );
    }
    if (f.kind === 'paused') {
      return {
        en: `Nothing sent: Simplepush asked to slow down, sending resumes in ${f.minutes} min.`,
        fr: `Rien envoyé : Simplepush a demandé de ralentir, l’envoi reprend dans ${f.minutes} min.`,
      };
    }
    if (f.kind === 'pause_started') {
      return {
        en: `Simplepush answered HTTP ${f.status}: notification not sent, sending paused for ${f.minutes} min.`,
        fr: `Simplepush a répondu HTTP ${f.status} : notification non envoyée, envoi suspendu pendant ${f.minutes} min.`,
      };
    }
    if (f.kind === 'token_refused') {
      return {
        en: 'Simplepush refused the API token (HTTP 401): check it in the app, then type it again.',
        fr: 'Simplepush a refusé le jeton d’API (HTTP 401) : vérifiez-le dans l’application, puis saisissez-le de nouveau.',
      };
    }
    if (f.kind === 'refused') {
      const code = f.code ? ` (${f.code})` : '';
      if (f.code === 'write_protection_token_required') {
        return {
          en: 'Simplepush refused the notification: the topic is write-protected, which this integration does not support.',
          fr: 'Simplepush a refusé la notification : le topic est protégé en écriture, ce que cette intégration ne gère pas.',
        };
      }
      if (f.code === 'not_topic_holder') {
        return {
          en: 'Simplepush refused the notification: this account does not hold the topic (check its name).',
          fr: 'Simplepush a refusé la notification : ce compte ne détient pas le topic (vérifiez son nom).',
        };
      }
      return {
        en: `Simplepush refused the notification (HTTP ${f.status}${code}).`,
        fr: `Simplepush a refusé la notification (HTTP ${f.status}${code}).`,
      };
    }
    if (f.kind === 'redirect') {
      return {
        en: `Nothing sent: api.simplepu.sh answered a redirection (HTTP ${f.status}), never followed.`,
        fr: `Rien envoyé : api.simplepu.sh a répondu une redirection (HTTP ${f.status}), jamais suivie.`,
      };
    }
    const reason = REASONS[f.reason] ?? REASONS.unreachable;
    if (f.kind === 'unconfirmed') {
      return {
        en: `Notification sent, without confirmation: ${reason.en}. Check your phone before sending it again.`,
        fr: `Notification envoyée, sans confirmation : ${reason.fr}. Vérifiez votre téléphone avant de la renvoyer.`,
      };
    }
    const status = f.status ? ` (HTTP ${f.status})` : '';
    return {
      en: `Nothing sent: ${reason.en}${status}.`,
      fr: `Rien envoyé : ${reason.fr}${status}.`,
    };
  },
  testSent: {
    en: 'Test notification accepted by Simplepush: check your phone.',
    fr: 'Notification de test acceptée par Simplepush : regardez votre téléphone.',
  },
  testTitle: 'Gladys',
  testContent: 'Test notification / notification de test',
  join,
};
