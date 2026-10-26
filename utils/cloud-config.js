// Fill this value with the real WeChat cloud environment ID after creating it
// in Developer Tools. It is an identifier, not a secret.
const CLOUD_ENV_ID = 'cloud1-d1g0dbdxddc70a621'

function getCloudEnvId() {
  return typeof CLOUD_ENV_ID === 'string' ? CLOUD_ENV_ID.trim() : ''
}

module.exports = {
  CLOUD_ENV_ID,
  getCloudEnvId
}
