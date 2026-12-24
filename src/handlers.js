// -----------------------------------------------------------------------------
// The SDK handlers, wired to the app. Shared by index.js and the end-to-end
// tests, so the tests run the exact wiring of the container.
// -----------------------------------------------------------------------------

import { ACTIONS, SCENE_ACTIONS, WIDGETS } from './constants.js';

export function registerHandlers(gladys, app, logger) {
  // Discovery: one device per region typed in the configuration.
  gladys.onScanRequest(() => app.scan());
  gladys.onDeviceCreated((device) => app.deviceChanged(device));
  gladys.onDeviceUpdated((device) => app.deviceChanged(device));
  gladys.onDeviceDeleted((device) => app.deviceDeleted(device));

  gladys.onSceneAction(SCENE_ACTIONS.BULLETIN, (fields) => app.getBulletin(fields));
  gladys.onWidgetGet(WIDGETS.BULLETIN, (request) => app.getWidget(request));

  // Configuration screen buttons.
  gladys.onAction(ACTIONS.TEST, () => app.testConnection());
  gladys.onAction(ACTIONS.SEARCH, (fields) => app.searchRegion(fields));

  gladys.onConfigUpdated((config) => app.configUpdated(config));

  // The first connection starts, a reconnection sends again. getConfig() is
  // read by the app (tried again without end when it fails).
  gladys.on('connected', () => app.connected().catch((err) => logger?.error('Start failed', err)));
}
