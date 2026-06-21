// dashboard.js - Smart Period Calculations, Custom Calendar, Wellness logs, Charts, and AI Assistant
import { requireAuth, showToast } from './auth.js';
import { 
  db, 
  collection, 
  addDoc, 
  getDocs, 
  updateDoc, 
  doc, 
  deleteDoc, 
  query, 
  where, 
  orderBy 
} from './firebase-config.js';

// Global variables
let currentUser = null;
let userProfile = null;
let periodLogs = [];
let todayWellnessDoc = null;
let currentMonth = new Date().getMonth();
let currentYear = new Date().getFullYear();
let activeChart = null;

// Load dashboard
const initDashboard = () => {
  // Guard Route: Load Profile
  requireAuth(async (user, profile) => {
    currentUser = user;
    userProfile = profile;

    // Remove loading overlay
    const loader = document.getElementById('auth-loading-overlay');
    if (loader) {
      loader.style.opacity = '0';
      setTimeout(() => loader.remove(), 400);
    }

    // Set Greeting Name
    const greeting = document.getElementById('user-greeting-name');
    if (greeting) greeting.textContent = profile.fullName || "StrongHer";

    // Set Header Profile Icon
    const headerProfileImg = document.getElementById('header-profile-img');
    const headerPlaceholder = document.getElementById('header-profile-placeholder');
    if (profile.profileImage) {
      if (headerProfileImg) {
        headerProfileImg.src = profile.profileImage;
        headerProfileImg.style.display = 'block';
      }
      if (headerPlaceholder) headerPlaceholder.style.display = 'none';
    }

    // Load Period Logs and today's Wellness sheet
    await loadPeriodLogs();
    await loadTodayWellness();
    
    // Set notification switches from profile settings if available
    initNotificationPreferences();
  });

  // Attach Event Handlers
  initEventHandlers();

  // Watch for theme changes to automatically update chart colors
  const themeObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.attributeName === 'data-theme') {
        updateCharts();
      }
    });
  });
  themeObserver.observe(document.documentElement, { attributes: true });
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initDashboard);
} else {
  initDashboard();
}

// 1. Fetch historical period logs
async function loadPeriodLogs() {
  if (!currentUser) return;
  try {
    const periodCol = collection(db, `users/${currentUser.uid}/periods`);
    const q = query(periodCol, orderBy("startDate", "desc"));
    const querySnapshot = await getDocs(q);
    
    periodLogs = [];
    querySnapshot.forEach((doc) => {
      periodLogs.push({ id: doc.id, ...doc.data() });
    });

    // Run Calculations & Render widgets
    calculatePredictions();
    renderCalendar();
    updateCharts();
  } catch (error) {
    console.error("Error loading period logs:", error);
    showToast("Failed to load menstrual history.", "error");
  }
}

// 2. Fetch today's wellness log
async function loadTodayWellness() {
  if (!currentUser) return;
  const todayStr = new Date().toISOString().split('T')[0];
  try {
    const wellnessCol = collection(db, `users/${currentUser.uid}/wellness`);
    const q = query(wellnessCol, where("date", "==", todayStr));
    const querySnapshot = await getDocs(q);
    
    if (!querySnapshot.empty) {
      const docSnap = querySnapshot.docs[0];
      todayWellnessDoc = { id: docSnap.id, ...docSnap.data() };
    } else {
      // Create new stub document for today
      const newWellness = {
        date: todayStr,
        waterIntakeCups: 0,
        symptomsLogged: [],
        mood: "",
        loggedAt: new Date().toISOString()
      };
      const docRef = await addDoc(wellnessCol, newWellness);
      todayWellnessDoc = { id: docRef.id, ...newWellness };
    }

    // Render wellness UI values
    renderWellnessUI();
  } catch (error) {
    console.error("Error loading wellness data:", error);
  }
}

// 3. Smart Prediction Calculations
function calculatePredictions() {
  // Default values from user settings
  let avgCycle = parseInt(userProfile.averageCycleLength) || 28;
  const isRegular = userProfile.isRegular;
  
  // Calculate average cycle length dynamically if we have 2+ logs
  if (periodLogs.length >= 2) {
    // Sort chronologically to calculate intervals
    const sortedLogs = [...periodLogs].sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
    let intervals = [];
    for (let i = 0; i < sortedLogs.length - 1; i++) {
      const currentStart = new Date(sortedLogs[i].startDate);
      const nextStart = new Date(sortedLogs[i + 1].startDate);
      const diffTime = Math.abs(nextStart - currentStart);
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      
      // Filter out unreasonable intervals (e.g. accidental duplicates or missing years)
      if (diffDays >= 15 && diffDays <= 60) {
        intervals.push(diffDays);
      }
    }
    if (intervals.length > 0) {
      const sum = intervals.reduce((acc, val) => acc + val, 0);
      avgCycle = Math.round(sum / intervals.length);
    }
  }

  // Update average cycle length stat card
  document.getElementById('stat-cycle-length').textContent = `${avgCycle} Days`;

  // Find last period details
  if (periodLogs.length === 0) {
    document.getElementById('stat-next-date').textContent = "No Logs";
    document.getElementById('stat-countdown').textContent = "Add Log";
    document.getElementById('stat-last-date').textContent = "No Logs";
    document.getElementById('stat-confidence').textContent = isRegular ? "80%" : "50%";
    
    // Set badge style
    updateConfidenceUI(isRegular ? 80 : 50);
    document.getElementById('delay-banner').style.display = "none";
    updatePhaseWellnessSuggestion(null, null);
    return;
  }

  // Sort logs by start date desc to find the absolute last log
  const sortedDesc = [...periodLogs].sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
  const lastLog = sortedDesc[0];
  
  // Display last period date
  const lastStartDate = new Date(lastLog.startDate);
  document.getElementById('stat-last-date').textContent = lastStartDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric'
  });

  // Calculate Next Expected Period Start Date
  const predictedNextStart = new Date(lastStartDate);
  predictedNextStart.setDate(predictedNextStart.getDate() + avgCycle);

  document.getElementById('stat-next-date').textContent = predictedNextStart.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

  // Calculate countdown days
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const predictionCompare = new Date(predictedNextStart);
  predictionCompare.setHours(0, 0, 0, 0);

  const diffTime = predictionCompare.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  const countdownText = document.getElementById('stat-countdown');
  const delayBanner = document.getElementById('delay-banner');
  const delayDaysSpan = document.getElementById('delay-days');

  if (diffDays > 0) {
    countdownText.textContent = `${diffDays} Day${diffDays > 1 ? 's' : ''}`;
    delayBanner.style.display = "none";
  } else if (diffDays === 0) {
    countdownText.textContent = "Today";
    delayBanner.style.display = "none";
  } else {
    // Period is delayed!
    const delayDays = Math.abs(diffDays);
    countdownText.textContent = `${delayDays} Day${delayDays > 1 ? 's' : ''} Late`;
    countdownText.style.color = "var(--color-yellow)";
    
    // Show Irregular cycle educational banner
    if (delayDaysSpan) delayDaysSpan.textContent = delayDays;
    delayBanner.style.display = "block";
  }

  // Calculate prediction confidence score
  let score = isRegular ? 80 : 50;
  
  if (periodLogs.length === 1) {
    score += 5;
  } else if (periodLogs.length === 2) {
    score += 10;
  } else if (periodLogs.length >= 3) {
    // Analyze variance
    const sortedLogs = [...periodLogs].sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
    let intervals = [];
    for (let i = 0; i < sortedLogs.length - 1; i++) {
      const d1 = new Date(sortedLogs[i].startDate);
      const d2 = new Date(sortedLogs[i + 1].startDate);
      const d = Math.ceil(Math.abs(d2 - d1) / (1000 * 60 * 60 * 24));
      if (d >= 15 && d <= 60) intervals.push(d);
    }
    
    if (intervals.length > 0) {
      const mean = intervals.reduce((s, v) => s + v, 0) / intervals.length;
      const variance = intervals.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / intervals.length;
      const stdDev = Math.sqrt(variance);
      
      if (stdDev < 2) {
        score += 15; // Low variance increases confidence
      } else if (stdDev > 4) {
        score -= 15; // High variance decreases confidence
      } else {
        score += 5;
      }
    }
  }

  // Clamp score
  score = Math.max(10, Math.min(score, 99));
  document.getElementById('stat-confidence').textContent = `${score}%`;
  updateConfidenceUI(score);

  // Wellness suggestions based on phase
  const cycleDayDiff = Math.ceil(Math.abs(today - lastStartDate) / (1000 * 60 * 60 * 24));
  updatePhaseWellnessSuggestion(cycleDayDiff, avgCycle);
}

// Update confidence score UI styling
function updateConfidenceUI(score) {
  const badge = document.getElementById('confidence-badge');
  const container = document.getElementById('confidence-icon-container');
  
  if (!badge) return;

  if (score >= 80) {
    badge.textContent = "High";
    badge.style.background = "rgba(16, 185, 129, 0.15)";
    badge.style.color = "var(--color-green)";
    container.style.color = "var(--color-green)";
  } else if (score >= 50) {
    badge.textContent = "Medium";
    badge.style.background = "rgba(245, 158, 11, 0.15)";
    badge.style.color = "var(--color-yellow)";
    container.style.color = "var(--color-yellow)";
  } else {
    badge.textContent = "Low";
    badge.style.background = "rgba(239, 68, 68, 0.15)";
    badge.style.color = "var(--color-red)";
    container.style.color = "var(--color-red)";
  }
}

// Compute phase wellness suggestion
function updatePhaseWellnessSuggestion(dayOfCycle, avgCycle) {
  const suggestionText = document.getElementById('wellness-suggestion-text');
  if (!suggestionText) return;

  if (dayOfCycle === null) {
    suggestionText.textContent = "Log your first period details above, and StrongHer Assistant will analyze your current menstrual cycle phase to give nutrition and self-care suggestions!";
    return;
  }

  // Map cycle days to phases
  if (dayOfCycle >= 1 && dayOfCycle <= 5) {
    suggestionText.innerHTML = `
      <strong>Phase: Menstrual (Days 1-5)</strong><br>
      Your body is flushing and resting. Energy levels might be low.<br>
      🚶‍♀️ <strong>Exercise:</strong> Gentle walking, stretching, or restorative yin yoga.<br>
      🥦 <strong>Nutrition:</strong> Warm iron-rich soups, dark leafy greens, ginger tea, and plenty of water.<br>
      🛀 <strong>Self-Care:</strong> Use heating pads for cramps, prioritize 8 hours of sleep, and practice slow deep breathing.
    `;
  } else if (dayOfCycle >= 6 && dayOfCycle <= 12) {
    suggestionText.innerHTML = `
      <strong>Phase: Follicular (Days 6-12)</strong><br>
      Estrogen is rising, and your energy is picking up!<br>
      🏃‍♀️ <strong>Exercise:</strong> Light runs, hikes, strength training, or dynamic flow yoga.<br>
      🥑 <strong>Nutrition:</strong> Light, fresh salads, fermented foods, avocado, seeds (pumpkin and flaxseed).<br>
      🎨 <strong>Self-Care:</strong> Focus on goal planning, learning new things, and creative projects. You are highly alert!
    `;
  } else if (dayOfCycle >= 13 && dayOfCycle <= 15) {
    suggestionText.innerHTML = `
      <strong>Phase: Ovulatory (Days 13-15)</strong><br>
      Estrogen peak. You are at your highest energy and strength levels!<br>
      🏋️‍♀️ <strong>Exercise:</strong> High-intensity interval workouts (HIIT), heavy lifting, or boxing.<br>
      🥦 <strong>Nutrition:</strong> High fiber fruits, raw vegetables, lean protein, and plenty of water.<br>
      🌟 <strong>Self-Care:</strong> High social energy! Connect with friends, speak in meetings, or indulge in pampering.
    `;
  } else {
    suggestionText.innerHTML = `
      <strong>Phase: Luteal (Days 16-${avgCycle})</strong><br>
      Progesterone dominates. Your body is winding down. PMS symptoms might appear.<br>
      🧘‍♀️ <strong>Exercise:</strong> Pilates, moderate walking, or bodyweight exercises.<br>
      🍫 <strong>Nutrition:</strong> Magnesium-rich dark chocolate, bananas, complex carbs (sweet potatoes, brown rice).<br>
      💤 <strong>Self-Care:</strong> Warm baths, cozy reads, limit caffeine, and practice journaling. Focus on soothing your mind.
    `;
  }
}

// 4. Custom Monthly Calendar Renderer
function renderCalendar() {
  const daysGrid = document.getElementById('calendar-days-grid');
  const title = document.getElementById('calendar-title');
  if (!daysGrid || !title) return;

  daysGrid.innerHTML = "";

  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  title.textContent = `${monthNames[currentMonth]} ${currentYear}`;

  // Week headers
  const weekDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  weekDays.forEach(day => {
    const dayHeader = document.createElement('div');
    dayHeader.className = 'calendar-day-header';
    dayHeader.textContent = day;
    daysGrid.appendChild(dayHeader);
  });

  // Calculate days count
  const firstDayIndex = new Date(currentYear, currentMonth, 1).getDay();
  const totalDays = new Date(currentYear, currentMonth + 1, 0).getDate();
  const prevMonthTotalDays = new Date(currentYear, currentMonth, 0).getDate();

  // Create filler days from prev month
  for (let i = firstDayIndex - 1; i >= 0; i--) {
    const fillerDay = document.createElement('div');
    fillerDay.className = 'calendar-day empty';
    fillerDay.textContent = prevMonthTotalDays - i;
    daysGrid.appendChild(fillerDay);
  }

  // Create current month days
  const todayDate = new Date();
  
  // Set default cycle parameters for predictions
  let avgCycle = parseInt(userProfile?.averageCycleLength) || 28;
  if (periodLogs.length >= 2) {
    const sortedLogs = [...periodLogs].sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
    let intervals = [];
    for (let i = 0; i < sortedLogs.length - 1; i++) {
      const d1 = new Date(sortedLogs[i].startDate);
      const d2 = new Date(sortedLogs[i + 1].startDate);
      const diff = Math.ceil(Math.abs(d2 - d1) / (1000 * 60 * 60 * 24));
      if (diff >= 15 && diff <= 60) intervals.push(diff);
    }
    if (intervals.length > 0) {
      avgCycle = Math.round(intervals.reduce((a,b)=>a+b, 0) / intervals.length);
    }
  }

  for (let day = 1; day <= totalDays; day++) {
    const dateObj = new Date(currentYear, currentMonth, day);
    const dateStr = dateObj.toISOString().split('T')[0];
    
    const dayCell = document.createElement('div');
    dayCell.className = 'calendar-day';
    dayCell.textContent = day;
    
    // Highlight if today
    if (dateObj.toDateString() === todayDate.toDateString()) {
      dayCell.classList.add('today');
    }

    // Check if falls in actual logged period range
    let isPeriod = false;
    periodLogs.forEach(log => {
      const start = new Date(log.startDate);
      const end = log.endDate ? new Date(log.endDate) : new Date(log.startDate); // if end date empty, treat as 1-day or ongoing
      
      // Clear hours for comparison
      start.setHours(0,0,0,0);
      end.setHours(23,59,59,999);
      
      if (dateObj >= start && dateObj <= end) {
        isPeriod = true;
      }
    });

    if (isPeriod) {
      dayCell.classList.add('day-period');
    } else {
      // Check if it matches a predicted period date (if logs exist)
      if (periodLogs.length > 0) {
        const sortedDesc = [...periodLogs].sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
        const lastStart = new Date(sortedDesc[0].startDate);
        
        // Predict the next multiple cycles to mark ahead on the calendar
        let predictedDatesList = [];
        let ovulationDatesList = [];
        let fertileWindows = []; // stores ranges [start, end]
        
        let pointer = new Date(lastStart);
        // Predict up to 3 cycles ahead
        for (let cycleNum = 1; cycleNum <= 3; cycleNum++) {
          pointer.setDate(pointer.getDate() + avgCycle);
          
          const predStart = new Date(pointer);
          
          // Assume period lasts 5 days
          for (let pDay = 0; pDay < 5; pDay++) {
            const pDate = new Date(predStart);
            pDate.setDate(pDate.getDate() + pDay);
            predictedDatesList.push(pDate.toISOString().split('T')[0]);
          }

          // Ovulation: 14 days before next start
          const ovDate = new Date(predStart);
          ovDate.setDate(ovDate.getDate() - 14);
          ovulationDatesList.push(ovDate.toISOString().split('T')[0]);

          // Fertile: 5 days before ovulation, day of, 1 day after
          const fStart = new Date(ovDate);
          fStart.setDate(fStart.getDate() - 5);
          const fEnd = new Date(ovDate);
          fEnd.setDate(fEnd.getDate() + 1);
          fertileWindows.push({ start: newRef(fStart), end: newRef(fEnd) });
        }

        if (predictedDatesList.includes(dateStr)) {
          dayCell.classList.add('day-predicted');
        } else if (ovulationDatesList.includes(dateStr)) {
          dayCell.classList.add('day-ovulation');
        } else {
          // Check fertile window
          let isFertile = false;
          fertileWindows.forEach(window => {
            if (dateObj >= window.start && dateObj <= window.end) {
              isFertile = true;
            }
          });
          if (isFertile) dayCell.classList.add('day-fertile');
        }
      }
    }

    // Click handler to quickly log period
    dayCell.addEventListener('click', () => {
      openPeriodLogModal(dateStr);
    });

    daysGrid.appendChild(dayCell);
  }

  // Helper reference cloner
  function newRef(d) {
    const n = new Date(d);
    n.setHours(0,0,0,0);
    return n;
  }
}

// 5. Wellness UI Renderer
function renderWellnessUI() {
  if (!todayWellnessDoc) return;

  // 1. Water Cups Tracker
  const waterContainer = document.getElementById('water-cups-container');
  if (waterContainer) {
    waterContainer.innerHTML = "";
    const activeCups = todayWellnessDoc.waterIntakeCups || 0;
    
    for (let c = 1; c <= 8; c++) {
      const cup = document.createElement('div');
      cup.className = `water-cup ${c <= activeCups ? 'filled' : ''}`;
      cup.setAttribute('data-cup-num', c);
      cup.addEventListener('click', () => logWater(c));
      waterContainer.appendChild(cup);
    }
    
    // Progress texts
    document.getElementById('water-progress-text').textContent = `${activeCups} / 8 Cups (${activeCups * 250}ml)`;
  }

  // 2. Mood Picker States
  const activeMood = todayWellnessDoc.mood || "";
  document.querySelectorAll('.mood-picker .mood-btn').forEach(btn => {
    if (btn.getAttribute('data-mood') === activeMood) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  // 3. Symptoms Log State
  const activeSymptoms = todayWellnessDoc.symptomsLogged || [];
  document.querySelectorAll('.symptoms-grid .symptom-chip').forEach(chip => {
    const symName = chip.getAttribute('data-symptom');
    if (activeSymptoms.includes(symName)) {
      chip.classList.add('active');
    } else {
      chip.classList.remove('active');
    }
  });
}

// Update local water intake database record
async function logWater(cupNumber) {
  if (!currentUser || !todayWellnessDoc) return;
  
  let currentCups = todayWellnessDoc.waterIntakeCups || 0;
  // If clicking already filled, set water up to that cup. If clicking same max cup, toggle it down by 1.
  let newCups = cupNumber;
  if (currentCups === cupNumber) {
    newCups = cupNumber - 1;
  }

  try {
    const docRef = doc(db, `users/${currentUser.uid}/wellness`, todayWellnessDoc.id);
    await updateDoc(docRef, { waterIntakeCups: newCups });
    todayWellnessDoc.waterIntakeCups = newCups;
    renderWellnessUI();
    
    // Trigger water response or updates
    if (newCups === 8) {
      showToast("Awesome! You completed your 2L water goal today 💧", "success");
      addAssistantMessage("Hurrah StrongHer! You completed your daily 8-cup hydration goal. Keep it up! 💜");
    } else {
      showToast(`Water logged: ${newCups} cup${newCups > 1 ? 's' : ''}`, "success");
    }
  } catch (error) {
    console.error("Error updating water:", error);
  }
}

// 6. Interactive Charts & Graphs
function updateCharts() {
  const chartSelector = document.getElementById('chart-selector');
  if (!chartSelector) return;
  
  const chartType = chartSelector.value;
  const ctx = document.getElementById('analyticsChart')?.getContext('2d');
  if (!ctx) return;

  // Clear previous instance
  if (activeChart) {
    activeChart.destroy();
  }

  // Detect current theme details
  const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
  const isDark = currentTheme === 'dark';

  const gridColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)';
  const tickColor = isDark ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.6)';
  const lineColor = isDark ? '#ffffff' : 'hsl(270, 75%, 58%)'; // White in dark mode, primary theme purple in light mode
  const lineBgColor = isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(138, 92, 246, 0.1)';
  const pointBorderColor = isDark ? '#ffffff' : 'hsl(270, 75%, 58%)';

  let labelData = [];
  let valueData = [];
  let bgColors = [];
  let labelText = "Cycle Days";

  if (chartType === "lengths") {
    // 1. Cycle Length Variations
    // Sort logs chronologically to chart lengths
    const sorted = [...periodLogs].sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
    let lenList = [];
    let dateLabels = [];
    
    for (let i = 0; i < sorted.length - 1; i++) {
      const d1 = new Date(sorted[i].startDate);
      const d2 = new Date(sorted[i+1].startDate);
      const diff = Math.ceil(Math.abs(d2 - d1) / (1000 * 60 * 60 * 24));
      if (diff >= 15 && diff <= 60) {
        lenList.push(diff);
        dateLabels.push(new Date(sorted[i+1].startDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
      }
    }
    
    // Fallback if 0 or 1 logs
    if (lenList.length === 0) {
      labelData = ["Cycle 1", "Cycle 2"];
      valueData = [parseInt(userProfile?.averageCycleLength) || 28, parseInt(userProfile?.averageCycleLength) || 28];
    } else {
      labelData = dateLabels;
      valueData = lenList;
    }
    labelText = "Cycle Duration (Days)";

    activeChart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: labelData,
        datasets: [{
          label: labelText,
          data: valueData,
          borderColor: lineColor,
          backgroundColor: lineBgColor,
          fill: true,
          tension: 0.4,
          borderWidth: 3,
          pointBackgroundColor: '#ec4899',
          pointBorderColor: pointBorderColor,
          pointRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false }
        },
        scales: {
          y: {
            grid: { color: gridColor },
            ticks: { color: tickColor },
            suggestedMin: 20,
            suggestedMax: 35
          },
          x: {
            grid: { display: false },
            ticks: { color: tickColor }
          }
        }
      }
    });

  } else if (chartType === "monthly") {
    // 2. Monthly cycle frequency counts
    const counts = Array(12).fill(0);
    periodLogs.forEach(log => {
      const month = new Date(log.startDate).getMonth();
      counts[month]++;
    });

    labelData = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    valueData = counts;
    labelText = "Periods Logged";

    activeChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: labelData,
        datasets: [{
          label: labelText,
          data: valueData,
          backgroundColor: 'rgba(236, 72, 153, 0.6)',
          borderColor: '#ec4899',
          borderWidth: 1,
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: {
            grid: { color: gridColor },
            ticks: { color: tickColor, stepSize: 1 }
          },
          x: {
            grid: { display: false },
            ticks: { color: tickColor }
          }
        }
      }
    });

  } else if (chartType === "symptoms") {
    // 3. Symptoms frequency distribution chart
    const density = { cramps: 0, headache: 0, bloating: 0, fatigue: 0, backache: 0, nausea: 0 };
    periodLogs.forEach(log => {
      if (log.symptoms) {
        log.symptoms.forEach(s => {
          if (density[s] !== undefined) density[s]++;
        });
      }
    });

    labelData = ["Cramps", "Headache", "Bloating", "Fatigue", "Backache", "Nausea"];
    valueData = Object.values(density);
    
    // Check if symptoms count is empty, fill with default logs for rendering visualizer
    const totalS = valueData.reduce((a,b)=>a+b, 0);
    if (totalS === 0) {
      valueData = [0, 0, 0, 0, 0, 0];
    }

    activeChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: labelData,
        datasets: [{
          label: "Log Frequency",
          data: valueData,
          backgroundColor: [
            'rgba(239, 68, 68, 0.6)',
            'rgba(59, 130, 246, 0.6)',
            'rgba(245, 158, 11, 0.6)',
            'rgba(168, 85, 247, 0.6)',
            'rgba(236, 72, 153, 0.6)',
            'rgba(16, 185, 129, 0.6)'
          ],
          borderColor: [
            '#ef4444', '#3b82f6', '#f59e0b', '#a855f7', '#ec4899', '#10b981'
          ],
          borderWidth: 1.5,
          borderRadius: 8
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: {
            grid: { color: gridColor },
            ticks: { color: tickColor, stepSize: 1 }
          },
          x: {
            grid: { display: false },
            ticks: { color: tickColor }
          }
        }
      }
    });
  }
}

// 7. StrongHer Assistant AI Engine (Caring AI Companion)
function initAssistantChat() {
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-user-input');
  
  if (!chatForm || !chatInput) return;

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;

    // Display user bubble
    addUserMessage(text);
    chatInput.value = "";

    // Generate responsive response
    setTimeout(() => {
      const response = processAssistantResponse(text);
      addAssistantMessage(response);
    }, 600);
  });
}

function addUserMessage(message) {
  const container = document.getElementById('chat-messages-container');
  if (!container) return;

  const bubble = document.createElement('div');
  bubble.className = 'chat-message message-user';
  bubble.textContent = message;
  container.appendChild(bubble);
  
  // scroll to bottom
  container.scrollTop = container.scrollHeight;
}

function addAssistantMessage(message) {
  const container = document.getElementById('chat-messages-container');
  if (!container) return;

  const bubble = document.createElement('div');
  bubble.className = 'chat-message message-assistant';
  bubble.innerHTML = message;
  container.appendChild(bubble);

  // scroll to bottom
  container.scrollTop = container.scrollHeight;
}

// Client-side pattern matcher providing supportive, friendly responses
function processAssistantResponse(input) {
  const msg = input.toLowerCase();

  // Basic diagnostic filter: never diagnose diseases.
  const hasDiagKeyword = msg.includes("diagnose") || msg.includes("disease") || msg.includes("illness") || msg.includes("pcos") || msg.includes("endometriosis") || msg.includes("pregnancy") || msg.includes("pregnant");
  if (hasDiagKeyword) {
    return "I hear your concern, StrongHer 💜. As your wellness companion, I cannot diagnose diseases or confirm conditions. If you think you might be pregnant or are experiencing persistent pelvic pain, I highly recommend scheduling a consultation with your gynecologist for safe, professional checkups.";
  }

  if (msg.includes("hello") || msg.includes("hi") || msg.includes("hey")) {
    return `Hello StrongHer! 💜 How are you feeling today? I am here to help you log symptoms, water intake, or suggest wellness guidelines.`;
  }
  
  if (msg.includes("cramp") || msg.includes("pain") || msg.includes("hurt")) {
    return `Oh, cramps can be tough to handle 💜. Here are some caring suggestions:
      <br>• Try a warm heating pad on your lower back or tummy.
      <br>• Brew some comforting chamomile or ginger tea.
      <br>• Try simple cat-cow stretches or child's pose.
      <br>• Drink water to reduce water retention and swelling.`;
  }

  if (msg.includes("bloat") || msg.includes("swelling") || msg.includes("gas")) {
    return `Bloated days can feel uncomfortable 💜. Some wellness ideas to ease the load:
      <br>• Sip warm peppermint or fennel seed tea.
      <br>• Try a 15-minute gentle stroll around the block.
      <br>• Reduce highly processed salty foods today.
      <br>• Keep logging water! Hydration helps release retained fluids.`;
  }

  if (msg.includes("tired") || msg.includes("fatigue") || msg.includes("sleep")) {
    return `I hear you. Estrogen dips or sleep cycle changes can leave us feeling drained. Here is some wellness advice:
      <br>• Let yourself rest. Try a short 20-minute power nap.
      <br>• Incorporate iron-rich items (spinach, beans, lean protein) if you are currently bleeding.
      <br>• Dim screen lights 1 hour before bed. Sleep is your body's recovery superpower 💜.`;
  }

  if (msg.includes("diet") || msg.includes("eat") || msg.includes("food") || msg.includes("crave")) {
    return `Fueling your body with healthy nourishment makes a big difference!
      <br>• <strong>Menstrual phase:</strong> Focus on iron-rich foods, stews, and warming herbal teas.
      <br>• <strong>Luteal phase:</strong> Sweet potatoes, magnesium-rich dark chocolate, and bananas can ease PMS cravings.
      <br>• <strong>Follicular & Ovulation:</strong> Enjoy fresh berries, leafy salads, and protein bowls to match your rising energy!`;
  }

  if (msg.includes("water") || msg.includes("hydrate")) {
    return `Hydration is extremely important for cycle health! It helps reduce headaches and bloating. Remember to drink 8 cups (2 liters) of water daily. I have a water log widget right on the dashboard for you! 💧`;
  }

  if (msg.includes("exercise") || msg.includes("workout") || msg.includes("run")) {
    return `Listening to your energy cycle is key:
      <br>• <strong>Bleeding days:</strong> Opt for low-impact walking, simple stretches, or restorative yoga.
      <br>• <strong>Estrogen rise (Follicular/Ovulation):</strong> Great time for aerobic runs, dance workouts, or resistance training.
      <br>• <strong>Luteal phase:</strong> Pilates, bodyweight exercises, and slow walks work beautifully.`;
  }

  if (msg.includes("irregular") || msg.includes("late") || msg.includes("delay")) {
    return `It is totally normal to have a delayed cycle occasionally. Lifestyle factors like **stress, travel, changes in exercise routine, sleep disruptions, or hormonal fluctuations** can shift ovulation dates. Since I am a wellness assistant, I cannot diagnose. Please reach out to your doctor if delays persist! 💜`;
  }

  // Default fallback response
  return `I am here for you, StrongHer! 💜 Tell me if you are feeling bloated, tired, having cramps, or want wellness tips. I want to make sure you feel supported today!`;
}

// 8. Event Handlers Configuration
function initEventHandlers() {
  // Calendar Navigate
  document.getElementById('calendar-prev')?.addEventListener('click', () => {
    currentMonth--;
    if (currentMonth < 0) {
      currentMonth = 11;
      currentYear--;
    }
    renderCalendar();
  });
  
  document.getElementById('calendar-next')?.addEventListener('click', () => {
    currentMonth++;
    if (currentMonth > 11) {
      currentMonth = 0;
      currentYear++;
    }
    renderCalendar();
  });

  document.getElementById('calendar-today')?.addEventListener('click', () => {
    const today = new Date();
    currentMonth = today.getMonth();
    currentYear = today.getFullYear();
    renderCalendar();
  });

  // Chart Selector Change
  document.getElementById('chart-selector')?.addEventListener('change', () => {
    updateCharts();
  });

  // Log Period triggers
  document.getElementById('nav-log-period-btn')?.addEventListener('click', () => {
    openPeriodLogModal();
  });

  document.getElementById('close-log-modal')?.addEventListener('click', () => {
    closePeriodLogModal();
  });
  
  document.getElementById('cancel-log-btn')?.addEventListener('click', () => {
    closePeriodLogModal();
  });

  // Form Period Log Save
  document.getElementById('period-log-form')?.addEventListener('submit', handlePeriodSave);

  // History modal triggers
  document.getElementById('view-history-trigger')?.addEventListener('click', (e) => {
    e.preventDefault();
    openHistoryModal();
  });

  document.getElementById('close-history-modal')?.addEventListener('click', () => {
    closeHistoryModal();
  });

  document.getElementById('close-history-btn')?.addEventListener('click', () => {
    closeHistoryModal();
  });

  // Water Tracker Reset button
  document.getElementById('reset-water-btn')?.addEventListener('click', resetWaterLog);

  // Fast Mood Tracker triggers
  document.querySelectorAll('.mood-picker .mood-btn').forEach(btn => {
    btn.addEventListener('click', () => logMood(btn.getAttribute('data-mood')));
  });

  // Fast Symptoms Tracker triggers
  document.querySelectorAll('.symptoms-grid .symptom-chip').forEach(chip => {
    chip.addEventListener('click', () => logFastSymptom(chip.getAttribute('data-symptom')));
  });

  // Modal symptom selectors (for modal checkbox-style chips)
  document.querySelectorAll('#modal-symptoms-container .symptom-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      chip.classList.toggle('active');
    });
  });

  // Modal mood picker triggers
  document.querySelectorAll('#modal-mood-container .mood-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#modal-mood-container .mood-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // Assistant Chat form activation
  initAssistantChat();

  // Mobile navigation handlers
  initMobileNavigation();
}

function initMobileNavigation() {
  const mobileNavHome = document.getElementById('mobile-nav-home');
  const mobileNavLog = document.getElementById('mobile-nav-log');
  const mobileNavChat = document.getElementById('mobile-nav-chat');
  const mobileNavProfile = document.getElementById('mobile-nav-profile');

  const switchTab = (tabName) => {
    const leftWorkspace = document.querySelector('.col-8');
    const rightSidebar = document.querySelector('.col-4');
    const statsRow = document.querySelector('.dashboard-grid.slide-up');
    const delayBanner = document.getElementById('delay-banner');
    const companionCard = document.querySelector('.companion-card');
    const remindersCard = companionCard?.nextElementSibling;

    document.querySelectorAll('.mobile-bottom-nav .mobile-nav-item').forEach(item => {
      item.classList.remove('active');
    });

    if (tabName === 'home') {
      mobileNavHome?.classList.add('active');
      
      if (leftWorkspace) leftWorkspace.style.display = 'flex';
      if (statsRow) statsRow.style.display = 'grid';
      
      if (delayBanner) {
        const countdownText = document.getElementById('stat-countdown')?.textContent || "";
        if (countdownText.includes("Late")) {
          delayBanner.style.display = 'block';
        } else {
          delayBanner.style.display = 'none';
        }
      }

      if (window.innerWidth <= 768) {
        if (rightSidebar) rightSidebar.style.display = 'none';
        if (companionCard) {
          companionCard.classList.remove('mobile-full-height');
          companionCard.style.display = 'none';
        }
      } else {
        if (rightSidebar) rightSidebar.style.display = 'flex';
        if (companionCard) {
          companionCard.classList.remove('mobile-full-height');
          companionCard.style.display = 'flex';
        }
        if (remindersCard) remindersCard.style.display = 'block';
      }
    } else if (tabName === 'chat') {
      mobileNavChat?.classList.add('active');

      if (leftWorkspace) leftWorkspace.style.display = 'none';
      if (statsRow) statsRow.style.display = 'none';
      if (delayBanner) delayBanner.style.display = 'none';

      if (rightSidebar) rightSidebar.style.display = 'flex';
      if (companionCard) {
        companionCard.style.display = 'flex';
        companionCard.classList.add('mobile-full-height');
      }
      if (remindersCard) remindersCard.style.display = 'none';
    }
  };

  mobileNavHome?.addEventListener('click', () => {
    window.location.hash = 'home';
    switchTab('home');
  });

  mobileNavChat?.addEventListener('click', () => {
    window.location.hash = 'chat';
    switchTab('chat');
  });

  mobileNavLog?.addEventListener('click', () => {
    openPeriodLogModal();
  });

  mobileNavProfile?.addEventListener('click', () => {
    window.location.href = 'profile.html';
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 768) {
      const leftWorkspace = document.querySelector('.col-8');
      const rightSidebar = document.querySelector('.col-4');
      const statsRow = document.querySelector('.dashboard-grid.slide-up');
      const companionCard = document.querySelector('.companion-card');
      const remindersCard = companionCard?.nextElementSibling;

      if (leftWorkspace) leftWorkspace.style.display = 'flex';
      if (statsRow) statsRow.style.display = 'grid';
      if (rightSidebar) rightSidebar.style.display = 'flex';
      if (companionCard) {
        companionCard.style.display = 'flex';
        companionCard.classList.remove('mobile-full-height');
      }
      if (remindersCard) remindersCard.style.display = 'block';
      
      const delayBanner = document.getElementById('delay-banner');
      if (delayBanner) {
        const countdownText = document.getElementById('stat-countdown')?.textContent || "";
        if (countdownText.includes("Late")) {
          delayBanner.style.display = 'block';
        } else {
          delayBanner.style.display = 'none';
        }
      }
    } else {
      if (mobileNavChat?.classList.contains('active')) {
        switchTab('chat');
      } else {
        switchTab('home');
      }
    }
  });

  const parseHashTab = () => {
    const hash = window.location.hash;
    if (hash === '#chat') {
      switchTab('chat');
    } else if (hash === '#log') {
      switchTab('home');
      openPeriodLogModal();
    } else {
      switchTab('home');
    }
  };

  parseHashTab();

  window.addEventListener('hashchange', parseHashTab);
}

// 9. CRUD Operations Logic

// Reset Water Intake database record
async function resetWaterLog() {
  if (!currentUser || !todayWellnessDoc) return;
  try {
    const docRef = doc(db, `users/${currentUser.uid}/wellness`, todayWellnessDoc.id);
    await updateDoc(docRef, { waterIntakeCups: 0 });
    todayWellnessDoc.waterIntakeCups = 0;
    renderWellnessUI();
    showToast("Water log reset.", "info");
  } catch (error) {
    console.error("Error resetting water:", error);
  }
}

// Fast update Mood from dashboard picker
async function logMood(moodName) {
  if (!currentUser || !todayWellnessDoc) return;
  try {
    const docRef = doc(db, `users/${currentUser.uid}/wellness`, todayWellnessDoc.id);
    await updateDoc(docRef, { mood: moodName });
    todayWellnessDoc.mood = moodName;
    renderWellnessUI();
    showToast(`Mood logged: ${moodName} 💜`, "success");
  } catch (error) {
    console.error("Error logging mood:", error);
  }
}

// Fast toggle symptoms from dashboard list
async function logFastSymptom(symptomName) {
  if (!currentUser || !todayWellnessDoc) return;
  
  let currentList = todayWellnessDoc.symptomsLogged || [];
  if (currentList.includes(symptomName)) {
    currentList = currentList.filter(s => s !== symptomName);
  } else {
    currentList.push(symptomName);
  }

  try {
    const docRef = doc(db, `users/${currentUser.uid}/wellness`, todayWellnessDoc.id);
    await updateDoc(docRef, { symptomsLogged: currentList });
    todayWellnessDoc.symptomsLogged = currentList;
    renderWellnessUI();
    showToast("Symptoms updated.", "success");
    updateCharts();
  } catch (error) {
    console.error("Error toggling symptom:", error);
  }
}

// Open Period modal dialog
function openPeriodLogModal(prefillDate = "") {
  const modal = document.getElementById('period-log-modal');
  const form = document.getElementById('period-log-form');
  if (!modal || !form) return;

  form.reset();
  
  // Clear modal active chips
  document.querySelectorAll('#modal-symptoms-container .symptom-chip').forEach(c => c.classList.remove('active'));
  document.querySelectorAll('#modal-mood-container .mood-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('log-entry-id').value = "";
  document.getElementById('modal-log-title').textContent = "Log Period Entry";

  // Pre-fill fields
  const todayStr = new Date().toISOString().split('T')[0];
  document.getElementById('log-start-date').value = prefillDate || todayStr;
  document.getElementById('log-start-date').setAttribute('max', todayStr);
  document.getElementById('log-end-date').setAttribute('max', todayStr);

  modal.classList.add('active');
}

function closePeriodLogModal() {
  const modal = document.getElementById('period-log-modal');
  if (modal) modal.classList.remove('active');
}

// Handle save Period Log (Create or Update)
async function handlePeriodSave(e) {
  e.preventDefault();
  if (!currentUser) return;

  const entryId = document.getElementById('log-entry-id').value;
  const startDate = document.getElementById('log-start-date').value;
  const endDate = document.getElementById('log-end-date').value;
  const notes = document.getElementById('log-notes').value;

  // Validate dates
  const todayStr = new Date().toISOString().split('T')[0];
  if (startDate > todayStr) {
    showToast("Start date cannot be in the future.", "error");
    return;
  }
  if (endDate && endDate > todayStr) {
    showToast("End date cannot be in the future.", "error");
    return;
  }
  if (endDate && endDate < startDate) {
    showToast("End date must be after the start date.", "error");
    return;
  }

  // Compile active modal symptoms
  const symptoms = [];
  document.querySelectorAll('#modal-symptoms-container .symptom-chip.active').forEach(c => {
    symptoms.push(c.getAttribute('data-modal-symptom'));
  });

  // Compile active modal mood
  let mood = "";
  const activeMoodBtn = document.querySelector('#modal-mood-container .mood-btn.active');
  if (activeMoodBtn) mood = activeMoodBtn.getAttribute('data-modal-mood');

  const payload = {
    startDate,
    endDate: endDate || null,
    symptoms,
    mood,
    notes: notes.trim(),
    updatedAt: new Date().toISOString()
  };

  const saveBtn = document.getElementById('save-log-btn');
  const originalText = saveBtn.innerHTML;
  saveBtn.disabled = true;
  saveBtn.innerHTML = '<div class="spinner" style="width:18px; height:18px;"></div> Saving...';

  try {
    if (entryId) {
      // Update
      const docRef = doc(db, `users/${currentUser.uid}/periods`, entryId);
      await updateDoc(docRef, payload);
      showToast("Period entry updated successfully.", "success");
    } else {
      // Create
      payload.createdAt = new Date().toISOString();
      await addDoc(collection(db, `users/${currentUser.uid}/periods`), payload);
      showToast("Period entry logged successfully.", "success");
      addAssistantMessage("Excellent, StrongHer 💜! You've logged your period start date. Check the prediction indicators for expected dates.");
    }

    closePeriodLogModal();
    // Reload and redraw
    await loadPeriodLogs();
  } catch (error) {
    console.error("Save period entry error:", error);
    showToast("Failed to save entry.", "error");
  } finally {
    saveBtn.disabled = false;
    saveBtn.innerHTML = originalText;
  }
}

// Open History Viewer Modal
function openHistoryModal() {
  const modal = document.getElementById('history-modal');
  const listContainer = document.getElementById('history-list-container');
  if (!modal || !listContainer) return;

  listContainer.innerHTML = "";

  if (periodLogs.length === 0) {
    listContainer.innerHTML = `<p style="color: var(--text-muted); font-size: 0.9rem; text-align: center; padding: 2rem 0;">No period logs found.</p>`;
  } else {
    // Sort chronologically desc for display
    const sorted = [...periodLogs].sort((a,b) => new Date(b.startDate) - new Date(a.startDate));
    
    sorted.forEach(log => {
      const logCard = document.createElement('div');
      logCard.className = 'glass-card';
      logCard.style.padding = '1rem';
      logCard.style.background = 'rgba(0,0,0,0.15)';
      logCard.style.display = 'flex';
      logCard.style.justifyContent = 'space-between';
      logCard.style.alignItems = 'center';
      logCard.style.gap = '1rem';

      const sDateStr = new Date(log.startDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const eDateStr = log.endDate 
        ? new Date(log.endDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
        : "Ongoing";

      // Calculate cycle duration if end date present
      let cycleDurationText = "";
      if (log.endDate) {
        const diff = Math.ceil(Math.abs(new Date(log.endDate) - new Date(log.startDate)) / (1000 * 60 * 60 * 24)) + 1;
        cycleDurationText = ` | Duration: ${diff} Days`;
      }

      // Symptoms sub-display
      const symList = log.symptoms && log.symptoms.length > 0 ? log.symptoms.join(', ') : "None";
      const notesSnippet = log.notes ? `<div style="font-size:0.75rem; color: var(--text-muted); margin-top:0.35rem; font-style:italic;">Notes: ${log.notes}</div>` : "";

      logCard.innerHTML = `
        <div style="flex: 1;">
          <h4 style="font-size: 0.95rem; color: var(--primary);">${sDateStr} &mdash; ${eDateStr}</h4>
          <p style="font-size: 0.75rem; color: var(--text-secondary); margin-top: 0.15rem;">
            Symptoms: ${symList}${cycleDurationText} ${log.mood ? `| Mood: ${log.mood}` : ''}
          </p>
          ${notesSnippet}
        </div>
        <div style="display:flex; gap:0.5rem;">
          <button class="btn-secondary edit-log-btn" data-id="${log.id}" style="padding:0.4rem 0.6rem; font-size:0.75rem; border-radius:0.5rem;" title="Edit Entry">
            <i data-lucide="edit-3" style="width:14px; height:14px;"></i>
          </button>
          <button class="btn-secondary delete-log-btn" data-id="${log.id}" style="padding:0.4rem 0.6rem; font-size:0.75rem; border-radius:0.5rem; color:var(--color-red); border-color: rgba(239,68,68,0.2);" title="Delete Entry">
            <i data-lucide="trash-2" style="width:14px; height:14px;"></i>
          </button>
        </div>
      `;

      listContainer.appendChild(logCard);
    });

    // Attach CRUD triggers to history card buttons
    listContainer.querySelectorAll('.edit-log-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        editPeriodEntry(id);
      });
    });

    listContainer.querySelectorAll('.delete-log-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        deletePeriodEntry(id);
      });
    });

    if (window.lucide) window.lucide.createIcons();
  }

  modal.classList.add('active');
}

function closeHistoryModal() {
  const modal = document.getElementById('history-modal');
  if (modal) modal.classList.remove('active');
}

// Edit entry (called from history modal)
function editPeriodEntry(id) {
  const log = periodLogs.find(l => l.id === id);
  if (!log) return;

  closeHistoryModal();
  openPeriodLogModal();

  // Populate pre-fill form
  document.getElementById('log-entry-id').value = log.id;
  document.getElementById('log-start-date').value = log.startDate;
  document.getElementById('log-end-date').value = log.endDate || "";
  document.getElementById('log-notes').value = log.notes || "";
  document.getElementById('modal-log-title').textContent = "Edit Period Entry";

  // Pre-fill active chips
  if (log.symptoms) {
    log.symptoms.forEach(sym => {
      const chip = document.querySelector(`#modal-symptoms-container .symptom-chip[data-modal-symptom="${sym}"]`);
      if (chip) chip.classList.add('active');
    });
  }

  if (log.mood) {
    const btn = document.querySelector(`#modal-mood-container .mood-btn[data-modal-mood="${log.mood}"]`);
    if (btn) btn.classList.add('active');
  }
}

// Delete entry (called from history modal)
async function deletePeriodEntry(id) {
  if (!currentUser) return;
  const isConfirmed = confirm("Are you sure you want to delete this period entry? This action cannot be undone.");
  if (!isConfirmed) return;

  try {
    const docRef = doc(db, `users/${currentUser.uid}/periods`, id);
    await deleteDoc(docRef);
    showToast("Period entry deleted successfully.", "success");
    
    // Reload history list & general data
    await loadPeriodLogs();
    
    // Reopen history modal to reflect updates
    openHistoryModal();
  } catch (error) {
    console.error("Delete period entry error:", error);
    showToast("Failed to delete entry.", "error");
  }
}

// 10. Notifications switches state sync
function initNotificationPreferences() {
  const periodSwitch = document.getElementById('pref-period-notif');
  const wellnessSwitch = document.getElementById('pref-wellness-notif');
  const waterSwitch = document.getElementById('pref-water-notif');

  // Load preferences from profile
  const prefs = userProfile.notificationPreferences || { period: true, wellness: true, water: true };

  if (periodSwitch) periodSwitch.checked = prefs.period !== false;
  if (wellnessSwitch) wellnessSwitch.checked = prefs.wellness !== false;
  if (waterSwitch) waterSwitch.checked = prefs.water !== false;

  const savePrefs = async () => {
    if (!currentUser) return;
    try {
      const userRef = doc(db, "users", currentUser.uid);
      await updateDoc(userRef, {
        notificationPreferences: {
          period: periodSwitch.checked,
          wellness: wellnessSwitch.checked,
          water: waterSwitch.checked
        }
      });
      showToast("Notification preferences updated.", "success");
    } catch (err) {
      console.error("Error saving preferences:", err);
    }
  };

  periodSwitch?.addEventListener('change', savePrefs);
  wellnessSwitch?.addEventListener('change', savePrefs);
  waterSwitch?.addEventListener('change', savePrefs);
}
