// -----------------------------------------------------------------------------
// The SDK handlers, wired to the SimplepushApp (index.js calls it before
// connect(); the tests call it on the SDK's fake Gladys).
// -----------------------------------------------------------------------------

import { ACTIONS, SCENE_ACTIONS } from './constants.js';

export function registerHandlers(gladys, app, logger) {
  // Gladys -> Simplepush: the scene action.
  gladys.onSceneAction(SCENE_ACTIONS.SEND, (fields) => app.sceneSend(fields));
  // The button of the Configuration screen.
  gladys.onAction(ACTIONS.TEST, (fields) => app.testNotification(fields));
  // The configuration saved by the user.
  gladys.onConfigUpdated((config) => app.start(config));
  gladys.on('connected', () =>
    app.onConnected().catch((err) => logger.error(`Start failed (${err?.name ?? 'error'})`)),
  );
  gladys.handleShutdown(() => app.stop());
}
