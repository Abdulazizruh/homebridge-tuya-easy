/** Names that must stay unique to this plugin, so it can never collide with
 * homebridge-tuya, homebridge-tuya-plus, @homebridge-plugins/homebridge-tuya or any other Tuya plugin. */
export const PLUGIN_NAME = 'homebridge-tuya-easy';
export const PLATFORM_NAME = 'TuyaEasy';
/** Folder inside the Homebridge storage path that holds everything this plugin writes. */
export const STORAGE_DIR_NAME = 'tuya-easy';
/** Namespace for accessory UUIDs. Never reuse another plugin's seed. */
export const UUID_NAMESPACE = 'homebridge-tuya-easy:device:';

/**
 * The account link (a code scanned in the Tuya or Smart Life app). These are the public values of
 * Tuya's device-sharing service as published in tuya-device-sharing-sdk and Home Assistant.
 */
export const LINK_HOST = 'apigw.iotbing.com';
export const LINK_CLIENT_ID = 'HA_3y9q4ak7g4ephrvke';
export const LINK_SCHEMA = 'haauthorize';
export const LINK_QR_PREFIX = 'tuyaSmart--qrLogin?token=';

/** Other Tuya plugins whose settings may be read (never written) to bring names, IDs and keys over. */
export const OTHER_LOCAL_PLATFORMS = ['TuyaLan'];
