import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, onAuthStateChanged, signOut as fbSignOut, browserLocalPersistence, setPersistence } from 'firebase/auth';
import { firebaseConfig, ADMIN_EMAIL } from './config.js';

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export { ADMIN_EMAIL };

/** Opens Google's account chooser; falls back to a full-page redirect if pop-ups are blocked. */
export async function signInWithGoogle() {
  await setPersistence(auth, browserLocalPersistence);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    return await signInWithPopup(auth, provider);
  } catch (e) {
    if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-environment')) {
      return signInWithRedirect(auth, provider);
    }
    throw e;
  }
}
export const onUser = cb => onAuthStateChanged(auth, cb);
export const signOut = () => fbSignOut(auth);
