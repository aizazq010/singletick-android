// Pure WA Web version validation. Does not contact WhatsApp and does not handle identities.
export function validatedWebVersion(response) {
  if (!response || !Array.isArray(response.version) || response.version.length !== 3 ||
      !response.version.every(n => Number.isSafeInteger(n) && n >= 0 && n < 2147483648) ||
      response.version[0] !== 2 || response.version[1] < 3000) {
    throw new TypeError('InvalidWebVersion')
  }
  return response.version
}
export function readableWebVersion(version) {
  const values = validatedWebVersion({version})
  return values.join('.')
}
