// profile.js - Profile management, age calculation, image compression, and database updates
import { requireAuth, logoutUser, showToast } from './auth.js';
import { db, doc, updateDoc } from './firebase-config.js';

// Calculate age dynamically from a DOB string
export function calculateAge(dobString) {
  if (!dobString) return 0;
  const dob = new Date(dobString);
  const today = new Date();
  
  if (isNaN(dob.getTime())) return 0;
  
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  
  // Adjust age if birthday hasn't occurred yet this year
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
    age--;
  }
  return age >= 0 ? age : 0;
}

// Compress uploaded profile pictures to Base64 (max 150x150px) to store in Firestore doc
export function compressImageToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 150;
        const MAX_HEIGHT = 150;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        
        // Output compressed JPEG
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
}

// Initialize Profile Page Logic
const initProfile = () => {
  const profileForm = document.getElementById('profile-form');
  const avatarInput = document.getElementById('avatar-input');
  const avatarPreview = document.getElementById('avatar-preview');
  const avatarText = document.getElementById('avatar-text-placeholder');
  const logoutBtn = document.getElementById('logout-btn');
  const saveBtn = document.getElementById('save-btn');
  
  // UI Display Elements
  const headerName = document.getElementById('header-name');
  const displayAge = document.getElementById('display-age');
  const displayEmail = document.getElementById('display-email');
  
  let currentUid = null;
  let currentBase64Image = "";

  // Guard Route: Require Signed-In User
  requireAuth(async (user, profile) => {
    // Hide Auth Loader Overlay
    const loader = document.getElementById('auth-loading-overlay');
    if (loader) {
      loader.style.opacity = '0';
      setTimeout(() => loader.remove(), 400);
    }

    if (!profile) return;

    currentUid = user.uid;

    // 1. Populate UI fields
    document.getElementById('profile-name').value = profile.fullName || "";
    document.getElementById('profile-dob').value = profile.dateOfBirth || "";
    document.getElementById('profile-cycle').value = profile.averageCycleLength || 28;
    document.getElementById('profile-regular').value = profile.isRegular !== undefined ? String(profile.isRegular) : "true";
    
    // Header & Info indicators
    if (headerName) headerName.textContent = profile.fullName || "StrongHer User";
    if (displayAge) displayAge.textContent = `${calculateAge(profile.dateOfBirth)} years old`;
    if (displayEmail) displayEmail.textContent = user.email || "";

    // Header Profile image
    const headerProfileImg = document.getElementById('header-profile-img');
    const loadAvatar = (src) => {
      if (src) {
        avatarPreview.src = src;
        avatarPreview.style.display = 'block';
        if (avatarText) avatarText.style.display = 'none';
        if (headerProfileImg) {
          headerProfileImg.src = src;
          headerProfileImg.style.display = 'block';
          const placeholderIcon = document.getElementById('header-profile-placeholder');
          if (placeholderIcon) placeholderIcon.style.display = 'none';
        }
      }
    };
    
    if (profile.profileImage) {
      currentBase64Image = profile.profileImage;
      loadAvatar(profile.profileImage);
    }
  });

  // 2. Handle Image Upload & Compression
  if (avatarInput) {
    avatarInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      if (!file.type.startsWith('image/')) {
        showToast("Please upload a valid image file.", "error");
        return;
      }

      // Max size limit: 5MB prior to compression
      if (file.size > 5 * 1024 * 1024) {
        showToast("Image too large. Choose a file under 5MB.", "error");
        return;
      }

      try {
        currentBase64Image = await compressImageToBase64(file);
        avatarPreview.src = currentBase64Image;
        avatarPreview.style.display = 'block';
        if (avatarText) avatarText.style.display = 'none';
        showToast("Profile image compressed successfully.", "success");
      } catch (err) {
        console.error("Image loading error:", err);
        showToast("Failed to process image.", "error");
      }
    });
  }

  // 3. Save profile changes
  if (profileForm) {
    profileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      if (!currentUid) {
        showToast("User session not found. Please log in again.", "error");
        return;
      }

      const fullName = document.getElementById('profile-name').value;
      const dob = document.getElementById('profile-dob').value;
      const cycleLength = parseInt(document.getElementById('profile-cycle').value);
      const isRegular = document.getElementById('profile-regular').value === "true";

      // DOB Validate
      const today = new Date().toISOString().split('T')[0];
      if (dob > today) {
        showToast("Date of birth cannot be in the future.", "error");
        return;
      }

      // Cycle length validation
      if (cycleLength < 15 || cycleLength > 50) {
        showToast("Cycle length must be between 15 and 50 days.", "error");
        return;
      }

      const originalText = saveBtn.innerHTML;
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<div class="spinner" style="width:18px; height:18px;"></div> Saving...';

      try {
        const userRef = doc(db, "users", currentUid);
        await updateDoc(userRef, {
          fullName: fullName.trim(),
          dateOfBirth: dob,
          averageCycleLength: cycleLength,
          isRegular: isRegular,
          profileImage: currentBase64Image
        });

        // Update display data
        if (headerName) headerName.textContent = fullName;
        if (displayAge) displayAge.textContent = `${calculateAge(dob)} years old`;
        
        // Update header profile icon if available
        const headerProfileImg = document.getElementById('header-profile-img');
        if (headerProfileImg && currentBase64Image) {
          headerProfileImg.src = currentBase64Image;
          headerProfileImg.style.display = 'block';
          const placeholderIcon = document.getElementById('header-profile-placeholder');
          if (placeholderIcon) placeholderIcon.style.display = 'none';
        }

        showToast("Profile settings updated successfully!", "success");
      } catch (err) {
        console.error("Profile save error:", err);
        showToast("Failed to update profile settings.", "error");
      } finally {
        saveBtn.disabled = false;
        saveBtn.innerHTML = originalText;
      }
    });
  }

  // 4. Handle log out
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await logoutUser();
    });
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initProfile);
} else {
  initProfile();
}
