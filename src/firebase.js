import {initializeApp,deleteApp} from 'firebase/app';
import {getFirestore,collection,query,where,limit,getDocs,getDoc,doc,setDoc,addDoc,deleteDoc,Timestamp,orderBy,startAfter} from 'firebase/firestore';
import {getAuth,initializeAuth,inMemoryPersistence,onAuthStateChanged,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence,createUserWithEmailAndPassword,sendPasswordResetEmail} from 'firebase/auth';
import {getStorage,ref,uploadBytes,getDownloadURL,deleteObject} from 'firebase/storage';
import {firebaseConfig} from '../assets/js/firebase-config.js';
const app=initializeApp(firebaseConfig);export const db=getFirestore(app),auth=getAuth(app),storage=getStorage(app);
// 새 관리자 계정은 별도 앱 인스턴스에서 만들어 현재 로그인한 마스터의 세션이 바뀌지 않게 한다.
export async function createAuthUser(email,password){const temp=initializeApp(firebaseConfig,'admin-create-'+Date.now());try{const tempAuth=initializeAuth(temp,{persistence:inMemoryPersistence});const {user}=await createUserWithEmailAndPassword(tempAuth,email,password);await signOut(tempAuth);return user.uid;}finally{await deleteApp(temp);}}
export {collection,query,where,limit,getDocs,getDoc,doc,setDoc,addDoc,deleteDoc,Timestamp,orderBy,startAfter,onAuthStateChanged,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence,sendPasswordResetEmail,ref,uploadBytes,getDownloadURL,deleteObject};
