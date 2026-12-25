/**
 * Extracts the explicit MongoDB database name from a connection URI
 * without ever exposing credentials or the connection string.
 */
export function extractDbName(uri) {
  if (!uri || typeof uri !== 'string') return '';
  try {
    const parsed = new URL(uri.trim());
    return parsed.pathname.replace(/^\/+/, '').trim();
  } catch {
    return '';
  }
}

/**
 * Resolves the safe live test database URI.
 * - ONLY uses TEST_MONGO_URI (never falls back to MONGO_URI).
 * - Requires an explicit database name in TEST_MONGO_URI.
 * - Refuses to run if TEST_MONGO_URI matches MONGO_URI's database name.
 */
export function resolveSafeTestMongoUri() {
  const testUri = (process.env.TEST_MONGO_URI || '').trim();
  const prodUri = (process.env.MONGO_URI || '').trim();

  if (!testUri) {
    return {
      uri: '',
      skipReason: 'TEST_MONGO_URI is not set (refusing to use MONGO_URI)',
    };
  }

  if (/<[^>]+>/.test(testUri)) {
    return {
      uri: '',
      skipReason: 'TEST_MONGO_URI still contains placeholder text',
    };
  }

  const testDbName = extractDbName(testUri);
  if (!testDbName) {
    return {
      uri: '',
      skipReason:
        'TEST_MONGO_URI must specify an explicit database name (e.g. /krikbuzz_live_test)',
    };
  }

  if (prodUri) {
    const prodDbName = extractDbName(prodUri);
    if (testUri === prodUri || (prodDbName && prodDbName === testDbName)) {
      return {
        uri: '',
        skipReason:
          'TEST_MONGO_URI must point to a separate database from MONGO_URI',
      };
    }
  }

  return { uri: testUri, skipReason: false, dbName: testDbName };
}
