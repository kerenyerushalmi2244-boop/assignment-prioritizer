(() => {
  "use strict";

  const STORAGE_KEY = "assignment_prioritizer_v1";
  const VALID_CATEGORIES = ["urgent", "important", "later"];
  const SOON_DAYS_HIGHLIGHT = 3;

  const CATEGORY_META = {
    urgent: {
      label: "חשובות ודחופות",
      badgeClass: "badge-urgent",
      cardClass: "cat-urgent"
    },
    important: {
      label: "חשובות ולא דחופות",
      badgeClass: "badge-important",
      cardClass: "cat-important"
    },
    later: {
      label: "לא דחופות ולא חשובות",
      badgeClass: "badge-later",
      cardClass: "cat-later"
    },
    submitted: {
      label: "הוגש",
      badgeClass: "badge-submitted",
      cardClass: "cat-submitted"
    }
  };

  const VIEW_CAPTIONS = {
    all: "כל המטלות הפתוחות, מסודרות לפי תאריך הגשה (מהקרוב ביותר והלאה).",
    urgent: "מטלות שסיווגת כחשובות ודחופות.",
    important: "מטלות שסיווגת כחשובות ולא דחופות.",
    later: "מטלות שסיווגת כלא דחופות ולא חשובות.",
    submitted: "מטלות שסומנו כהוגשו. אפשר להחזיר לרשימה הפתוחה או למחוק בכל עת."
  };

  const state = {
    assignments: loadAssignments(),
    activeFilter: "all",
    editingId: null,
    pendingDeleteId: null,
    highlightedId: null
  };
  let highlightTimer = null;

  // DOM references
  const form = document.getElementById("assignment-form");
  const formHeading = document.getElementById("form-heading");
  const courseInput = document.getElementById("course-input");
  const titleInput = document.getElementById("title-input");
  const dueDateInput = document.getElementById("due-date-input");
  const weightInput = document.getElementById("weight-input");
  const categoryInput = document.getElementById("category-input");
  const formError = document.getElementById("form-error");
  const formStatus = document.getElementById("form-status");
  const submitBtn = document.getElementById("submit-btn");
  const cancelEditBtn = document.getElementById("cancel-edit-btn");
  const todayDisplay = document.getElementById("today-display");
  const tasksList = document.getElementById("tasks-list");
  const viewCaption = document.getElementById("view-caption");
  const liveAnnouncer = document.getElementById("live-announcer");
  const filterButtons = Array.from(document.querySelectorAll(".filter-btn"));

  const countElements = {
    urgent: document.getElementById("count-urgent"),
    important: document.getElementById("count-important"),
    later: document.getElementById("count-later"),
    all: document.getElementById("count-all"),
    submitted: document.getElementById("count-submitted")
  };

  // Date helpers (local calendar day to avoid UTC off-by-one bugs)
  function getTodayLocal() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function parseDateInput(dateStr) {
    if (typeof dateStr !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  function getDaysRemaining(dueDateStr) {
    const due = parseDateInput(dueDateStr);
    if (!due) return 0;
    const today = getTodayLocal();
    const msPerDay = 24 * 60 * 60 * 1000;
    return Math.round((due.getTime() - today.getTime()) / msPerDay);
  }

  function formatDisplayDate(dateStr) {
    const date = parseDateInput(dateStr);
    if (!date) return dateStr;
    const day = String(date.getDate()).padStart(2, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  }

  function formatDaysLabel(days) {
    if (days < -1) return `באיחור של ${Math.abs(days)} ימים`;
    if (days === -1) return "באיחור של יום";
    if (days === 0) return "היום";
    if (days === 1) return "מחר";
    return `עוד ${days} ימים`;
  }

  function getDaysChipClass(days) {
    if (days < 0) return "days-overdue";
    if (days <= SOON_DAYS_HIGHLIGHT) return "days-soon";
    return "days-normal";
  }

  function formatWeight(weight) {
    return `${Number(weight)}%`;
  }

  function renderTodayBadge() {
    const today = getTodayLocal();
    try {
      const formatted = new Intl.DateTimeFormat("he-IL", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
      }).format(today);
      todayDisplay.textContent = `היום: ${formatted}`;
    } catch {
      const day = String(today.getDate()).padStart(2, "0");
      const month = String(today.getMonth() + 1).padStart(2, "0");
      todayDisplay.textContent = `היום: ${day}/${month}/${today.getFullYear()}`;
    }
  }

  // Classification (manual selection by the user) & sorting
  function isValidCategory(value) {
    return VALID_CATEGORIES.includes(value);
  }

  function inferLegacyCategory(item) {
    const days = getDaysRemaining(item.dueDate);
    if (days <= 3) return "urgent";
    if (Number(item.weight) >= 15) return "important";
    return "later";
  }

  function getAssignmentCategory(item) {
    if (item.submitted) return "submitted";
    return isValidCategory(item.category) ? item.category : "later";
  }

  function compareByDueDateThenWeight(a, b) {
    const daysDiff = getDaysRemaining(a.dueDate) - getDaysRemaining(b.dueDate);
    if (daysDiff !== 0) return daysDiff;
    const weightDiff = Number(b.weight) - Number(a.weight);
    if (weightDiff !== 0) return weightDiff;
    return a.title.localeCompare(b.title, "he");
  }

  // Storage
  function loadAssignments() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(
          (item) =>
            item &&
            typeof item.id === "string" &&
            typeof item.course === "string" &&
            typeof item.title === "string" &&
            parseDateInput(item.dueDate) !== null &&
            Number.isFinite(Number(item.weight))
        )
        .map((item) => ({
          ...item,
          category: isValidCategory(item.category)
            ? item.category
            : inferLegacyCategory(item)
        }));
    } catch {
      return [];
    }
  }

  function saveAssignments() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.assignments));
    } catch {
      showError("לא הצלחנו לשמור מקומית בדפדפן (אולי מצב גלישה פרטית או אחסון מלא).");
    }
  }

  function createId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  // Accessibility announcements & errors
  function announce(message) {
    liveAnnouncer.textContent = "";
    window.setTimeout(() => {
      liveAnnouncer.textContent = message;
    }, 30);
  }

  function showError(message) {
    clearStatus();
    formError.textContent = message;
    formError.hidden = false;
  }

  function clearError() {
    formError.textContent = "";
    formError.hidden = true;
  }

  function showStatus(message) {
    formStatus.textContent = message;
    formStatus.hidden = false;
  }

  function clearStatus() {
    formStatus.textContent = "";
    formStatus.hidden = true;
  }

  function focusNewCard(id) {
    state.highlightedId = id;
    if (highlightTimer) window.clearTimeout(highlightTimer);
    render();
    const cardEl = tasksList.querySelector(`[data-task-id="${id}"]`);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    highlightTimer = window.setTimeout(() => {
      if (state.highlightedId === id) {
        state.highlightedId = null;
        const activeCard = tasksList.querySelector(`[data-task-id="${id}"]`);
        if (activeCard) activeCard.classList.remove("is-highlighted");
      }
    }, 3500);
  }

  // Form handling
  function resetForm() {
    form.reset();
    state.editingId = null;
    formHeading.textContent = "הוספת מטלה חדשה";
    submitBtn.textContent = "הוספת מטלה";
    cancelEditBtn.hidden = true;
    clearError();
  }

  function startEdit(id) {
    const item = state.assignments.find((t) => t.id === id);
    if (!item) return;

    state.editingId = item.id;
    state.pendingDeleteId = null;
    courseInput.value = item.course;
    titleInput.value = item.title;
    dueDateInput.value = item.dueDate;
    weightInput.value = String(item.weight);
    categoryInput.value = isValidCategory(item.category) ? item.category : "later";

    formHeading.textContent = "עריכת מטלה";
    submitBtn.textContent = "שמירת שינויים";
    cancelEditBtn.hidden = false;
    clearError();
    clearStatus();

    form.scrollIntoView({ behavior: "smooth", block: "nearest" });
    courseInput.focus();
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    clearError();

    const course = courseInput.value.trim();
    const title = titleInput.value.trim();
    const dueDate = dueDateInput.value.trim();
    const weightRaw = weightInput.value.trim();
    const weight = Number(weightRaw);
    const category = categoryInput.value;

    if (!course) {
      showError("נא להזין שם קורס.");
      courseInput.focus();
      return;
    }
    if (!title) {
      showError("נא להזין שם מטלה.");
      titleInput.focus();
      return;
    }
    if (!parseDateInput(dueDate)) {
      showError("נא לבחור תאריך הגשה תקין.");
      dueDateInput.focus();
      return;
    }
    if (weightRaw === "" || !Number.isFinite(weight) || weight < 0 || weight > 100) {
      showError("נא להזין משקל בציון בין 0 ל-100.");
      weightInput.focus();
      return;
    }
    if (!isValidCategory(category)) {
      showError("נא לבחור קטגוריה למטלה.");
      categoryInput.focus();
      return;
    }

    if (state.editingId) {
      const idx = state.assignments.findIndex((t) => t.id === state.editingId);
      if (idx !== -1) {
        const editedId = state.editingId;
        state.assignments[idx] = {
          ...state.assignments[idx],
          course,
          title,
          dueDate,
          weight,
          category
        };
        saveAssignments();
        const categoryKey = getAssignmentCategory(state.assignments[idx]);
        const categoryLabel = CATEGORY_META[categoryKey].label;
        if (
          categoryKey !== "submitted" &&
          state.activeFilter !== "all" &&
          state.activeFilter !== categoryKey
        ) {
          state.activeFilter = categoryKey;
        }
        resetForm();
        const msg = `✓ המטלה "${title}" עודכנה ונשמרה תחת "${categoryLabel}".`;
        showStatus(msg);
        focusNewCard(editedId);
        announce(msg);
      }
      return;
    }

    const newItem = {
      id: createId(),
      course,
      title,
      dueDate,
      weight,
      category,
      submitted: false,
      createdAt: Date.now()
    };

    state.assignments.push(newItem);
    saveAssignments();

    const categoryLabel = CATEGORY_META[category].label;
    if (state.activeFilter !== "all" && state.activeFilter !== category) {
      state.activeFilter = category;
    }
    resetForm();
    const msg = `✓ המטלה "${title}" נוספה ונשמרה תחת "${categoryLabel}".`;
    showStatus(msg);
    focusNewCard(newItem.id);
    announce(msg);
  }

  // Task actions
  function toggleSubmitted(id) {
    const item = state.assignments.find((t) => t.id === id);
    if (!item) return;
    item.submitted = !item.submitted;
    state.pendingDeleteId = null;
    if (state.editingId === id) resetForm();
    saveAssignments();
    render();
    announce(
      item.submitted
        ? `המטלה "${item.title}" סומנה כהוגשה.`
        : `המטלה "${item.title}" הוחזרה לרשימת המטלות הפתוחות.`
    );
  }

  function deleteAssignment(id) {
    const item = state.assignments.find((t) => t.id === id);
    if (!item) return;
    state.assignments = state.assignments.filter((t) => t.id !== id);
    state.pendingDeleteId = null;
    if (state.editingId === id) resetForm();
    saveAssignments();
    render();
    const activeFilterBtn = filterButtons.find(
      (btn) => btn.dataset.filter === state.activeFilter
    );
    if (activeFilterBtn) activeFilterBtn.focus();
    announce(`המטלה "${item.title}" נמחקה.`);
  }

  // Rendering
  function updateCounts() {
    const counts = { urgent: 0, important: 0, later: 0, all: 0, submitted: 0 };
    for (const item of state.assignments) {
      const cat = getAssignmentCategory(item);
      if (cat === "submitted") {
        counts.submitted += 1;
      } else {
        counts[cat] += 1;
        counts.all += 1;
      }
    }
    Object.keys(countElements).forEach((key) => {
      countElements[key].textContent = String(counts[key]);
    });
    return counts;
  }

  function updateFilterButtons() {
    for (const btn of filterButtons) {
      const isActive = btn.dataset.filter === state.activeFilter;
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    }
    viewCaption.textContent = VIEW_CAPTIONS[state.activeFilter] || "";
  }

  function getVisibleAssignments() {
    if (state.activeFilter === "submitted") {
      return state.assignments
        .filter((item) => item.submitted)
        .sort(compareByDueDateThenWeight);
    }

    const active = state.assignments.filter((item) => !item.submitted);
    const filtered =
      state.activeFilter === "all"
        ? active
        : active.filter((item) => getAssignmentCategory(item) === state.activeFilter);

    return filtered.sort(compareByDueDateThenWeight);
  }

  function createEmptyState(counts) {
    const wrapper = document.createElement("div");
    wrapper.className = "empty-state";

    const heading = document.createElement("h3");
    const text = document.createElement("p");

    if (state.assignments.length === 0) {
      heading.textContent = "אין עדיין מטלות ברשימה";
      text.textContent =
        "הזינו קורס, שם מטלה, תאריך הגשה, משקל בציון וקטגוריה בטופס למעלה כדי להתחיל לתעדף.";
    } else if (state.activeFilter === "submitted") {
      heading.textContent = "עדיין לא סומנו מטלות כהוגשו";
      text.textContent = "כשתלחצו על \"הוגש\" במטלה מסוימת, היא תעבור לכאן.";
    } else if (state.activeFilter === "all") {
      heading.textContent = "כל המטלות הוגשו!";
      text.textContent = "אין מטלות פתוחות כרגע. אפשר לצפות בהיסטוריה בכפתור \"הוגשו\".";
    } else {
      heading.textContent = `אין מטלות בקטגוריה "${CATEGORY_META[state.activeFilter].label}"`;
      text.textContent = "הרשימה הזו נקייה כרגע.";
    }

    wrapper.append(heading, text);

    if (state.activeFilter !== "all" && counts.all > 0) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-ghost btn-small";
      btn.textContent = "מעבר לתצוגת הכל";
      btn.addEventListener("click", () => {
        state.activeFilter = "all";
        render();
      });
      wrapper.appendChild(btn);
    }

    return wrapper;
  }

  function createTaskCard(item) {
    const categoryKey = getAssignmentCategory(item);
    const meta = CATEGORY_META[categoryKey];
    const days = getDaysRemaining(item.dueDate);

    const card = document.createElement("article");
    card.className = `task-card ${meta.cardClass}${
      state.highlightedId === item.id ? " is-highlighted" : ""
    }`;
    card.dataset.taskId = item.id;

    const main = document.createElement("div");
    main.className = "task-main";

    const top = document.createElement("div");
    top.className = "task-top";

    const badge = document.createElement("span");
    badge.className = `category-badge ${meta.badgeClass}`;
    badge.textContent = meta.label;

    const course = document.createElement("span");
    course.className = "task-course";
    course.textContent = item.course;

    top.append(badge, course);

    const title = document.createElement("h3");
    title.className = "task-title";
    title.textContent = item.title;

    const details = document.createElement("div");
    details.className = "task-meta";

    const dateItem = document.createElement("span");
    dateItem.className = "meta-item";
    dateItem.append("הגשה: ");
    const dateStrong = document.createElement("strong");
    dateStrong.textContent = formatDisplayDate(item.dueDate);
    dateItem.appendChild(dateStrong);

    const weightItem = document.createElement("span");
    weightItem.className = "meta-item";
    weightItem.append("משקל: ");
    const weightStrong = document.createElement("strong");
    weightStrong.textContent = formatWeight(item.weight);
    weightItem.appendChild(weightStrong);

    details.append(dateItem, weightItem);

    if (!item.submitted) {
      const daysChip = document.createElement("span");
      daysChip.className = `days-chip ${getDaysChipClass(days)}`;
      daysChip.textContent = formatDaysLabel(days);
      details.appendChild(daysChip);
    }

    main.append(top, title, details);

    const actions = document.createElement("div");
    actions.className = "task-actions";

    if (state.pendingDeleteId === item.id) {
      const confirmRow = document.createElement("div");
      confirmRow.className = "confirm-delete-row";
      confirmRow.append("למחוק?");

      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "btn btn-danger-solid btn-small";
      confirmBtn.textContent = "כן, מחיקה";
      confirmBtn.setAttribute("aria-label", `אישור מחיקת המטלה ${item.title}`);
      confirmBtn.addEventListener("click", () => deleteAssignment(item.id));

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn btn-ghost btn-small";
      cancelBtn.textContent = "ביטול";
      cancelBtn.addEventListener("click", () => {
        state.pendingDeleteId = null;
        render();
        const restoredDeleteBtn = tasksList.querySelector(
          `[data-delete-id="${item.id}"]`
        );
        if (restoredDeleteBtn) restoredDeleteBtn.focus();
      });

      confirmBtn.dataset.confirmDeleteId = item.id;
      confirmRow.append(confirmBtn, cancelBtn);
      actions.appendChild(confirmRow);
    } else {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "btn btn-complete btn-small";
      toggleBtn.textContent = item.submitted ? "החזרה לפתוחות" : "סימון כהוגש";
      toggleBtn.setAttribute(
        "aria-label",
        item.submitted
          ? `החזרת המטלה ${item.title} לרשימה הפתוחה`
          : `סימון המטלה ${item.title} כהוגשה`
      );
      toggleBtn.addEventListener("click", () => toggleSubmitted(item.id));

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn btn-edit btn-small";
      editBtn.textContent = "עריכה";
      editBtn.setAttribute("aria-label", `עריכת המטלה ${item.title}`);
      editBtn.addEventListener("click", () => startEdit(item.id));

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn btn-delete btn-small";
      deleteBtn.textContent = "מחיקה";
      deleteBtn.dataset.deleteId = item.id;
      deleteBtn.setAttribute("aria-label", `מחיקת המטלה ${item.title}`);
      deleteBtn.addEventListener("click", () => {
        state.pendingDeleteId = item.id;
        render();
        const confirmEl = tasksList.querySelector(
          `[data-confirm-delete-id="${item.id}"]`
        );
        if (confirmEl) confirmEl.focus();
      });

      actions.append(toggleBtn, editBtn, deleteBtn);
    }

    card.append(main, actions);
    return card;
  }

  function render() {
    const counts = updateCounts();
    updateFilterButtons();

    const visible = getVisibleAssignments();
    while (tasksList.firstChild) {
      tasksList.removeChild(tasksList.firstChild);
    }

    if (visible.length === 0) {
      tasksList.appendChild(createEmptyState(counts));
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of visible) {
      fragment.appendChild(createTaskCard(item));
    }
    tasksList.appendChild(fragment);
  }

  // Events
  form.addEventListener("submit", handleFormSubmit);
  cancelEditBtn.addEventListener("click", () => {
    resetForm();
    courseInput.focus();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (state.pendingDeleteId) {
        const prevId = state.pendingDeleteId;
        state.pendingDeleteId = null;
        render();
        const restoredBtn = tasksList.querySelector(`[data-delete-id="${prevId}"]`);
        if (restoredBtn) restoredBtn.focus();
      } else if (state.editingId) {
        resetForm();
        courseInput.focus();
      }
    }
  });

  for (const btn of filterButtons) {
    btn.addEventListener("click", () => {
      state.activeFilter = btn.dataset.filter;
      state.pendingDeleteId = null;
      render();
    });
  }

  // Initial render
  renderTodayBadge();
  render();
})();
