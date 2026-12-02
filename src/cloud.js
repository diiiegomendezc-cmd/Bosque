/* Capa de nube: inicio de sesión con Google (Firebase Auth) y base de datos privada (Firestore).
   Ruta de tus datos: users/<tu uid>/meta/{forest,prefs} y users/<tu uid>/meta/forest/trees/<árbol>.
   Las reglas (firestore.rules) solo dejan leer y escribir esa ruta a la cuenta dueña. */
import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithCredential, signOut, browserLocalPersistence, setPersistence } from 'firebase/auth';
import { initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager, doc, collection, setDoc, deleteDoc, onSnapshot, terminate, clearIndexedDbPersistence, query, where } from 'firebase/firestore';

let app = null, auth = null, db = null;

export function init(config, emulator){
  app = initializeApp(config);
  auth = getAuth(app);
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (emulator) { connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true }); connectFirestoreEmulator(db, 'localhost', 8080); }
  setPersistence(auth, browserLocalPersistence).catch(() => {});
  getRedirectResult(auth).catch(() => {});
}

export const onUser = (cb) => onAuthStateChanged(auth, cb);

export async function signIn(){
  const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' });
  try { await signInWithPopup(auth, provider); }
  catch (e) {
    if (e && ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return signInWithRedirect(auth, provider);
    throw e;
  }
}

/* Cierra sesión y borra la copia local de la base de datos de este dispositivo */
export async function signOutAndWipe(){
  try { await signOut(auth); } catch (e) {}
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch (e) {}
}

const snapMeta = (s) => ({ fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites });
function wrapDoc(ref){
  return {
    set: (body) => setDoc(ref, body),
    delete: () => deleteDoc(ref),
    onSnapshot: (next, err) => onSnapshot(ref, { includeMetadataChanges: true }, (s) => next({ exists: s.exists(), data: () => s.data(), metadata: snapMeta(s) }), err),
    collection: (name) => wrapCol(collection(ref, name))
  };
}
function wrapQuery(q){
  return { onSnapshot: (next, err) => onSnapshot(q, { includeMetadataChanges: true }, (s) => next({ docs: s.docs.map(d => ({ id: d.id, data: () => d.data() })), metadata: snapMeta(s) }), err) };
}
function wrapCol(ref){
  return {
    where: (f, op, v) => wrapQuery(query(ref, where(f, op, v))),
    doc: (id) => wrapDoc(doc(ref, id)),
    onSnapshot: (next, err) => onSnapshot(ref, { includeMetadataChanges: true }, (s) => next({ docs: s.docs.map(d => ({ id: d.id, data: () => d.data() })), metadata: snapMeta(s) }), err)
  };
}
export const userSpace = (uid) => ({ doc: (id) => wrapDoc(doc(db, 'users', uid, 'meta', id)) });

/* Solo para pruebas locales con el emulador de Firebase (nunca se usa en la web publicada) */
export const emuSignIn = (email) => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: 'sub-' + email.replace(/[^a-z0-9]/gi, ''), email, email_verified: true, name: email.split('@')[0] })));
