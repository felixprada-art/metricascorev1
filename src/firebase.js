// Import the functions you need from the SDKs you need
import { initializeApp, getApps, getApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyDpIobSilYVvlVYvZ4bG9yyIlY_xpCjy8M",
  authDomain: "metricasv2.firebaseapp.com",
  projectId: "metricasv2",
  storageBucket: "metricasv2.firebasestorage.app",
  messagingSenderId: "307909653801",
  appId: "1:307909653801:web:4b436ca5db3bfd9f217338",
  measurementId: "G-Z54L4JZ2CP"
};

// Initialize Firebase
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const analytics = typeof window !== 'undefined' ? getAnalytics(app) : null;
const auth = getAuth(app);
const db = getFirestore(app);

export { app, analytics, auth, db, firebaseConfig };
export default app;
