import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import { Database, getDatabase } from 'firebase/database';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || '',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || '',
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || '',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || '',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() || '',
  messagingSenderId:
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || '',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.databaseURL &&
    firebaseConfig.databaseURL.startsWith('https://')
);

export const firebaseProjectId =
  firebaseConfig.projectId || 'school-bus-tracking-ac347';

export const firebaseDatabaseUrl = firebaseConfig.databaseURL.replace(/\/+$/, '');

/**
 * Loại bỏ đệ quy mọi thuộc tính có giá trị `undefined` trước khi ghi lên Firebase RTDB.
 * Firebase RTDB `set()` / `update()` sẽ NÉM LỖI và từ chối ghi nếu object chứa bất kỳ key `undefined` nào!
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val !== undefined) {
      clean[key] = stripUndefinedDeep(val);
    }
  }
  return clean as T;
}

let cachedApp: FirebaseApp | null = null;
let cachedDb: Database | null = null;

export function getFirebaseDatabase(): Database | null {
  if (!isFirebaseConfigured) return null;
  try {
    if (!cachedApp) {
      cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    }
    if (!cachedDb) {
      cachedDb = getDatabase(cachedApp, firebaseConfig.databaseURL);
    }
    return cachedDb;
  } catch {
    return null;
  }
}
