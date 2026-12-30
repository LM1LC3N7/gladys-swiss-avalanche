// -----------------------------------------------------------------------------
// The Gladys devices. Pure.
//
// One device per warning region followed. External ids (forever):
//   <prefix>region:CH-1234                     the device
//   <device>:level|level_name|bulletin         its features
// The level is a number, 1 to 5, or -1 when unknown (never 0, that a reader
// could take for "no danger"). It has the UNKNOWN category of Gladys: the RISK
// one would paint -1 as a low risk.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as C,
  DEVICE_FEATURE_TYPES as T,
} from '@gladysassistant/integration-sdk';
import { UNKNOWN_LEVEL } from './constants.js';
import { deviceName, textsOf } from './i18n.js';

export const ids = {
  device: (gladys, region) => gladys.externalId(`region:${region}`),
  feature: (deviceId, key) => `${deviceId}:${key}`,
};

export const FEATURES = { LEVEL: 'level', NAME: 'level_name', BULLETIN: 'bulletin' };

/** The region of a device external id, or undefined (not one of ours). */
export const regionOf = (externalId) => /:region:(CH-\d{1,6})$/.exec(String(externalId ?? ''))?.[1];

const text = (deviceId, key, name) => ({
  name,
  external_id: ids.feature(deviceId, key),
  category: C.TEXT,
  type: T.TEXT.TEXT,
  read_only: true,
  has_feedback: false,
  keep_history: false,
  min: 0,
  max: 0,
});

export function buildDevice(gladys, { id, name, twin = false }, language) {
  const deviceId = ids.device(gladys, id);
  const t = textsOf(language);
  return {
    name: deviceName(language, { id, name }, twin),
    external_id: deviceId,
    features: [
      {
        name: t.level,
        external_id: ids.feature(deviceId, FEATURES.LEVEL),
        category: C.UNKNOWN,
        type: T.UNKNOWN.UNKNOWN,
        read_only: true,
        has_feedback: false,
        keep_history: true,
        min: UNKNOWN_LEVEL,
        max: 5,
      },
      text(deviceId, FEATURES.NAME, t.levelName),
      text(deviceId, FEATURES.BULLETIN, t.bulletin),
    ],
  };
}
