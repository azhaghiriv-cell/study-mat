// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics, isSupported as isAnalyticsSupported } from "firebase/analytics";
import { getMessaging, getToken, onMessage } from "firebase/messaging";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyBHXGfH1KjcDTnra13SzoDHL8KaCyDLKTo",
  authDomain: "studymat-32cb5.firebaseapp.com",
  projectId: "studymat-32cb5",
  storageBucket: "studymat-32cb5.firebasestorage.app",
  messagingSenderId: "118304291168",
  appId: "1:118304291168:web:aaa52a60e2f016c8ab0605",
  measurementId: "G-WMZ3GTF2LG"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

let analytics = null;
isAnalyticsSupported()
  .then((supported) => {
    if (supported) {
      analytics = getAnalytics(app);
    }
  })
  .catch(() => {});

// Initialize Firebase Cloud Messaging and get a reference to the service
const messaging = getMessaging(app);

export const requestForToken = async () => {
  try {
    const currentToken = await getToken(messaging, { 
      vapidKey: 'BLt4jX4g5SlaN1uVigrD7zXrw0NmegFDm34wibSdYhQaRKL887kGydPyMOoULM5a71DeQKiiv5UJR5gpW-ayZ-8' 
    });
    if (currentToken) {
      console.log('FCM Token generated:', currentToken);
      // Here you would send the token to your server
      return currentToken;
    } else {
      console.log('No registration token available. Request permission to generate one.');
      return null;
    }
  } catch (err) {
    console.log('An error occurred while retrieving token. ', err);
    return null;
  }
};

export const onMessageListener = (callback) => {
  onMessage(messaging, (payload) => {
    callback(payload);
  });
};

export { app, analytics, messaging };
