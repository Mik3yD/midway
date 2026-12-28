// The Firebase project behind live plans. To use your own, see README.
// These values identify the project and are meant to be public. firestore.rules is what protects the data.
// Set this to null and Midway falls back to invite and reply links.
export const firebaseConfig = {
  apiKey: 'AIzaSyADZTdnQeKDujXGrG0CYV0LoMHlteizAB4',
  authDomain: 'midway-b4cd6.firebaseapp.com',
  projectId: 'midway-b4cd6',
  storageBucket: 'midway-b4cd6.firebasestorage.app',
  messagingSenderId: '29696570604',
  appId: '1:29696570604:web:0dd87b907b912b25eb61c9',
};

// Google Maps Platform key for the "See Google details" cards. Empty means no cards.
// Browsers can read it, so restrict it to your site and cap its daily use before adding it. See README.
export const googleKey = '';
