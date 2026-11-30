import {initializeApp} from 'firebase/app';
import {getFirestore,collection,query,where,limit,getDocs,getDoc,doc,setDoc,addDoc,deleteDoc,Timestamp,orderBy,startAfter} from 'firebase/firestore/lite';
import {firebaseConfig} from '../assets/js/firebase-config.js';
export const app=initializeApp(firebaseConfig),db=getFirestore(app);
export {collection,query,where,limit,getDocs,getDoc,doc,setDoc,addDoc,deleteDoc,Timestamp,orderBy,startAfter};
