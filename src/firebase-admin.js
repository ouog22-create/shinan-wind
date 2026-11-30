import {initializeApp,deleteApp} from 'firebase/app';
import {getAuth,initializeAuth,inMemoryPersistence,onAuthStateChanged,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence,createUserWithEmailAndPassword,sendPasswordResetEmail} from 'firebase/auth';
import {getStorage,ref,uploadBytes,getDownloadURL,deleteObject} from 'firebase/storage';
import {app} from './firebase.js';
import {firebaseConfig} from '../assets/js/firebase-config.js';
export const auth=getAuth(app),storage=getStorage(app);
// 임시 앱으로 생성(현재 세션 유지)
export async function createAuthUser(email,password){const temp=initializeApp(firebaseConfig,'admin-create-'+Date.now());try{const tempAuth=initializeAuth(temp,{persistence:inMemoryPersistence});const {user}=await createUserWithEmailAndPassword(tempAuth,email,password);await signOut(tempAuth);return user.uid;}finally{await deleteApp(temp);}}
export {onAuthStateChanged,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence,sendPasswordResetEmail,ref,uploadBytes,getDownloadURL,deleteObject};
