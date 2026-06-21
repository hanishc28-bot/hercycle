// auth.js - User Authentication, Firestore Profiles, and Routing Guards
import { 
  auth, 
  db, 
  createUserWithEmailAndPassword, 
  signInWithEmailAndPassword, 
  signOut, 
  sendPasswordResetEmail, 
  onAuthStateChanged,
  doc, 
  setDoc, 
  getDoc 
} from './firebase-config.js';

// Show toast notifications dynamically using styles.css rules
export function showToast(message, type = 'info') {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  
  let iconName = 'info';
  if (type === 'success') iconName = 'check-circle';
  if (type === 'error') iconName = 'alert-circle';
  
  toast.innerHTML = `
    <i data-lucide="${iconName}"></i>
    <div>${message}</div>
  `;
  
  container.appendChild(toast);
  
  // Initialize Lucide icon in toast
  if (window.lucide) {
    window.lucide.createIcons();
  }

  // Animate in
  setTimeout(() => toast.classList.add('show'), 10);

  // Remove toast after 4 seconds
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// 1. Sign Up a new user and create their Firestore Profile doc
export async function signUpUser(email, password, fullName, dateOfBirth, averageCycleLength, isRegular) {
  try {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const user = userCredential.user;
    
    // Create Profile Doc
    const userProfile = {
      uid: user.uid,
      fullName: fullName.trim(),
      email: email.toLowerCase().trim(),
      dateOfBirth: dateOfBirth,
      averageCycleLength: parseInt(averageCycleLength) || 28,
      isRegular: isRegular === 'true' || isRegular === true,
      profileImage: "", // Stored as Base64 when uploaded later
      createdAt: new Date().toISOString()
    };
    
    await setDoc(doc(db, "users", user.uid), userProfile);
    showToast("Welcome to HerCycle! Profile created successfully.", "success");
    return user;
  } catch (error) {
    console.error("Sign up error:", error);
    let readableError = "Registration failed. Please check your inputs.";
    if (error.message.includes("auth/email-already-in-use")) {
      readableError = "This email is already registered.";
    } else if (error.message.includes("auth/weak-password")) {
      readableError = "Password should be at least 6 characters.";
    } else if (error.message.includes("auth/invalid-email")) {
      readableError = "Please enter a valid email address.";
    }
    showToast(readableError, "error");
    throw error;
  }
}

// 2. Log in an existing user
export async function loginUser(email, password) {
  try {
    const userCredential = await signInWithEmailAndPassword(auth, email, password);
    showToast("Welcome back, StrongHer! 💜", "success");
    return userCredential.user;
  } catch (error) {
    console.error("Login error:", error);
    let readableError = "Invalid email or password.";
    if (error.message.includes("auth/user-not-found")) {
      readableError = "No account found with this email.";
    } else if (error.message.includes("auth/wrong-password") || error.message.includes("auth/invalid-credential")) {
      readableError = "Incorrect password or account credentials.";
    }
    showToast(readableError, "error");
    throw error;
  }
}

// 3. Log out current user
export async function logoutUser() {
  try {
    await signOut(auth);
    showToast("Logged out successfully.", "success");
    setTimeout(() => {
      window.location.href = 'index.html';
    }, 500);
  } catch (error) {
    showToast("Logout failed. Please try again.", "error");
  }
}

// 4. Send reset password link
export async function resetPassword(email) {
  try {
    await sendPasswordResetEmail(auth, email);
    showToast("Password reset email sent. Please check your inbox.", "success");
  } catch (error) {
    console.error("Reset error:", error);
    let readableError = "Failed to send reset link.";
    if (error.message.includes("auth/user-not-found")) {
      readableError = "No user found with this email address.";
    }
    showToast(readableError, "error");
    throw error;
  }
}

// 5. Auth Protection Guard for private pages (dashboard, profile)
export function requireAuth(onUserLoaded) {
  // Show spinner initially if overlay exists (handled by page HTML)
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      console.warn("Unauthenticated user, redirecting to login.html");
      window.location.href = 'login.html';
    } else {
      try {
        const userDocRef = doc(db, "users", user.uid);
        const userDocSnap = await getDoc(userDocRef);
        
        if (userDocSnap.exists()) {
          const profile = userDocSnap.data();
          onUserLoaded(user, profile);
        } else {
          // If auth user exists but Firestore profile doesn't, create standard profile stub
          const stubProfile = {
            uid: user.uid,
            fullName: "StrongHer User",
            email: user.email,
            dateOfBirth: "1998-01-01",
            averageCycleLength: 28,
            isRegular: true,
            profileImage: "",
            createdAt: new Date().toISOString()
          };
          await setDoc(userDocRef, stubProfile);
          onUserLoaded(user, stubProfile);
        }
      } catch (error) {
        console.error("Error loading user profile:", error);
        showToast("Error loading profile. Check console for details.", "error");
        // Still call callback with user but empty profile so dashboard can operate
        onUserLoaded(user, { uid: user.uid, email: user.email });
      }
    }
  });
}

// 6. Auth Protection Guard for public auth pages (login, signup) - redirects logged in user
export function requireNoAuth() {
  onAuthStateChanged(auth, (user) => {
    if (user) {
      window.location.href = 'dashboard.html';
    } else {
      const loader = document.getElementById('auth-loading-overlay');
      if (loader) {
        loader.style.opacity = '0';
        setTimeout(() => loader.remove(), 400);
      }
    }
  });
}
