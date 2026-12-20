export * from './auth.js';
import { app } from './auth.js';
import { getFirestore, collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
export const db = getFirestore(app);

export async function loadUsers() {
  const snap = await getDocs(collection(db, 'grescue_users'));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
export async function loadEvents(max = 5000) {
  const snap = await getDocs(query(collection(db, 'grescue_events'), orderBy('at', 'desc'), limit(max)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
