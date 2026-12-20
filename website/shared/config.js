// G-Rescue's own Firebase project. These keys are public identifiers, not secrets;
// access is controlled by the Firestore rules (website/firestore.rules).
const host = typeof location !== 'undefined' ? location.hostname : '';
export const firebaseConfig = {
  apiKey: 'AIzaSyDrtrNRroEO47KzjzQY0ne5RzJ9cLonlX0',
  // Sign in on the site's own address so browsers that block third-party storage still work.
  authDomain: /^g-rescue(-admin)?\.web\.app$/.test(host) ? host : 'g-rescue.firebaseapp.com',
  projectId: 'g-rescue',
  storageBucket: 'g-rescue.firebasestorage.app',
  messagingSenderId: '327187871188',
  appId: '1:327187871188:web:5bca6215ea4c892cb1d241',
};
export const ADMIN_EMAIL = 'greylightcompany53@gmail.com';
