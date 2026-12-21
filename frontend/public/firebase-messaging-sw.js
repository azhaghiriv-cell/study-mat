importScripts('https://www.gstatic.com/firebasejs/8.10.1/firebase-app.js');
importScripts('https://www.gstatic.com/firebasejs/8.10.1/firebase-messaging.js');

// "Default" Firebase configuration (prevents errors)
const firebaseConfig = {
  apiKey: "AIzaSyBHXGfH1KjcDTnra13SzoDHL8KaCyDLKTo",
  authDomain: "studymat-32cb5.firebaseapp.com",
  projectId: "studymat-32cb5",
  storageBucket: "studymat-32cb5.firebasestorage.app",
  messagingSenderId: "118304291168",
  appId: "1:118304291168:web:aaa52a60e2f016c8ab0605",
  measurementId: "G-WMZ3GTF2LG"
};

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();

// Handle background messages
messaging.onBackgroundMessage(function(payload) {
  console.log('[firebase-messaging-sw.js] Received background message ', payload);
  
  const notificationTitle = payload.notification.title;
  const notificationOptions = {
    body: payload.notification.body,
    icon: '/vite.svg' // You can update this to your app's icon
  };

  self.registration.showNotification(notificationTitle,
    notificationOptions);
});
