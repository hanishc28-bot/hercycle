// firebase-config.js - Firebase Initialization and Simulation Module
// This module auto-detects if Firebase is configured. If not, it falls back to a 
// robust local-storage-backed mock database, allowing the app to run immediately in any environment.

// 1. Firebase Config Setup (Replace with your actual Firebase project settings)
const firebaseConfig = {
  apiKey: "AIzaSyD6wZyv80iSonYgQueezqv1q5p0FS8ZQ4k",
  authDomain: "know-about-me-a349a.firebaseapp.com",
  projectId: "know-about-me-a349a",
  storageBucket: "know-about-me-a349a.firebasestorage.app",
  messagingSenderId: "4683102764",
  appId: "4683102764:web:351d3208b3662f1ac8ef89"
};

// Auto-detect mock mode (if default credentials are left as placeholders)
const isMockMode = !firebaseConfig.apiKey || firebaseConfig.apiKey.includes("YOUR_API_KEY");

let cdnApp, cdnAuth, cdnDb;
let firebaseSdk = {};

// Helper to race dynamic imports against a timeout
const importWithTimeout = (url, timeoutMs = 2000) => {
  return Promise.race([
    import(url),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`Import timeout for ${url}`)), timeoutMs)
    )
  ]);
};

if (!isMockMode) {
  try {
    // Dynamic import of Firebase CDN modules with timeout
    const { initializeApp } = await importWithTimeout("https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js");
    const {
      getAuth,
      createUserWithEmailAndPassword,
      signInWithEmailAndPassword,
      signOut,
      sendPasswordResetEmail,
      onAuthStateChanged
    } = await importWithTimeout("https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js");

    const {
      getFirestore,
      doc,
      setDoc,
      getDoc,
      updateDoc,
      deleteDoc,
      collection,
      addDoc,
      getDocs,
      query,
      where,
      orderBy
    } = await importWithTimeout("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js");

    cdnApp = initializeApp(firebaseConfig);
    cdnAuth = getAuth(cdnApp);
    cdnDb = getFirestore(cdnApp);

    firebaseSdk = {
      auth: cdnAuth,
      db: cdnDb,
      isMock: false,
      createUserWithEmailAndPassword: (a, email, password) => createUserWithEmailAndPassword(cdnAuth, email, password),
      signInWithEmailAndPassword: (a, email, password) => signInWithEmailAndPassword(cdnAuth, email, password),
      signOut: (a) => signOut(cdnAuth),
      sendPasswordResetEmail: (a, email) => sendPasswordResetEmail(cdnAuth, email),
      onAuthStateChanged: (a, callback) => onAuthStateChanged(cdnAuth, callback),
      doc: (database, col, id) => doc(cdnDb, col, id),
      setDoc: (docRef, data) => setDoc(docRef, data),
      getDoc: (docRef) => getDoc(docRef),
      updateDoc: (docRef, data) => updateDoc(docRef, data),
      deleteDoc: (docRef) => deleteDoc(docRef),
      collection: (database, path) => collection(cdnDb, path),
      addDoc: (colRef, data) => addDoc(colRef, data),
      getDocs: (qRef) => getDocs(qRef),
      query: (colRef, ...constraints) => query(colRef, ...constraints),
      where,
      orderBy
    };
    console.log("HerCycle: Firebase initialized successfully.");
  } catch (error) {
    console.error("HerCycle: Failed to load Firebase from CDN, switching to local simulation...", error);
    setupMockSdk();
  }
} else {
  console.warn("HerCycle: Default Firebase config detected. Running in mock local-storage simulation mode.");
  setupMockSdk();
}

function setupMockSdk() {
  // Initialize mock structures in LocalStorage if not present
  if (!localStorage.getItem("hercycle_mock_users")) {
    localStorage.setItem("hercycle_mock_users", JSON.stringify({}));
  }
  if (!localStorage.getItem("hercycle_mock_periods")) {
    localStorage.setItem("hercycle_mock_periods", JSON.stringify({}));
  }
  if (!localStorage.getItem("hercycle_mock_wellness")) {
    localStorage.setItem("hercycle_mock_wellness", JSON.stringify({}));
  }

  // Track current active mock session
  let currentMockUser = null;
  const sessionUser = sessionStorage.getItem("hercycle_mock_session");
  if (sessionUser) {
    currentMockUser = JSON.parse(sessionUser);
  }

  const mockAuth = {
    currentUser: currentMockUser
  };

  const authChangeCallbacks = [];

  firebaseSdk = {
    auth: mockAuth,
    db: {},
    isMock: true,

    createUserWithEmailAndPassword: async (a, email, password) => {
      const users = JSON.parse(localStorage.getItem("hercycle_mock_users"));
      const sanitizedEmail = email.toLowerCase().trim();

      if (Object.values(users).some(u => u.email === sanitizedEmail)) {
        throw new Error("auth/email-already-in-use");
      }

      const uid = "mock_uid_" + Math.random().toString(36).substr(2, 9);
      const newUser = { uid, email: sanitizedEmail, password }; // password stored for mock check
      users[uid] = newUser;
      localStorage.setItem("hercycle_mock_users", JSON.stringify(users));

      // Auto login
      mockAuth.currentUser = { uid, email: sanitizedEmail };
      sessionStorage.setItem("hercycle_mock_session", JSON.stringify(mockAuth.currentUser));

      authChangeCallbacks.forEach(cb => cb(mockAuth.currentUser));
      return { user: mockAuth.currentUser };
    },

    signInWithEmailAndPassword: async (a, email, password) => {
      const users = JSON.parse(localStorage.getItem("hercycle_mock_users"));
      const sanitizedEmail = email.toLowerCase().trim();

      const user = Object.values(users).find(u => u.email === sanitizedEmail && u.password === password);
      if (!user) {
        throw new Error("auth/invalid-credential");
      }

      mockAuth.currentUser = { uid: user.uid, email: user.email };
      sessionStorage.setItem("hercycle_mock_session", JSON.stringify(mockAuth.currentUser));

      authChangeCallbacks.forEach(cb => cb(mockAuth.currentUser));
      return { user: mockAuth.currentUser };
    },

    signOut: async (a) => {
      mockAuth.currentUser = null;
      sessionStorage.removeItem("hercycle_mock_session");
      authChangeCallbacks.forEach(cb => cb(null));
      return true;
    },

    sendPasswordResetEmail: async (a, email) => {
      const users = JSON.parse(localStorage.getItem("hercycle_mock_users"));
      const sanitizedEmail = email.toLowerCase().trim();
      const userExists = Object.values(users).some(u => u.email === sanitizedEmail);
      if (!userExists) {
        throw new Error("auth/user-not-found");
      }
      console.log(`Mock password reset email sent to: ${sanitizedEmail}`);
      return true;
    },

    onAuthStateChanged: (a, callback) => {
      authChangeCallbacks.push(callback);
      // Fire immediately with current value
      setTimeout(() => callback(mockAuth.currentUser), 50);
      return () => {
        const index = authChangeCallbacks.indexOf(callback);
        if (index > -1) authChangeCallbacks.splice(index, 1);
      };
    },

    doc: (database, col, id) => {
      return { path: `${col}/${id}`, col, id };
    },

    setDoc: async (docRef, data) => {
      if (docRef.col === "users") {
        const users = JSON.parse(localStorage.getItem("hercycle_mock_users"));
        const existing = users[docRef.id] || {};
        users[docRef.id] = { ...existing, ...data, uid: docRef.id };
        localStorage.setItem("hercycle_mock_users", JSON.stringify(users));
      } else {
        // Other top level docs
        const storageKey = `hercycle_mock_doc_${docRef.col}_${docRef.id}`;
        localStorage.setItem(storageKey, JSON.stringify(data));
      }
      return true;
    },

    getDoc: async (docRef) => {
      if (docRef.col === "users") {
        const users = JSON.parse(localStorage.getItem("hercycle_mock_users"));
        const user = users[docRef.id];
        return {
          exists: () => !!user,
          data: () => user
        };
      } else {
        const storageKey = `hercycle_mock_doc_${docRef.col}_${docRef.id}`;
        const data = localStorage.getItem(storageKey);
        return {
          exists: () => !!data,
          data: () => data ? JSON.parse(data) : null
        };
      }
    },

    updateDoc: async (docRef, data) => {
      if (docRef.col === "users") {
        const users = JSON.parse(localStorage.getItem("hercycle_mock_users"));
        if (!users[docRef.id]) throw new Error("Document not found");
        users[docRef.id] = { ...users[docRef.id], ...data };
        localStorage.setItem("hercycle_mock_users", JSON.stringify(users));
      } else {
        const storageKey = `hercycle_mock_doc_${docRef.col}_${docRef.id}`;
        const existing = localStorage.getItem(storageKey) ? JSON.parse(localStorage.getItem(storageKey)) : {};
        localStorage.setItem(storageKey, JSON.stringify({ ...existing, ...data }));
      }
      return true;
    },

    deleteDoc: async (docRef) => {
      // Handled in sub-collections via filter deletes if applicable
      return true;
    },

    collection: (database, path) => {
      // path can be 'users/uid/periods' or 'users/uid/wellness'
      const parts = path.split("/");
      return { path, parts };
    },

    addDoc: async (colRef, data) => {
      const parts = colRef.path.split("/");
      const uid = parts[1];
      const subcol = parts[2]; // periods or wellness

      const newId = "mock_sub_id_" + Math.random().toString(36).substr(2, 9);
      const docWithId = { ...data, id: newId };

      if (subcol === "periods") {
        const periods = JSON.parse(localStorage.getItem("hercycle_mock_periods"));
        if (!periods[uid]) periods[uid] = {};
        periods[uid][newId] = docWithId;
        localStorage.setItem("hercycle_mock_periods", JSON.stringify(periods));
      } else if (subcol === "wellness") {
        const wellness = JSON.parse(localStorage.getItem("hercycle_mock_wellness"));
        if (!wellness[uid]) wellness[uid] = {};
        wellness[uid][newId] = docWithId;
        localStorage.setItem("hercycle_mock_wellness", JSON.stringify(wellness));
      }
      return { id: newId };
    },

    getDocs: async (qRef) => {
      const colRef = qRef.colRef || qRef; // support query wrapper
      const parts = colRef.path.split("/");
      const uid = parts[1];
      const subcol = parts[2];

      let docsList = [];
      if (subcol === "periods") {
        const periods = JSON.parse(localStorage.getItem("hercycle_mock_periods"));
        const userPeriods = periods[uid] ? Object.values(periods[uid]) : [];
        docsList = userPeriods;
      } else if (subcol === "wellness") {
        const wellness = JSON.parse(localStorage.getItem("hercycle_mock_wellness"));
        const userWellness = wellness[uid] ? Object.values(wellness[uid]) : [];
        docsList = userWellness;
      }

      // Apply query filters if present in query reference (e.g. constraints)
      if (qRef.constraints) {
        for (const constraint of qRef.constraints) {
          if (constraint.type === "where") {
            const { field, op, value } = constraint;
            docsList = docsList.filter(doc => {
              if (op === "==") return doc[field] === value;
              return true;
            });
          }
          if (constraint.type === "orderBy") {
            const { field, direction } = constraint;
            docsList.sort((a, b) => {
              let valA = a[field];
              let valB = b[field];
              if (typeof valA === "string") {
                return direction === "desc" ? valB.localeCompare(valA) : valA.localeCompare(valB);
              }
              return direction === "desc" ? valB - valA : valA - valB;
            });
          }
        }
      }

      return {
        empty: docsList.length === 0,
        docs: docsList.map(doc => ({
          id: doc.id,
          data: () => doc,
          ref: { col: subcol, id: doc.id }
        })),
        forEach: (callback) => {
          docsList.forEach(doc => {
            callback({
              id: doc.id,
              data: () => doc
            });
          });
        }
      };
    },

    query: (colRef, ...constraints) => {
      return { colRef, constraints };
    },

    where: (field, op, value) => {
      return { type: "where", field, op, value };
    },

    orderBy: (field, direction = "asc") => {
      return { type: "orderBy", field, direction };
    }
  };
}

// Export individual functionalities
export const isMock = firebaseSdk.isMock;
export const auth = firebaseSdk.auth;
export const db = firebaseSdk.db;
export const createUserWithEmailAndPassword = firebaseSdk.createUserWithEmailAndPassword;
export const signInWithEmailAndPassword = firebaseSdk.signInWithEmailAndPassword;
export const signOut = firebaseSdk.signOut;
export const sendPasswordResetEmail = firebaseSdk.sendPasswordResetEmail;
export const onAuthStateChanged = firebaseSdk.onAuthStateChanged;
export const doc = firebaseSdk.doc;
export const setDoc = firebaseSdk.setDoc;
export const getDoc = firebaseSdk.getDoc;
export const updateDoc = firebaseSdk.updateDoc;
export const deleteDoc = firebaseSdk.deleteDoc;
export const collection = firebaseSdk.collection;
export const addDoc = firebaseSdk.addDoc;
export const getDocs = firebaseSdk.getDocs;
export const query = firebaseSdk.query;
export const where = firebaseSdk.where;
export const orderBy = firebaseSdk.orderBy;
export { cdnApp as app };
